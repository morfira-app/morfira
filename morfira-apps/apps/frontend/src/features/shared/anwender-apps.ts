import { hatFestenEinstieg, inAnwenderListe, istAppDesKunden } from '@morfira/zod-schemas';
import type { Application } from '@morfira/types';

/**
 * **Which apps a list shows** (ADR 0452, 0453). `/api/apps` stays complete and marks via
 * `systemKey`: a good twenty places
 * resolve the app of the address from it (shell, frame, administration of the app, selection lists
 * for secrets, budgets, workflow targets …) — a hard filter on the server would have made the
 * maintenance of what remains to the operator on a built-in part unreachable. Omission happens at
 * the place of the list.
 *
 * Drei Fragen, drei Helfer:
 * - {@link kundenApps} — the customer's apps: app bar, switcher (every mode), “Alle Apps” (All
 *   apps), the counts. No built-in part appears here.
 * - {@link anwenderApps} — what users reach: start app, return path. Without the Core
 *   administration (it lives in the Administration), with Knowledge.
 * - {@link festeEinstiege} — the built-in parts with their own fixed entry in the shell
 *   (Knowledge), as far as the person may open them: what is in the list, they may open
 *   (`zugaenglicheAppIds`, ADR 0299).
 *
 * Which place takes which list is recorded by `anwender-apps.test.ts` — a new place has to classify
 * itself there.
 */
export function kundenApps<T extends Pick<Application, 'systemKey'>>(apps: readonly T[]): T[] {
  return apps.filter((a) => istAppDesKunden(a.systemKey));
}

/** The apps that users reach — without the Core administration, with Knowledge (see above). */
export function anwenderApps<T extends Pick<Application, 'systemKey'>>(apps: readonly T[]): T[] {
  return apps.filter((a) => inAnwenderListe(a.systemKey));
}

/** The built-in parts with a fixed entry that are in the person's list (see above). */
export function festeEinstiege<T extends Pick<Application, 'systemKey'>>(apps: readonly T[]): T[] {
  return apps.filter((a) => hatFestenEinstieg(a.systemKey));
}
