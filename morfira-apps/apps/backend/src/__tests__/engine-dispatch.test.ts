import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

/**
 * Architecture invariant (genericity, ADR 0002/0013/0019, coding rule 15a/15c):
 * The engine CORES dispatch step/node types exclusively via the respective
 * registry (`getStepHandler` / `getWorkflowStepHandler`) — never via a
 * `switch (step.type)` or an `if (x.type === …)` chain. A new step type is
 * data (registry entry), not engine code. This test turns the invariant into
 * a gate instead of a mere convention.
 *
 * Deliberately NOT checked: the step handler files (steps.ts/steps-*.ts) — there
 * a single handler (e.g. the `switch` step itself) may branch internally.
 */

const sourceOf = (relPath: string): string =>
  readFileSync(fileURLToPath(new URL(`../${relPath}`, import.meta.url)), 'utf8');

/** Roughly strips line/block comments so that mentions in docs do not produce hits. */
const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const ENGINE_CORES = [
  'services/actions/engine.ts',
  'services/actions/graph-executor.ts',
  'services/workflows/engine.ts',
  'services/data-source.ts',
] as const;

describe('engine core dispatch invariant', () => {
  for (const core of ENGINE_CORES) {
    it(`${core} dispatches via registry, not a type switch`, () => {
      const code = stripComments(sourceOf(core));

      // (1) No JS `switch (…)` in the engine core.
      expect(code, `${core} must not contain a switch statement`).not.toMatch(/\bswitch\s*\(/);

      // (2) No hard-wired `if (x.type === '…')` dispatch chain.
      expect(code, `${core} must not branch on a literal step/node type`).not.toMatch(
        /\b(?:step|node|element)\.type\s*===\s*['"]/
      );
    });
  }

  it('the action engine resolves handlers through getStepHandler', () => {
    expect(sourceOf('services/actions/engine.ts')).toMatch(/getStepHandler\(/);
  });

  it('the workflow engine resolves handlers through getWorkflowStepHandler', () => {
    expect(sourceOf('services/workflows/engine.ts')).toMatch(/getWorkflowStepHandler\(/);
  });

  // ADR 0044: the data source facade does not know any source type by name — the former
  // `if (type === 'record') …` dispatch lives on as a handler registry under services/data-sources/.
  it('the data-source facade resolves handlers through getDataSourceHandler', () => {
    const code = stripComments(sourceOf('services/data-source.ts'));
    expect(code).toMatch(/getDataSourceHandler\(/);
    expect(code, 'data-source.ts must not branch on a literal source type').not.toMatch(
      /===\s*['"]/
    );
  });
});
