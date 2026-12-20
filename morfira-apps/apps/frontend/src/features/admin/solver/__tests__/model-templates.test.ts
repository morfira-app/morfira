// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { checkSolverModel, solverModelStructureSchema } from '@morfira/zod-schemas';

import { SOLVER_MODEL_TEMPLATES } from '../model-templates.js';

/**
 * Guard of the shipped templates (ADR 0147).
 *
 * A template is the first contact with the model format — whoever chooses one and immediately
 * sees a list of errors takes the tool for broken, not their input. The check is cheap
 * and would have saved the first attempt: two of the three templates use a bound per group
 * that the validator initially rejected.
 */
describe('Solver-Modellvorlagen', () => {
  it('ships at least one template', () => {
    expect(SOLVER_MODEL_TEMPLATES.length).toBeGreaterThan(0);
  });

  for (const tpl of SOLVER_MODEL_TEMPLATES) {
    it(`'${tpl.key}' is shape-valid and internally consistent`, () => {
      const shape = solverModelStructureSchema.safeParse(tpl.structure);
      expect(shape.success, `Zod: ${shape.error?.issues[0]?.message ?? ''}`).toBe(true);
      if (!shape.success) return;

      const check = checkSolverModel(shape.data);
      expect(check.issues, `Befunde in '${tpl.key}'`).toEqual([]);
    });
  }

  it('gives every template a distinct key and an i18n label key', () => {
    const keys = SOLVER_MODEL_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    // Rule 14: no German literal in the UI — the template carries a key.
    for (const tpl of SOLVER_MODEL_TEMPLATES) {
      expect(tpl.labelKey).toMatch(/^solverModels\.templates\./);
    }
  });
});
