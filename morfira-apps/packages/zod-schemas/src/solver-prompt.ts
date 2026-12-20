import type { SolverModelStructure, SolverParameter } from './solver.js';

/**
 * The **generated** prompt (ADR 0149) — from the model structure, not maintained by hand.
 *
 * The request was a prompt template on the step. Written by hand it would be a second
 * truth beside the schema: whoever renames a parameter would have to remember it, and the
 * help generator of this repo has already overwritten hand-written content once (comment in
 * `db/generate-help-docs.ts`, 2026-08-16). The prompt follows completely from parameters, types, units, limits and
 * descriptions — generated, it cannot go stale.
 *
 * **The prompt is not the validation.** The hardest lesson from the assistant runs of this
 * repo is “instructions do not work, tools do”. A template is an instruction. What
 * holds is the validation in the step and an error text with which a model can correct in a second
 * round — both already exist (`compile.ts`). This prompt lowers the number of
 * second rounds; it does not replace them.
 *
 * **Why the texts are passed in:** The frame is user-visible text and thus falls
 * under rule 14 (i18n). The defaults here are German, because the descriptions in the model usually
 * are too — an English frame around German field descriptions reads wrong.
 * The UI passes through its translated building blocks.
 */

export interface SolverPromptTexts {
  /** Introduction: role and output format. */
  intro: string;
  /** Heading of the key list. */
  keysHeading: string;
  /** Rule for missing values. */
  omitRule: string;
  /** Heading of the example. */
  exampleHeading: string;
  /** Type names as they appear in the prompt. */
  typeNumber: string;
  typeText: string;
  typeBoolean: string;
  typeRows: string;
  /** “Liste von Objekten mit” (list of objects with) */
  rowsWith: string;
  /** “höchstens {n} Einträge” (at most {n} entries) — `{n}` is replaced. */
  maxRows: string;
  /** “mindestens {min}” (at least) / “höchstens {max}” (at most) — `{v}` is replaced. */
  atLeast: string;
  atMost: string;
  /** “Pflicht” (required) / “optional” */
  required: string;
  optional: string;
}

export const DEFAULT_SOLVER_PROMPT_TEXTS: SolverPromptTexts = {
  intro:
    'Du bekommst eine Aufgabe in Alltagssprache und gibst **ausschließlich** ein JSON-Objekt ' +
    'zurück — ohne Fließtext davor oder danach und ohne Code-Zaun.',
  keysHeading: 'Das Objekt hat genau diese Schlüssel:',
  omitRule:
    'Steht eine Angabe nicht in der Aufgabe, lasse den Schlüssel weg — rate keinen Wert. ' +
    'Erfinde keine zusätzlichen Schlüssel.',
  exampleHeading: 'Beispiel für die Form (die Werte sind erfunden):',
  typeNumber: 'Zahl',
  typeText: 'Text',
  typeBoolean: 'Ja/Nein',
  typeRows: 'Liste',
  rowsWith: 'Liste von Objekten mit',
  maxRows: 'höchstens {n} Einträge',
  atLeast: 'mindestens {v}',
  atMost: 'höchstens {v}',
  required: 'Pflicht',
  optional: 'optional',
};

export interface SolverPrompt {
  /** The finished text — what the user copies or an `ai_generate` step prefills. */
  text: string;
  /** JSON schema of the expected answer — for tools that can query in a structured way. */
  schema: Record<string, unknown>;
  /** A shape-valid example object, generated from the structure. */
  example: Record<string, unknown>;
}

function typeName(kind: SolverParameter['kind'], t: SolverPromptTexts): string {
  if (kind === 'number') return t.typeNumber;
  if (kind === 'text') return t.typeText;
  if (kind === 'boolean') return t.typeBoolean;
  return t.typeRows;
}

/** The parenthetical after the key: type, unit, range, row limit, required. */
function annotation(param: SolverParameter, t: SolverPromptTexts): string {
  const teile: string[] = [];

  if (param.kind === 'rows') {
    const felder = Object.entries(param.fields ?? {})
      .map(([name, kind]) => `\`${name}\` (${typeName(kind, t)})`)
      .join(', ');
    teile.push(`${t.rowsWith} ${felder}`);
    if (param.maxRows !== undefined) {
      teile.push(t.maxRows.replace('{n}', String(param.maxRows)));
    }
  } else {
    teile.push(typeName(param.kind, t));
    if (param.unit) teile.push(param.unit);
    if (param.min !== undefined) teile.push(t.atLeast.replace('{v}', String(param.min)));
    if (param.max !== undefined) teile.push(t.atMost.replace('{v}', String(param.max)));
  }

  teile.push(param.required ? t.required : t.optional);
  return teile.join(', ');
}

/** An example value per column type — recognizably invented, so that nobody mistakes it for data. */
function sampleCell(kind: 'number' | 'text' | 'boolean'): unknown {
  if (kind === 'number') return 0;
  if (kind === 'boolean') return false;
  return 'text';
}

function sampleValue(param: SolverParameter): unknown {
  if (param.kind === 'rows') {
    const row: Record<string, unknown> = {};
    for (const [name, kind] of Object.entries(param.fields ?? {})) row[name] = sampleCell(kind);
    return [row];
  }
  if (param.kind === 'number') return param.min ?? 0;
  if (param.kind === 'boolean') return false;
  return 'text';
}

/** JSON schema fragment per parameter — for tools with structured output. */
function schemaOf(param: SolverParameter): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  if (param.description) base['description'] = param.description;

  if (param.kind === 'rows') {
    const props: Record<string, unknown> = {};
    for (const [name, kind] of Object.entries(param.fields ?? {})) {
      props[name] = {
        type: kind === 'number' ? 'number' : kind === 'boolean' ? 'boolean' : 'string',
      };
    }
    return {
      ...base,
      type: 'array',
      ...(param.maxRows !== undefined ? { maxItems: param.maxRows } : {}),
      items: {
        type: 'object',
        properties: props,
        required: Object.keys(props),
        additionalProperties: false,
      },
    };
  }
  if (param.kind === 'number') {
    return {
      ...base,
      type: 'number',
      ...(param.min !== undefined ? { minimum: param.min } : {}),
      ...(param.max !== undefined ? { maximum: param.max } : {}),
    };
  }
  return { ...base, type: param.kind === 'boolean' ? 'boolean' : 'string' };
}

/**
 * Builds prompt, JSON schema and example from a model structure.
 *
 * **Only the parameters** are described — never variables, constraints or the objective. This is
 * the separation from ADR 0147, here at its most visible point: what the language model is not
 * told, it cannot want to change either.
 */
export function buildSolverPrompt(
  structure: SolverModelStructure,
  texts: SolverPromptTexts = DEFAULT_SOLVER_PROMPT_TEXTS
): SolverPrompt {
  const props: Record<string, unknown> = {};
  const example: Record<string, unknown> = {};
  const zeilen: string[] = [];

  for (const param of structure.parameters) {
    props[param.key] = schemaOf(param);
    example[param.key] = sampleValue(param);
    const beschreibung = param.description ? `: ${param.description}` : '';
    zeilen.push(`- \`${param.key}\` (${annotation(param, texts)})${beschreibung}`);
  }

  const text = [
    texts.intro,
    '',
    texts.keysHeading,
    ...zeilen,
    '',
    texts.omitRule,
    '',
    texts.exampleHeading,
    '```json',
    JSON.stringify(example, null, 2),
    '```',
  ].join('\n');

  return {
    text,
    schema: {
      type: 'object',
      properties: props,
      required: structure.parameters.filter((p) => p.required).map((p) => p.key),
      additionalProperties: false,
    },
    example,
  };
}
