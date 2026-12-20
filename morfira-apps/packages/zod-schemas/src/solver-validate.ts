import type {
  SolverConstraint,
  SolverModelStructure,
  SolverParameter,
  SolverTerm,
} from './solver.js';

/**
 * The cross-reference check of a solver model (L5) — everything that Zod **cannot** express.
 *
 * Zod checks the shape: is `over` an array of keys? This file checks the sense: does each
 * of these keys also point to an index set that exists? Does the weight `duration` belong to a
 * column over which this variable runs at all?
 *
 * **Every finding names its location** (`constraints[2].terms[0].weight`) and carries a
 * `code`. This is the same promise as with the file parsers (rule 15g, `FileParseError`): a
 * model that reports “is invalid” leaves the builder searching — and a language model that is to
 * run a second round has, without location and reason, nothing to correct itself against.
 * The `code` allows the UI a translated sentence (like `CoerceResult.code`, rule 15j);
 * `message` stays as English plain text for log and API.
 *
 * This file deliberately lives next to the schemas instead of in the backend: the workshop shows the findings
 * while typing, and a validator that existed only server-side would force a
 * round trip per keystroke for that.
 */

export interface SolverModelIssue {
  /** Path in the structure, e.g. `constraints[2].terms[0].weight`. */
  path: string;
  /** Machine-readable reason — the UI translates by it. */
  code: /** Shape error from Zod — not a cross-reference finding, but for the builder the same list. */
    | 'invalid_shape'
    | 'duplicate_key'
    | 'unknown_index_set'
    | 'not_an_index_set'
    | 'unknown_variable'
    | 'unknown_weight'
    | 'weight_not_in_scope'
    | 'unknown_limit'
    | 'group_not_in_scope'
    | 'empty_index_set'
    | 'range_inverted'
    | 'objective_without_variable';
  /**
   * The affected name (variable, parameter, index set). This lets the UI form a
   * translated sentence that **names** the name — a translation without it would be
   * worse than the English plain text, because it would leave the builder searching again.
   */
  subject?: string;
  message: string;
}

/** A result that can be passed on — `ok` alone says too little. */
export interface SolverModelCheck {
  ok: boolean;
  issues: SolverModelIssue[];
}

function issue(
  path: string,
  code: SolverModelIssue['code'],
  message: string,
  subject?: string
): SolverModelIssue {
  return subject === undefined ? { path, code, message } : { path, code, message, subject };
}

/** Column names of all index sets over which a variable runs. */
function fieldsInScope(over: string[], byKey: Map<string, SolverParameter>): Set<string> {
  const fields = new Set<string>();
  for (const setKey of over) {
    const param = byKey.get(setKey);
    for (const field of Object.keys(param?.fields ?? {})) fields.add(field);
  }
  return fields;
}

/**
 * Checks a term. `weight` may be one of three things — a number, a column of an index set of the
 * variable, or a `number` parameter. Anything else is a typo, and one that
 * without this check would surface only at calculation time, when nobody knows any more which row produced it.
 */
function checkTerm(
  term: SolverTerm,
  path: string,
  variables: Map<string, string[]>,
  params: Map<string, SolverParameter>,
  issues: SolverModelIssue[]
): void {
  const over = variables.get(term.variable);
  if (over === undefined) {
    issues.push(
      issue(
        `${path}.variable`,
        'unknown_variable',
        `variable '${term.variable}' is not declared in variables`,
        term.variable
      )
    );
    return;
  }
  if (term.weight === undefined || typeof term.weight === 'number') return;

  const scope = fieldsInScope(over, params);
  if (scope.has(term.weight)) return;

  const param = params.get(term.weight);
  if (param === undefined) {
    issues.push(
      issue(
        `${path}.weight`,
        'unknown_weight',
        `weight '${term.weight}' is neither a column of the variable's index sets nor a parameter`,
        term.weight
      )
    );
    return;
  }
  if (param.kind !== 'number') {
    issues.push(
      issue(
        `${path}.weight`,
        'weight_not_in_scope',
        `weight '${term.weight}' is a '${param.kind}' parameter; a weight must be numeric`,
        term.weight
      )
    );
  }
}

