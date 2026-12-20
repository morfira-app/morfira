import { describe, it, expect } from 'vitest';
import { actionNodeSchema, actionStepSchema } from '../action.js';

/**
 * **Every step type is also a node type.** Actions are stored as a *graph*; the
 * save route validates against `actionNodeSchema`. A step that exists only in `actionStepSchema`
 * is therefore **not creatable** — every action with it fails with a `VALIDATION_ERROR` whose
 * message simply does not list the type.
 *
 * That is exactly what `js_transform` was (ADR 0068): engine registration, editor field component,
 * sandbox spike and step schema were all there — the one line in the node union was missing, and
 * the whole step was unusable. No test noticed, because all of them checked against the **step**
 * union.
 */

/** The `type` literals of a discriminated union — the single truth about its extent. */
function typen(schema: {
  options: ReadonlyArray<{ shape: { type: { value: string } } }>;
}): string[] {
  return schema.options.map((o) => o.shape.type.value).sort();
}

/**
 * `start` is the entry point of the graph and deliberately **not** a step: it does nothing, it only marks
 * where the run begins. The only permissible difference between the two unions.
 */
const NUR_KNOTEN = ['start'];

describe('Step-Union und Knoten-Union', () => {
  it('jeder Step ist auch ein Knoten — sonst ist er gebaut, aber nicht speicherbar', () => {
    const steps = typen(actionStepSchema as never);
    const nodes = typen(actionNodeSchema as never);
    expect(steps.filter((t) => !nodes.includes(t))).toEqual([]);
  });

  it('umgekehrt gibt es nur den Startknoten', () => {
    const steps = typen(actionStepSchema as never);
    const nodes = typen(actionNodeSchema as never);
    expect(nodes.filter((t) => !steps.includes(t))).toEqual(NUR_KNOTEN);
  });

  it('kennt js_transform als Knoten (der Fall, der die Regel gekostet hat)', () => {
    expect(typen(actionNodeSchema as never)).toContain('js_transform');
  });

  it('nimmt einen js_transform-Knoten mit Position an', () => {
    const knoten = actionNodeSchema.safeParse({
      id: 't',
      type: 'js_transform',
      position: { x: 0, y: 0 },
      fn: 'council_config',
      input: '{}',
      resultKey: 'cfg',
    });
    expect(knoten.success).toBe(true);
  });
});
