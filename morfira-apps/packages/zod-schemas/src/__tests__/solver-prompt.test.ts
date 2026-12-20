import { describe, it, expect } from 'vitest';

import { buildSolverPrompt } from '../solver-prompt.js';
import { solverModelStructureSchema, type SolverModelStructure } from '../solver.js';

/**
 * Guard of the generated prompt (ADR 0149).
 *
 * Two promises depend on it: it is **complete** (every parameter is in it, otherwise the
 * model guesses) and it is **restricted** (restrictions, variables and objective are NOT in it, otherwise
 * a language model might want to write them along). The second is the more important one — it is the
 * most visible place of the separation from ADR 0147.
 */

const MODELL: SolverModelStructure = solverModelStructureSchema.parse({
  parameters: [
    {
      key: 'items',
      kind: 'rows',
      description: 'Die zur Auswahl stehenden Posten.',
      fields: { id: 'text', cost: 'number', benefit: 'number' },
      maxRows: 5000,
    },
    { key: 'budget', kind: 'number', unit: '€', min: 0, description: 'Die Obergrenze.' },
    { key: 'note', kind: 'text', required: false },
  ],
  variables: [{ key: 'take', kind: 'binary', over: ['items'] }],
  constraints: [
    {
      name: 'geheime_regel',
      form: 'sum_at_most',
      terms: [{ variable: 'take', weight: 'cost' }],
      groupBy: [],
      limit: 'budget',
    },
  ],
  objective: { direction: 'max', terms: [{ variable: 'take', weight: 'benefit' }] },
});

describe('buildSolverPrompt', () => {
  it('names every parameter with its type, unit and range', () => {
    const { text } = buildSolverPrompt(MODELL);
    expect(text).toContain('`items`');
    expect(text).toContain('`budget`');
    expect(text).toContain('`note`');
    expect(text).toContain('€');
    expect(text).toContain('mindestens 0');
    expect(text).toContain('höchstens 5000 Einträge');
    // The columns of a row collection must be included — without them the model guesses the field names.
    expect(text).toContain('`cost`');
    expect(text).toContain('`benefit`');
  });

  it('carries the admin description into the prompt', () => {
    expect(buildSolverPrompt(MODELL).text).toContain('Die zur Auswahl stehenden Posten.');
  });

  it('marks required and optional parameters differently', () => {
    const { text } = buildSolverPrompt(MODELL);
    expect(text).toContain('Pflicht');
    expect(text).toContain('optional');
  });

  it('never mentions constraints, variables or the objective', () => {
    // The core promise: what the language model is not told about, it cannot want to change.
    // A prompt that lists the restrictions invites exactly that.
    const { text, schema } = buildSolverPrompt(MODELL);
    for (const verboten of ['geheime_regel', 'sum_at_most', 'take', 'objective', 'direction']) {
      expect(text, `"${verboten}" darf nicht im Prompt stehen`).not.toContain(verboten);
    }
    expect(JSON.stringify(schema)).not.toContain('geheime_regel');
  });

  it('produces an example that matches its own schema', () => {
    const { schema, example } = buildSolverPrompt(MODELL);
    const props = (schema as { properties: Record<string, { type: string }> }).properties;
    for (const [key, def] of Object.entries(props)) {
      const wert = example[key];
      if (def.type === 'array') expect(Array.isArray(wert)).toBe(true);
      else expect(typeof wert).toBe(def.type === 'number' ? 'number' : def.type);
    }
    // Required fields of the schema are exactly the parameters declared as required.
    expect((schema as { required: string[] }).required.sort()).toEqual(['budget', 'items']);
  });

  it('instructs to omit unknown values instead of guessing', () => {
    // Without this rule a model fills gaps with something plausible — and an invented value is
    // worse than a missing one, because it goes unnoticed.
    expect(buildSolverPrompt(MODELL).text).toMatch(/lasse den Schlüssel weg/);
  });

  it('uses the texts it is given, so the frame can be translated', () => {
    const { text } = buildSolverPrompt(MODELL, {
      intro: 'INTRO',
      keysHeading: 'KEYS',
      omitRule: 'OMIT',
      exampleHeading: 'EXAMPLE',
      typeNumber: 'number',
      typeText: 'text',
      typeBoolean: 'boolean',
      typeRows: 'list',
      rowsWith: 'list of objects with',
      maxRows: 'at most {n}',
      atLeast: 'min {v}',
      atMost: 'max {v}',
      required: 'required',
      optional: 'optional',
    });
    expect(text).toContain('INTRO');
    expect(text).toContain('at most 5000');
    expect(text).not.toContain('Pflicht');
  });
});
