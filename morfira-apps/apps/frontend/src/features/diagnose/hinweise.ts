import { sammleLaufzeitHinweise, type Hinweis } from '@morfira/builder-shared';
import type { PageInspect } from '../../stores/page-inspect.js';
import type { TraceEntry } from '../../stores/page-trace.js';
import { getHidden } from '../../stores/page-inspect.js';

export type { Hinweis };

/**
 * The bridge from what the viewer knows to the **pure** hint rules (ADR 0145).
 *
 * The rules themselves live in the shared package and know neither store nor React — here only
 * their input is created. Kept separate so that the mapping is as testable as the rules:
 * A hint that does not trigger because a field did not arrive cannot be told apart
 * from a silent rule.
 */
export function hinweiseFuerSeite(
  seite: PageInspect | null,
  spur: readonly TraceEntry[],
  slowSourceMs?: number
): Hinweis[] {
  if (!seite) return [];
  return sammleLaufzeitHinweise({
    elements: seite.elements.map((el) => {
      const versteckt = el.ref ? getHidden(el.ref) : undefined;
      return {
        id: el.id,
        ref: el.ref,
        type: el.type,
        sourceType: el.sourceType,
        rowCount: el.rowCount,
        sourceParams: el.sourceParams,
        ...(el.error ? { error: { kind: el.error.kind, ...(el.error.detail ? { detail: el.error.detail } : {}) } } : {}),
        ...(el.debug
          ? {
              anweisung: {
                text: el.debug.text,
                values: el.debug.values,
                durationMs: el.debug.durationMs,
                ...(el.debug.cacheHit !== undefined ? { cacheHit: el.debug.cacheHit } : {}),
              },
            }
          : {}),
        ...(versteckt ? { hidden: versteckt } : {}),
      };
    }),
    trace: spur.map((e) => ({
      at: e.at,
      kind: e.kind,
      detail: e.detail,
      ...(e.ref ? { ref: e.ref } : {}),
      ...(e.status ? { status: e.status } : {}),
      ...(e.durationMs !== undefined ? { durationMs: e.durationMs } : {}),
      ...(e.runId !== undefined ? { runId: e.runId } : {}),
    })),
    rules: seite.rules,
    params: seite.params,
    ...(slowSourceMs !== undefined ? { slowSourceMs } : {}),
  });
}
