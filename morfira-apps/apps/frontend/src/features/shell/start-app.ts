import type { Application } from '@morfira/types';

import { kundenApps } from '../shared/anwender-apps.js';

/**
 * The app with which the installation opens (ADR 0352) — pure, so the rule is checkable on its own.
 *
 * Until now `/` opened the first app of the list, i.e. the alphabetically first: a business that has
 * “Dachdecker” (roofer) and “Auswertung” (evaluation) landed in the evaluation every morning.
 *
 * `apps` are the apps the person reaches (`anwenderApps`, with Knowledge — ADR 0453).
 *
 * 1. The configured start app (`ui.start_app`), if it is in the person's app list. The list
 *    comes from the server and contains only what they may see — a start app without access is
 *    thereby skipped, never opened. Knowledge may be a start app: a business may start with
 *    Knowledge.
 * 2. Otherwise the first app **of the customer** (the previous way) — never a built-in part of
 *    Morfira: Knowledge comes with the version on every instance and would otherwise stand first
 *    everywhere.
 * 3. Otherwise the first entry of `ersatz` (replacement) — the shell passes the fixed entry
 *    (Knowledge) here for persons who create no apps: whoever may open only Knowledge should land
 *    there, not in front of the sentence “keine Apps” (no apps). For instance admins `ersatz` stays
 *    empty — they see the start screen with the ways to the first own app.
 * 4. Otherwise none — then the start screen stays.
 */
export function pickStartApp(
  startAppId: number | null | undefined,
  apps: readonly Application[],
  ersatz: readonly Application[] = []
): Application | undefined {
  const eingestellt = startAppId == null ? undefined : apps.find((a) => a.id === startAppId);
  return eingestellt ?? kundenApps(apps)[0] ?? ersatz[0];
}
