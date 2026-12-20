import type { SolverModelStructure, SolverTerm, SolverVariable } from '@morfira/zod-schemas';

/**
 * The translator from **structure + values** to a computable instance (ADR 0148).
 *
 * Here the two halves of the model meet for the first time: the stored
 * structure (ADR 0147) and the values that the run brings along — from a form, a variable
 * or from a language model. Everything that comes after only computes on the result.
 *
 * **Why a shared intermediate form and not a translation of its own per engine:** four
 * engines with four readings of the same model would be four chances to understand it
 * differently — and a comparison of two engines on the same task would be worthless. The instance
 * is therefore deliberately dumb: numbered variables, linear constraints as groups, one
 * objective vector. What an engine needs beyond that (`assignment` recognizes its pattern) it reads
 * from the **retained** shape information, not from a translation of its own.
 *
 * **The values are foreign input.** They declaredly also come from a language model, so
 * they are checked like a file from the internet: required fields, types, columns, row count,
 * size limits — and every finding names its location, so that a second round of the model can
 * aim at all (the same promise as `checkSolverModel`).
 */

/** A finding about the **values** — sibling of `SolverModelIssue`, which checks the structure. */
export interface SolverValueIssue {
  /** Path into the values, e.g. `orders[3].duration`. */
  path: string;
  code:
    | 'missing_parameter'
    | 'wrong_type'
    | 'missing_field'
    | 'too_many_rows'
    | 'out_of_range'
    | 'too_large';
  message: string;
  subject?: string;
}

export class SolverValueError extends Error {
  constructor(readonly issues: SolverValueIssue[]) {
    super(`solver values are invalid (${issues.length} issue(s))`);
    this.name = 'SolverValueError';
  }
}

/** A row of an index set, as it comes from the values. */
export type SolverRow = Record<string, unknown>;

/** A spanned decision variable — one per combination of the index rows. */
export interface CompiledVariable {
  /** Family it comes from (`assign`). */
  family: string;
  /** Row number per index set of the family, in its order. */
  index: number[];
  kind: 'binary' | 'integer' | 'continuous';
  min: number;
  max: number;
  /** Coefficient in the objective function; 0 if the family does not occur there. */
  cost: number;
}

/** A group of a constraint — the actual linear inequality. */
export interface CompiledGroup {
  /** Readable key of the group (`machines=M2`), for the explanation in the result. */
  label: string;
  entries: Array<{ v: number; w: number }>;
  op: 'le' | 'ge' | 'eq';
  rhs: number;
}

export interface CompiledConstraint {
  name: string;
  /** The original form — `assignment`/`min_cost_flow` use it to recognize their pattern. */
  form: SolverModelStructure['constraints'][number]['form'];
  /**
   * Which index sets were grouped over. Retained because the exact engines recognize their
   * pattern by it: without this information they would have to guess from the group *count*, and with
   * two equally large sets guessing would be undecidable.
   */
  groupBy: string[];
  groups: CompiledGroup[];
}

export interface SolverInstance {
  vars: CompiledVariable[];
  constraints: CompiledConstraint[];
  direction: 'max' | 'min';
  /** The index sets as they stood in the values — for the result rows. */
  sets: Record<string, SolverRow[]>;
  /** Family → index sets it runs over. */
  families: Record<string, { over: string[]; offset: number; count: number }>;
}

function issue(
  path: string,
  code: SolverValueIssue['code'],
  message: string,
  subject?: string
): SolverValueIssue {
  return subject === undefined ? { path, code, message } : { path, code, message, subject };
}

