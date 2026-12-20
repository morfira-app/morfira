/**
 * **The outline of Administration › Betrieb** (operations; ADR 0461) — four groups instead of
 * nine equal-ranking tabs. The list sits **next to** the bundle (one exported list per bundle), so
 * that tab bar, quick search and guard
 * read the same one; `AdminOperationsHubPage` assigns the tabs' components.
 *
 * - **Zustand** (health): Is the instance OK? — operations check, the open setup,
 *   self-monitoring, runs, database health, plus “Was sieht mein Betreuer?” (the status report,
 *   ADR 0513).
 * - **Sicherung & Aufbewahrung** (backup & retention): what stays, and for how long?
 * - **KI-Kosten** (AI costs): what does the AI consume? — the apps' usage and the budgets in Core (ADR 0462).
 * - **Werkzeuge** (tools): look for yourself — the SQL console.
 *
 * **The setup is a tab only as long as it is open.** Once done, it becomes a row in the
 * operations check (check `inbetriebnahme`), and an old link to `?tab=setup` leads there via the
 * tab alias (`reiter-aliasse.ts`); the list stays under `/setup` and in the quick search.
 *
 * The address keys (`?tab=`) stay as they were: the groups are presentation, not an address —
 * bookmarks, the operations check's “Beheben” (fix) jumps and e2e specs apply unchanged.
 *
 * A tab that is listed here and is not a component of the apps must be a location of the built-in parts'
 * outline (`BESTANDTEIL_REITER_IN_EINTRAEGEN` with entry `operations`) — this is how the state of
 * Core comes under “Zustand”, and how the budgets of Core (`core-budgets`) sit under “KI-Kosten”.
 */

/** The apps' tabs in “Betrieb” — one component each in `AdminOperationsHubPage`. */
export type BetriebsReiter =
  | 'check'
  | 'betreuung'
  | 'leitstand'
  | 'setup'
  | 'ops'
  | 'monitoring'
  | 'db-health'
  | 'backups'
  | 'retention'
  | 'ai-usage'
  | 'diagnose';

/** The i18n key of the name per tab (E9: “Läufe”, “Sicherungen”, “SQL-Konsole”). */
export const BETRIEB_REITER_TITEL: Readonly<Record<BetriebsReiter, string>> = {
  check: 'betriebsCheck.title',
  betreuung: 'statusbericht.title',
  leitstand: 'leitstand.title',
  setup: 'setup.title',
  ops: 'ops.title',
  monitoring: 'monitoring.title',
  'db-health': 'dbHealth.title',
  backups: 'backup.title',
  retention: 'retention.title',
  'ai-usage': 'aiUsage.title',
  diagnose: 'dbConsole.tabTitle',
};

export interface BetriebsGruppe {
  key: 'zustand' | 'sicherung' | 'ki-kosten' | 'werkzeuge';
  /** i18n key of the heading in the secondary navigation. */
  titelKey: string;
  /** Tab keys in display order — tabs of the apps or locations of a built-in part. */
  reiter: readonly string[];
}

export const BETRIEB_GRUPPEN: readonly BetriebsGruppe[] = [
  {
    key: 'zustand',
    titelKey: 'verwaltung.betrieb.gruppe.zustand',
    reiter: ['check', 'setup', 'ops', 'monitoring', 'db-health', 'betreuung', 'leitstand'],
  },
  {
    key: 'sicherung',
    titelKey: 'verwaltung.betrieb.gruppe.sicherung',
    reiter: ['backups', 'retention'],
  },
  // The budgets of Core sit next to the apps' usage (ADR 0462) — phase 3 (“KI-Kosten”)
  // merges both counting points here, without moving the page a second time.
  {
    key: 'ki-kosten',
    titelKey: 'verwaltung.betrieb.gruppe.kiKosten',
    reiter: ['ai-usage', 'core-budgets'],
  },
  { key: 'werkzeuge', titelKey: 'verwaltung.betrieb.gruppe.werkzeuge', reiter: ['diagnose'] },
];

/** Is the key an app tab in “Betrieb” (and not a location of a built-in part)? */
export function istBetriebsReiter(key: string): key is BetriebsReiter {
  return Object.prototype.hasOwnProperty.call(BETRIEB_REITER_TITEL, key);
}

/** The group of a tab — `undefined` if it is in none. */
export function betriebsGruppeDes(reiter: string): BetriebsGruppe | undefined {
  return BETRIEB_GRUPPEN.find((g) => g.reiter.includes(reiter));
}
