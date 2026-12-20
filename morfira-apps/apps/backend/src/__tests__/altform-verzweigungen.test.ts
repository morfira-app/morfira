import { describe, expect, it } from 'vitest';
import {
  LEGACY_WEITER_AUSGAENGE,
  normalizeActionConfig,
  normalizeWorkflowConfig,
} from '@morfira/zod-schemas';
import { BRANCHING_TYPES, resumeGraph, walkGraph, type WalkState } from '../services/graph-run.js';

/**
 * Legacy-form workflows branch over the engine's outputs (existing-data finding B4, 2026-11).
 *
 * A workflow in the legacy format `{ steps: [...] }` is lifted into the graph when read
 * (`normalizeWorkflowConfig` → `legacyStepsToGraph`). The conversion attached every step except
 * `condition` to the output `out` — but for an approval the engine follows only `approved`/`rejected`
 * after the decision. The run ended silently as `success` after “Freigeben” (approve); the steps after it
 * never ran. The same class as ADR 0418, one place further on: there the assistant's graph builder,
 * here the conversion of stored legacy configs — it takes effect on every read, so also for
 * existing data.
 */

type Knoten = { id: string; type: string };

/** Runs the graph; a wait point pauses, `entscheidung` resumes. Returns the types in order. */
async function lauf(
  config: {
    nodes: Knoten[];
    edges: Array<{ source: string; target: string; sourceHandle: string; id: string }>;
  },
  zweig: (n: Knoten) => string | undefined,
  entscheidung?: string
): Promise<string[]> {
  const gelaufen: string[] = [];
  const schritt = async (n: Knoten) => {
    gelaufen.push(n.type);
    if (n.type === 'approval' || n.type === 'user_interaction') return { pause: true };
    const b = zweig(n);
    return b === undefined ? {} : { branch: b };
  };
  const r = await walkGraph(config, schritt);
  if (r.paused && entscheidung) {
    const state = r.state as WalkState;
    const pausiert = config.nodes.find((n) => n.id === state.pausedNodeId)!;
    await resumeGraph(config, state, entscheidung, pausiert.type, schritt);
  }
  return gelaufen;
}

const danach = { type: 'set_variable', key: 'danach', value: 'ja' };

describe('Altform-Workflows: verzweigende Schritte führen zum nächsten Schritt', () => {
  it('jeder verzweigende Typ der Engine hat seine Ausgänge in der Umwandlung', () => {
    expect([...BRANCHING_TYPES].filter((t) => !(t in LEGACY_WEITER_AUSGAENGE))).toEqual([]);
  });

  it('Freigabe ohne Zweige: nach „freigegeben“ läuft der nächste Schritt, nach „abgelehnt“ nicht', async () => {
    const config = normalizeWorkflowConfig({
      steps: [{ type: 'approval', message: 'Bitte freigeben' }, danach],
    });
    expect(config.edges.some((e) => e.sourceHandle === 'out' && e.source === 'n0')).toBe(false);
    expect(await lauf(config, () => undefined, 'approved')).toEqual(['approval', 'set_variable']);
    expect(await lauf(config, () => undefined, 'rejected')).toEqual(['approval']);
  });

  it('Aufgabe (user_interaction) ohne Zweige: nach „released“ weiter, nach „rejected“ Ende', async () => {
    const config = normalizeWorkflowConfig({
      steps: [{ type: 'user_interaction', message: 'Prüfen' }, danach],
    });
    expect(await lauf(config, () => undefined, 'released')).toEqual([
      'user_interaction',
      'set_variable',
    ]);
    expect(await lauf(config, () => undefined, 'rejected')).toEqual(['user_interaction']);
  });

  it('switch und ai_condition laufen in der Liste weiter; condition behält onFalse', async () => {
    const config = normalizeWorkflowConfig({
      steps: [
        { type: 'switch', field: '${vars.art}', cases: [{ value: 'a', handle: 'fall_a' }] },
        { type: 'ai_condition', question: 'Passt es?' },
        danach,
      ],
    });
    const zweig = (n: Knoten) =>
      n.type === 'switch' ? 'default' : n.type === 'ai_condition' ? 'true' : undefined;
    expect(await lauf(config, zweig)).toEqual(['switch', 'ai_condition', 'set_variable']);
    const nein = (n: Knoten) =>
      n.type === 'switch' ? 'fall_a' : n.type === 'ai_condition' ? 'false' : undefined;
    // Legacy-form meaning: without onFalse: "continue" the condition ends at the no output.
    expect(await lauf(config, nein)).toEqual(['switch', 'ai_condition']);
  });

  it('try in einer Altform-Aktion läuft nach Erfolg und nach Fehler weiter', async () => {
    const config = normalizeActionConfig({
      steps: [
        { type: 'try', actionId: 7 },
        { type: 'log', message: 'weiter' },
      ],
    }) as unknown as Parameters<typeof lauf>[0];
    for (const ausgang of ['success', 'error']) {
      expect(await lauf(config, (n) => (n.type === 'try' ? ausgang : undefined))).toEqual([
        'try',
        'log',
      ]);
    }
  });
});