function isRow(value: unknown): value is SolverRow {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Number from a value — `null` if it is none. Empty strings do not count as 0. */
function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Reads the values against the declared parameters.
 *
 * Collects **all** findings instead of stopping at the first: for a language model in the
 * correction loop that is the difference between a second attempt and five.
 */
function readValues(
  structure: SolverModelStructure,
  values: Record<string, unknown>,
  issues: SolverValueIssue[]
): { sets: Record<string, SolverRow[]>; scalars: Record<string, number> } {
  const sets: Record<string, SolverRow[]> = {};
  const scalars: Record<string, number> = {};

  for (const param of structure.parameters) {
    const raw = values[param.key];
    const fehlt = raw === undefined || raw === null || raw === '';

    if (fehlt) {
      if (param.required) {
        issues.push(
          issue(
            param.key,
            'missing_parameter',
            `required parameter '${param.key}' is missing`,
            param.key
          )
        );
      } else if (param.kind === 'rows') {
        sets[param.key] = [];
      }
      continue;
    }

    if (param.kind === 'rows') {
      if (!Array.isArray(raw)) {
        issues.push(
          issue(
            param.key,
            'wrong_type',
            `parameter '${param.key}' must be an array of rows`,
            param.key
          )
        );
        continue;
      }
      if (param.maxRows !== undefined && raw.length > param.maxRows) {
        issues.push(
          issue(
            param.key,
            'too_many_rows',
            `parameter '${param.key}' has ${raw.length} rows, at most ${param.maxRows} are allowed`,
            param.key
          )
        );
        continue;
      }
      const rows: SolverRow[] = [];
      raw.forEach((row, i) => {
        if (!isRow(row)) {
          issues.push(
            issue(`${param.key}[${i}]`, 'wrong_type', `row ${i} is not an object`, param.key)
          );
          return;
        }
        // Declared columns are a commitment, not a wish: a missing number column would later
        // silently compute as 0 and deliver a plausible, wrong result.
        for (const [field, kind] of Object.entries(param.fields ?? {})) {
          const cell = row[field];
          if (cell === undefined || cell === null) {
            issues.push(
              issue(
                `${param.key}[${i}].${field}`,
                'missing_field',
                `field '${field}' is missing`,
                field
              )
            );
          } else if (kind === 'number' && num(cell) === null) {
            issues.push(
              issue(
                `${param.key}[${i}].${field}`,
                'wrong_type',
                `field '${field}' is not a number`,
                field
              )
            );
          }
        }
        rows.push(row);
      });
      sets[param.key] = rows;
      continue;
    }

    if (param.kind === 'number') {
      const n = num(raw);
      if (n === null) {
        issues.push(
          issue(param.key, 'wrong_type', `parameter '${param.key}' is not a number`, param.key)
        );
        continue;
      }
      if (
        (param.min !== undefined && n < param.min) ||
        (param.max !== undefined && n > param.max)
      ) {
        issues.push(
          issue(
            param.key,
            'out_of_range',
            `parameter '${param.key}' is outside its declared range`,
            param.key
          )
        );
        continue;
      }
      scalars[param.key] = n;
      continue;
    }

    if (param.kind === 'boolean') {
      scalars[param.key] = raw === true || raw === 'true' ? 1 : 0;
      continue;
    }
    // `text` plays no role in the computation — it describes, it does not weigh.
  }

  return { sets, scalars };
}

/**
 * Number of combinations **before** they are spanned (ADR 0176).
 *
 * `combinations` builds the Cartesian product completely in memory. The row counts come from
 * the values — from a form or from a language model, and `maxRows` is optional. If
 * the limit was checked only **after** building, three sets of 1000 rows each were already a
 * billion arrays before anything could say "too large". The product is cheap to compute;
 * `Infinity` on overflow compares correctly.
 */
function productOf(sizes: number[]): number {
  return sizes.reduce((acc, n) => acc * n, 1);
}

/** All index combinations of a family, in stable order (the last index runs fastest). */
function combinations(sizes: number[]): number[][] {
  let out: number[][] = [[]];
  for (const size of sizes) {
    const next: number[][] = [];
    for (const prefix of out) {
      for (let i = 0; i < size; i++) next.push([...prefix, i]);
    }
    out = next;
  }
  return out;
}

/**
 * Value of a weight for a concrete variable: number, column of one of its index rows, or
 * scalar parameter. The order corresponds to the check in `checkSolverModel`.
 */
function weightOf(
  term: SolverTerm,
  over: string[],
  index: number[],
  sets: Record<string, SolverRow[]>,
  scalars: Record<string, number>
): number {
  if (term.weight === undefined) return 1;
  if (typeof term.weight === 'number') return term.weight;
  for (const [i, setKey] of over.entries()) {
    const row = sets[setKey]?.[index[i] ?? 0];
    const cell = row?.[term.weight];
    if (cell !== undefined) {
      const n = num(cell);
      if (n !== null) return n;
    }
  }
  return scalars[term.weight] ?? 0;
}

/**
 * Translates structure + values into an instance.
 *
 * Throws `SolverValueError` as soon as the values do not hold up — **before** any computation. A solver
 * that computes on half-read values delivers a plausible result for the wrong task,
 * and that is worse than an error.
 */
export function compileModel(
  structure: SolverModelStructure,
  values: Record<string, unknown>
): SolverInstance {
  const issues: SolverValueIssue[] = [];
  const { sets, scalars } = readValues(structure, values, issues);
  if (issues.length > 0) throw new SolverValueError(issues);

  const varsByFamily = new Map<string, SolverVariable>(structure.variables.map((v) => [v.key, v]));

  // 1) Span the variables.
  const vars: CompiledVariable[] = [];
  const families: SolverInstance['families'] = {};
  for (const variable of structure.variables) {
    const sizes = variable.over.map((s) => sets[s]?.length ?? 0);
    const offset = vars.length;

    // First count, then span (ADR 0176) — the check after building came too late.
    if (vars.length + productOf(sizes) > structure.limits.maxVariables) {
      throw new SolverValueError([
        issue(
          `variables.${variable.key}`,
          'too_large',
          `the model would span more than ${structure.limits.maxVariables} variables`,
          variable.key
        ),
      ]);
    }
    const combos = combinations(sizes);

    for (const index of combos) {
      const cost = structure.objective.terms
        .filter((t) => t.variable === variable.key)
        .reduce((sum, t) => sum + weightOf(t, variable.over, index, sets, scalars), 0);
      vars.push({
        family: variable.key,
        index,
        kind: variable.kind,
        min: variable.kind === 'binary' ? 0 : (variable.min ?? 0),
        max: variable.kind === 'binary' ? 1 : (variable.max ?? Number.MAX_SAFE_INTEGER),
        cost,
      });
    }
    families[variable.key] = { over: variable.over, offset, count: combos.length };
  }

  // 2) Expand constraints into groups.
  const constraints: CompiledConstraint[] = [];
  // What is counted are the **groups** across all constraints — each group is an inequality.
  // Before, the number of constraints plus the groups of the current one was compared; two
  // constraints of 40,000 groups each got through under a limit of 50,000 that way.
  let gruppenGesamt = 0;
  for (const constraint of structure.constraints) {
    const involved = 'terms' in constraint ? constraint.terms : [{ variable: constraint.variable }];
    const first = varsByFamily.get(involved[0]!.variable);
    if (!first) continue; // `checkSolverModel` has already reported that as a finding.

    // Group key: the row indices of the grouped sets. Without `groupBy` exactly one group.
    const groupSizes = constraint.groupBy.map((g) => sets[g]?.length ?? 0);
    // As with the variables: check before building (ADR 0176).
    if (gruppenGesamt + productOf(groupSizes) > structure.limits.maxConstraints) {
      throw new SolverValueError([
        issue(
          `constraints.${constraint.name}`,
          'too_large',
          `the model would expand to more than ${structure.limits.maxConstraints} constraints`,
          constraint.name
        ),
      ]);
    }
    const groupCombos = combinations(groupSizes);

    const groups: CompiledGroup[] = [];
    for (const groupIndex of groupCombos) {
      const entries: Array<{ v: number; w: number }> = [];

      for (const term of involved) {
        const family = families[term.variable];
        const decl = varsByFamily.get(term.variable);
        if (!family || !decl) continue;

        for (let k = 0; k < family.count; k++) {
          const v = family.offset + k;
          const cv = vars[v]!;
          // Does the variable belong in this group? Every grouped set must fit.
          const passt = constraint.groupBy.every((g, gi) => {
            const pos = family.over.indexOf(g);
            return pos === -1 ? true : cv.index[pos] === groupIndex[gi];
          });
          if (!passt) continue;
          entries.push({
            v,
            w: 'terms' in constraint ? weightOf(term, family.over, cv.index, sets, scalars) : 1,
          });
        }
      }

      // Right-hand side: number, column of the grouped row, or scalar parameter.
      let rhs: number;
      let op: CompiledGroup['op'];
      if ('terms' in constraint) {
        op =
          constraint.form === 'sum_at_most'
            ? 'le'
            : constraint.form === 'sum_at_least'
              ? 'ge'
              : 'eq';
        if (typeof constraint.limit === 'number') {
          rhs = constraint.limit;
        } else {
          let gefunden: number | null = null;
          for (const [gi, g] of constraint.groupBy.entries()) {
            const cell = sets[g]?.[groupIndex[gi] ?? 0]?.[constraint.limit];
            const n = cell === undefined ? null : num(cell);
            if (n !== null) {
              gefunden = n;
              break;
            }
          }
          rhs = gefunden ?? scalars[constraint.limit] ?? 0;
        }
      } else {
        op =
          constraint.form === 'exactly_one'
            ? 'eq'
            : constraint.form === 'at_most_one'
              ? 'le'
              : 'ge';
        rhs = 1;
      }

      const label = constraint.groupBy
        .map((g, gi) => {
          const row = sets[g]?.[groupIndex[gi] ?? 0];
          const id = row?.['id'] ?? groupIndex[gi];
          return `${g}=${String(id)}`;
        })
        .join(', ');

      groups.push({ label: label || constraint.name, entries, op, rhs });
    }

    gruppenGesamt += groups.length;
    constraints.push({
      name: constraint.name,
      form: constraint.form,
      groupBy: constraint.groupBy,
      groups,
    });
  }

  return { vars, constraints, direction: structure.objective.direction, sets, families };
}
