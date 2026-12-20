import { getSetupStatus } from '../setup-status.js';
import { registerBetriebsCheck } from './register.js';

/**
 * **Commissioning as a row in the operations check** (ADR 0461). Until now
 * it was a tab next to the operations check and, after the last ticked step, still looked like a
 * workplace. Now it is a tab under "Operations › Health" only while it is open; afterwards this row
 * says it is done.
 *
 * Severity `info`: the open steps are rated by the checks they refer to (backup, alert recipient,
 * login …) — the traffic light should not fire twice for the same thing. While open, the row names
 * the number of steps and leads into the tab with "Fix".
 *
 * A file of its own, not in `pruefungen.ts`: `setup-status.ts` reads the alert recipient from there —
 * this keeps the import free of a cycle.
 */
registerBetriebsCheck({
  key: 'inbetriebnahme',
  thema: 'betrieb',
  schwere: 'info',
  async pruefe() {
    const stand = await getSetupStatus();
    const gesamt = stand.steps.length;
    if (stand.complete) {
      return { status: 'ok', detail: `${gesamt - stand.openCount}/${gesamt}` };
    }
    return {
      status: 'warn',
      grund: 'offen',
      detail: `${gesamt - stand.openCount}/${gesamt}`,
      href: '/admin-global/operations',
      tab: 'setup',
    };
  },
});