function checkConstraint(
  constraint: SolverConstraint,
  index: number,
  variables: Map<string, string[]>,
  params: Map<string, SolverParameter>,
  issues: SolverModelIssue[]
): void {
  const path = `constraints[${index}]`;

  // The variables involved — depending on the family one or several are in play.
  const involved: string[] =
    'terms' in constraint ? constraint.terms.map((t) => t.variable) : [constraint.variable];

  if ('terms' in constraint) {
    constraint.terms.forEach((term, i) =>
      checkTerm(term, `${path}.terms[${i}]`, variables, params, issues)
    );
    if (typeof constraint.limit === 'string') {
      // Two valid forms, and the second is the normal case: a limit may be a **column
      // of the grouping index set** — “every machine has its own capacity”. Allowing only
      // global constants would have narrowed capacity constraints to the case in
      // which all groups share the same limit; in practice that is the exception.
      const perGroup = fieldsInScope(constraint.groupBy, params);
      if (!perGroup.has(constraint.limit)) {
        const limit = params.get(constraint.limit);
        if (limit === undefined || limit.kind !== 'number') {
          issues.push(
            issue(
              `${path}.limit`,
              'unknown_limit',
              `limit '${constraint.limit}' is neither a column of the grouping index sets nor a numeric parameter`,
              constraint.limit
            )
          );
        }
      }
    }
  } else if (!variables.has(constraint.variable)) {
    issues.push(
      issue(
        `${path}.variable`,
        'unknown_variable',
        `variable '${constraint.variable}' is not declared in variables`,
        constraint.variable
      )
    );
  }

  // `groupBy` must fit **every** variable involved: grouping over an index set
  // that one of the variables does not know at all yields no well-defined group.
  for (const [g, group] of constraint.groupBy.entries()) {
    for (const variableKey of involved) {
      const over = variables.get(variableKey);
      if (over && !over.includes(group)) {
        issues.push(
          issue(
            `${path}.groupBy[${g}]`,
            'group_not_in_scope',
            `variable '${variableKey}' does not range over index set '${group}'`,
            group
          )
        );
      }
    }
  }
}

/**
 * Checks a zod-valid model for its internal references.
 *
 * Expects a structure that has already passed `solverModelStructureSchema` — shape errors
 * belong to Zod, not here. Two checks, one result: `ok` for the caller,
 * `issues` for the human and the language model.
 */
export function checkSolverModel(structure: SolverModelStructure): SolverModelCheck {
  const issues: SolverModelIssue[] = [];

  const params = new Map<string, SolverParameter>();
  for (const [i, param] of structure.parameters.entries()) {
    if (params.has(param.key)) {
      issues.push(
        issue(
          `parameters[${i}].key`,
          'duplicate_key',
          `parameter '${param.key}' is declared twice`,
          param.key
        )
      );
    }
    params.set(param.key, param);
    if (param.kind === 'rows' && Object.keys(param.fields ?? {}).length === 0) {
      // An index set without columns can weight nothing and explain nothing — and the generated
      // prompt (phase 3) would have nothing to describe.
      issues.push(
        issue(
          `parameters[${i}].fields`,
          'empty_index_set',
          `rows parameter '${param.key}' declares no fields`,
          param.key
        )
      );
    }
    if (param.min !== undefined && param.max !== undefined && param.min > param.max) {
      issues.push(
        issue(
          `parameters[${i}].max`,
          'range_inverted',
          `min is greater than max for '${param.key}'`,
          param.key
        )
      );
    }
  }

  const variables = new Map<string, string[]>();
  for (const [i, variable] of structure.variables.entries()) {
    if (variables.has(variable.key) || params.has(variable.key)) {
      issues.push(
        issue(
          `variables[${i}].key`,
          'duplicate_key',
          `'${variable.key}' collides with another variable or parameter`,
          variable.key
        )
      );
    }
    variables.set(variable.key, variable.over);
    for (const [o, setKey] of variable.over.entries()) {
      const param = params.get(setKey);
      if (param === undefined) {
        issues.push(
          issue(
            `variables[${i}].over[${o}]`,
            'unknown_index_set',
            `index set '${setKey}' is not a declared parameter`,
            setKey
          )
        );
      } else if (param.kind !== 'rows') {
        issues.push(
          issue(
            `variables[${i}].over[${o}]`,
            'not_an_index_set',
            `parameter '${setKey}' is of kind '${param.kind}'; only 'rows' can span variables`,
            setKey
          )
        );
      }
    }
    if (variable.min !== undefined && variable.max !== undefined && variable.min > variable.max) {
      issues.push(
        issue(
          `variables[${i}].max`,
          'range_inverted',
          `min is greater than max for '${variable.key}'`,
          variable.key
        )
      );
    }
  }

  structure.constraints.forEach((c, i) => checkConstraint(c, i, variables, params, issues));

  structure.objective.terms.forEach((term, i) =>
    checkTerm(term, `objective.terms[${i}]`, variables, params, issues)
  );
  // An objective that names not a single variable is a constant — the solver would have nothing to
  // decide. That is almost always a forgotten term, not intent.
  if (structure.objective.terms.every((t) => !variables.has(t.variable))) {
    issues.push(
      issue(
        'objective.terms',
        'objective_without_variable',
        'the objective references no declared variable'
      )
    );
  }

  return { ok: issues.length === 0, issues };
}
