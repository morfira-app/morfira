import { fetchCoreSetupStatus, type CoreStatusResult } from '../ai/core-status.js';
import { CORE_PRUEFUNGEN, bewerteCoreEinzel, bewerteCoreErreichbar } from './core-bewertung.js';
import { registerBetriebsCheck } from './register.js';

/**
 * The core's items in the operations check (ADR 0464): "Morfira Core reachable" and one item per core
 * check (`CORE_PRUEFUNGEN`). **One** check per item in the register, but **one** query for all of them:
 * a run starts all checks at the same time, and without a shared query each of the eight items would
 * ask the core on its own — the same status eight times.
 *
 * The register stays at "one finding per check" (sorting, traffic light, counter in the menu, texts via
 * the key); what has nothing to say without a core is **dropped** (`entfaellt`) instead of coloring the
 * traffic light as "not checkable".
 */

/** For this long the items of one run share one answer — longer than a run (deadline 6 s), shorter
 *  than any interval in which someone asks again. */
export const CORE_ABFRAGE_TEILEN_MS = 10_000;

let abfrage: { at: number; ergebnis: Promise<CoreStatusResult> } | null = null;

/** The core's status for one run — shared, never an exception. */
export function coreStatusFuerCheck(
  jetzt = Date.now(),
  holen: () => Promise<CoreStatusResult> = fetchCoreSetupStatus
): Promise<CoreStatusResult> {
  if (abfrage && jetzt - abfrage.at < CORE_ABFRAGE_TEILEN_MS) return abfrage.ergebnis;
  const ergebnis = holen().catch(
    (err: unknown): CoreStatusResult => ({
      kind: 'unreachable',
      connection: 'Morfira Core',
      reason: err instanceof Error ? err.message : 'status query failed',
    })
  );
  abfrage = { at: jetzt, ergebnis };
  return ergebnis;
}

export function verwirfCoreStatusFuerCheck(): void {
  abfrage = null;
}

registerBetriebsCheck({
  key: 'coreErreichbar',
  thema: 'core',
  schwere: 'muss',
  async pruefe() {
    return bewerteCoreErreichbar(await coreStatusFuerCheck());
  },
});

for (const pruefung of CORE_PRUEFUNGEN) {
  registerBetriebsCheck({
    key: pruefung.key,
    thema: 'core',
    schwere: pruefung.schwere,
    async pruefe() {
      return bewerteCoreEinzel(await coreStatusFuerCheck(), pruefung);
    },
  });
}
