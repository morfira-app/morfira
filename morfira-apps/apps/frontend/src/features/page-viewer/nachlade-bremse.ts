/**
 * The brake against reload loops (demo finding A5, ADR 0388).
 *
 * On an AI-built page, UI rules (`reload_data`) reloaded elements that reloaded anyway via their tokens
 * — the page sent 217 `/resolve` calls in 1.7 s on opening until the server throttled with 429;
 * afterwards no app was reachable for a minute. The runtime rule
 * `reload-schleife` (ADR 0145) did detect such a thing, but only in inspection mode and only afterwards.
 *
 * This brake sits **before** the fetch: if an element loads more than `ab` times within `fensterMs`, it is
 * halted for the rest of the page visit. The threshold lies far above what a human triggers
 * (20 reloads in 2 s per element) — whoever types triggers at most one per key.
 */
export const BREMSE_AB = 20;
export const BREMSE_FENSTER_MS = 2000;

export interface NachladeBremse {
  /** Which of the requested elements may load — and which were just halted? */
  pruefe(ids: readonly number[]): { erlaubt: number[]; neuAngehalten: number[] };
  /** Is this element halted? */
  angehalten(id: number): boolean;
}

export function createNachladeBremse(
  ab = BREMSE_AB,
  fensterMs = BREMSE_FENSTER_MS,
  jetzt: () => number = () => Date.now()
): NachladeBremse {
  const verlauf = new Map<number, number[]>();
  const halt = new Set<number>();
  return {
    pruefe(ids) {
      const t = jetzt();
      const erlaubt: number[] = [];
      const neuAngehalten: number[] = [];
      for (const id of ids) {
        if (halt.has(id)) continue;
        const zeiten = (verlauf.get(id) ?? []).filter((z) => t - z < fensterMs);
        zeiten.push(t);
        verlauf.set(id, zeiten);
        if (zeiten.length > ab) {
          halt.add(id);
          neuAngehalten.push(id);
        } else {
          erlaubt.push(id);
        }
      }
      return { erlaubt, neuAngehalten };
    },
    angehalten: (id) => halt.has(id),
  };
}
