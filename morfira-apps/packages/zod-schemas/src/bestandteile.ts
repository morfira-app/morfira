import { z } from 'zod';

/**
 * **Built-in parts of Morfira** (ADR 0450): apps that were not built by the
 * operator but come with the software — today the Core administration (formerly “Core
 * Console”) and “Wissen” (Knowledge). The product code refers to them by fixed name; therefore they can be neither
 * deleted nor switched off, renamed or rebuilt (B2).
 *
 * **The one list.** Backend (protection, reconciliation with the version — ADR 0451) and UI (marking,
 * Administration menu) read it here. The marker itself is on the app (`app.application.system_key`,
 * mig. 268) and does not hang on the short name: after recognition only the column counts.
 */
export const BESTANDTEILE = [
  {
    schluessel: 'core-verwaltung',
    /** Short name under which the reconciliation creates the app and under which the earlier release found it. */
    werkKuerzel: 'core-console',
    /**
     * HTTP connector that only the factory bundle carries — the second half of recognizing an app that
     * arose before the marker (mig. 268, reconciliation ADR 0451). A customer's app that happens to be
     * named like the bundle does not have it.
     */
    kennConnector: 'core-admin',
    /**
     * The bundle, relative to the bundle directory (`bundles/` in the repo, `BESTANDTEILE_DIR` in the image).
     * Read at runtime, never imported (ADR 0451).
     */
    buendel: 'core-console/core-console.json',
    /**
     * The app's own secrets that the bundle names as `${secret:db:…}` and that the reconciliation
     * writes from the environment at start (ADR 0451). Guard: `bestandteile-auslieferung.test.ts`.
     */
    geheimnisse: ['CORE_ADMIN_KEY', 'CORE_API_KEY'],
    /**
     * Where the built-in part lives in the shell — **never among the customer's apps**:
     * - `verwaltung` (ADR 0452) = in the Administration, instance level, section “KI & Wissen”; not in
     *   app bar, switcher, start screen, search and share targets of the users.
     * - `einstieg` (ADR 0453) = a tool of the users with its own, fixed entry in the shell,
     *   set apart from the customer's apps; reachable like an app (search, share target, start app),
     *   not counted.
     */
    ort: 'verwaltung',
    /**
     * Instance admins only (E4, ADR 0452): every runtime route of the app rejects all others — regardless of
     * what role they have on the app and which `minRole` an action carries. The actions run
     * with the Core's admin key (V4). Enforced in `middleware/rbac.ts`.
     */
    nurInstanzAdmins: true,
  },
  {
    schluessel: 'wissen',
    werkKuerzel: 'wissen',
    kennConnector: 'core-notes',
    buendel: 'wissen/wissen.json',
    geheimnisse: ['CORE_API_KEY'],
    ort: 'einstieg',
    nurInstanzAdmins: false,
  },
] as const;

export type BestandteilDefinition = (typeof BESTANDTEILE)[number];
export type BestandteilSchluessel = BestandteilDefinition['schluessel'];

export const bestandteilSchluesselSchema = z.enum(
  BESTANDTEILE.map((b) => b.schluessel) as [BestandteilSchluessel, ...BestandteilSchluessel[]]
);

export function bestandteilDefinition(
  schluessel: string | null | undefined
): BestandteilDefinition | undefined {
  return BESTANDTEILE.find((b) => b.schluessel === schluessel);
}

/**
 * Variables that the operator may **create and remove** on a built-in part: opt-ins that hang on
 * the app. Today only the MCP release (`AGENT_TOOLS_ENABLED`, ADR 0042). All other
 * variables come with the bundle; the operator changes only their value.
 */
export const BESTANDTEIL_BETREIBER_VARIABLEN: readonly string[] = ['AGENT_TOOLS_ENABLED'];

interface VariablenEintrag {
  key: string;
  value?: string | null | undefined;
  description?: string | null | undefined;
}

/**
 * What a new variable set may change on a built-in part — pure, so that route and tool
 * read the same rule. `null` means allowed; otherwise the reason (English, for server and agent).
 *
 * Allowed are **values** of existing variables (e.g. `WISSENS_SETUP`, which the bundle ships empty)
 * and the operator switches from {@link BESTANDTEIL_BETREIBER_VARIABLEN}. Creating or removing keys
 * or changing their description is rebuilding — the next release brings that.
 */
export function variablenAenderungFuerBestandteil(
  vorher: readonly VariablenEintrag[],
  nachher: readonly VariablenEintrag[]
): string | null {
  const betreiber = new Set(BESTANDTEIL_BETREIBER_VARIABLEN);
  const alt = new Map(vorher.filter((v) => !betreiber.has(v.key)).map((v) => [v.key, v]));
  const neu = new Map(nachher.filter((v) => !betreiber.has(v.key)).map((v) => [v.key, v]));
  const dazu = [...neu.keys()].filter((k) => !alt.has(k));
  const weg = [...alt.keys()].filter((k) => !neu.has(k));
  if (dazu.length > 0) return `variables cannot be added: ${dazu.join(', ')}`;
  if (weg.length > 0) return `variables cannot be removed: ${weg.join(', ')}`;
  const text = (d: string | null | undefined) => (d ?? '').trim();
  const umbenannt = [...neu.values()].filter(
    (v) => text(v.description) !== text(alt.get(v.key)?.description)
  );
  if (umbenannt.length > 0) {
    return `descriptions come with the delivery: ${umbenannt.map((v) => v.key).join(', ')}`;
  }
  return null;
}

/**
 * Is the app **reachable for users** — quick search (app and pages), share targets, start app,
 * return path from the Administration? No only for built-in parts that live in the Administration (ADR 0452, E9 a).
 * Knowledge (`einstieg`) yes: it is a tool of the users (ADR 0453).
 *
 * Not to be confused with {@link istAppDesKunden}: among the customer's apps (bar, switcher,
 * “Alle Apps”, counters) there is no built-in part. The lists of the Administration (“Apps verwalten”,
 * selection lists for secrets, budgets, workflows …) include all, marked via `systemKey`.
 */
export function inAnwenderListe(systemKey: string | null | undefined): boolean {
  return bestandteilDefinition(systemKey)?.ort !== 'verwaltung';
}

/**
 * Does the app stand **among the customer's apps** — app bar, switcher (every mode), “Alle Apps”,
 * the counters “first app” and “apps active”, the old page builder? No for every built-in part with its
 * own place (ADR 0452, 0453): nobody built it, it comes with the software. A marker that
 * this code does not know (a newer version wrote it) counts as an app, as before.
 */
export function istAppDesKunden(systemKey: string | null | undefined): boolean {
  return bestandteilDefinition(systemKey) === undefined;
}

/** Does the built-in part have its own, fixed entry in the shell (ADR 0453 — Knowledge)? */
export function hatFestenEinstieg(systemKey: string | null | undefined): boolean {
  return bestandteilDefinition(systemKey)?.ort === 'einstieg';
}

/** The keys of the built-in parts that live in the Administration — for SQL (`<> ALL($n)`). */
export const BESTANDTEILE_IN_DER_VERWALTUNG: readonly string[] = BESTANDTEILE.filter(
  (b) => b.ort === 'verwaltung'
).map((b) => b.schluessel);

/**
 * The keys of all built-in parts — for SQL that counts only the customer's apps
 * (`system_key IS NULL OR system_key <> ALL($n)`, like {@link istAppDesKunden}).
 */
export const BESTANDTEIL_SCHLUESSEL: readonly string[] = BESTANDTEILE.map((b) => b.schluessel);

/** Must the app reject non-admins (E4)? */
export function nurFuerInstanzAdmins(systemKey: string | null | undefined): boolean {
  return bestandteilDefinition(systemKey)?.nurInstanzAdmins === true;
}

/**
 * **The entries of the Core administration that consist only of their pages** (ADR 0452):
 * built-in part → entries → pages. Each entry is a menu item of the “Instanz” level
 * in the section “KI & Wissen” under `/admin-global/<key>`; its pages are the tabs
 * (`?tab=<slug>`), in this order. Register entry, route and icon come from this list.
 *
 * Where a page **stands** is not told by this list alone but by the outline
 * {@link BESTANDTEIL_SEITEN_ORTE} — it combines these entries and the pages in mixed entries
 * ({@link BESTANDTEIL_REITER_IN_EINTRAEGEN}) (ADR 0461).
 */
export const BESTANDTEIL_EINTRAEGE = [
  {
    key: 'ai-operations',
    bestandteil: 'core-verwaltung',
    seiten: ['dashboard', 'monitoring', 'traces', 'autonomie', 'audit', 'betrieb'],
  },
  {
    key: 'ai-agents',
    bestandteil: 'core-verwaltung',
    seiten: ['arbeitsplatz', 'agents', 'skills', 'prompts', 'council-runs', 'eval', 'eval-runs'],
  },
  {
    key: 'ai-extensions',
    bestandteil: 'core-verwaltung',
    seiten: ['plugins', 'tools', 'mcp-servers'],
  },
  {
    key: 'ai-knowledge',
    bestandteil: 'core-verwaltung',
    seiten: ['collections', 'sources', 'dokumente', 'rules', 'notes', 'tools-rag'],
  },
  {
    key: 'ai-settings',
    bestandteil: 'core-verwaltung',
    seiten: ['settings', 'api-keys', 'anbindung', 'sitzungen'],
  },
] as const satisfies ReadonlyArray<{
  key: string;
  bestandteil: BestandteilSchluessel;
  seiten: readonly string[];
}>;

export type BestandteilEintrag = (typeof BESTANDTEIL_EINTRAEGE)[number];
export type BestandteilEintragKey = BestandteilEintrag['key'];

/**
 * Where a page of a built-in part stands in the Administration: **entry and tab** (ADR 0461).
 */
export interface BestandteilSeitenOrt {
  bestandteil: BestandteilSchluessel;
  /** The short name of the page in the bundle. */
  seite: string;
  /**
   * The entry of the “Instanz” level — its key is also the path: `/admin-global/<entry>`.
   * An entry from {@link BESTANDTEIL_EINTRAEGE} or an entry of the Administration with its own
   * component (“Betrieb” …) that shows the page next to its own tabs (mixed entry).
   */
  eintrag: string;
  /** The tab there (`?tab=`). In the Core administration's entries equal to the page's short name. */
  reiter: string;
}

/**
 * **Pages of a built-in part in a mixed entry** (ADR 0461): tabs that stand next to the tabs
 * of the apps in an entry such as “Betrieb”. The entry renders them with `BestandteilReiter`
 * (frontend, `features/verwaltung/`); which one does so is checked by `verwaltung-gliederung.test.ts`.
 *
 * Whoever moves a page here takes it out of its entry above; its old address redirects via the
 * tab aliases. If a whole pure entry drops out in the process, its route needs its own
 * redirect — or, as with “KI-Modelle”, an entry of the apps takes over its address.
 *
 * - **“KI-Modelle”** (`ai-models`, ADR 0462): the models in the Core,
 *   the assistants (Core setups — explicitly not models, L1) and the playground stand next to the
 *   connections and prices of the apps. The entry keeps the address of the former pure entry
 *   “Modelle & Kosten”; the tabs are named like the pages, so `?tab=models`/`?tab=playground`
 *   remain valid, and `ai-agents?tab=setups` follows the place via the alias.
 * - **“Budgets im Core”** stands under “Betrieb” in the group “KI-Kosten” next to the apps'
 *   AI usage (ADR 0462) — where phase 3 (“KI-Kosten”, B4) brings both counting points together, without moving the
 *   page a second time. Tab `core-budgets`, so that a future tab of the apps' budgets does not
 *   fight with it over `budgets`.
 * - **“Benachrichtigungen”** (`notifications`, ADR 0465): channels and event rules of the Core
 *   stand next to the apps' recipient list and the overview “Wer bekommt was?” — in “Ganze Instanz”,
 *   not under “KI & Wissen”: an operations alarm concerns the whole instance, the Core is one of
 *   several sources. The pure entry `ai-notifications` is dropped (redirect via
 *   {@link ENTFALLENE_EINTRAEGE}), the dead page “Kontakte” likewise ({@link ENTFALLENE_SEITEN}).
 */
export const BESTANDTEIL_REITER_IN_EINTRAEGEN: readonly BestandteilSeitenOrt[] = [
  { bestandteil: 'core-verwaltung', seite: 'models', eintrag: 'ai-models', reiter: 'models' },
  { bestandteil: 'core-verwaltung', seite: 'setups', eintrag: 'ai-models', reiter: 'setups' },
  {
    bestandteil: 'core-verwaltung',
    seite: 'playground',
    eintrag: 'ai-models',
    reiter: 'playground',
  },
  {
    bestandteil: 'core-verwaltung',
    seite: 'budgets',
    eintrag: 'operations',
    reiter: 'core-budgets',
  },
  {
    bestandteil: 'core-verwaltung',
    seite: 'channels',
    eintrag: 'notifications',
    reiter: 'channels',
  },
  {
    bestandteil: 'core-verwaltung',
    seite: 'event-rules',
    eintrag: 'notifications',
    reiter: 'event-rules',
  },
];

/**
 * **Pages of a built-in part that no longer exist** — and where their old address leads (ADR 0465).
 * “Kontakte” was read by no dispatch; anyone looking for recipients finds them under
 * “Empfänger & Alarme”.
 * The redirect from `/core-console/<page>` and from the dropped entry reads here.
 */
export const ENTFALLENE_SEITEN: Readonly<
  Record<string, { bestandteil: BestandteilSchluessel; eintrag: string; reiter: string }>
> = {
  'core-verwaltung:contacts': {
    bestandteil: 'core-verwaltung',
    eintrag: 'notifications',
    reiter: 'empfaenger',
  },
};

/**
 * **Entries of the Administration that no longer exist** — their route redirects (ADR 0465): `?tab=`
 * follows the page to its place (outline or {@link ENTFALLENE_SEITEN}), without a tab the first one
 * of the new entry applies.
 */
export const ENTFALLENE_EINTRAEGE: Readonly<
  Record<string, { nach: string; bestandteil: BestandteilSchluessel }>
> = {
  'ai-notifications': { nach: 'notifications', bestandteil: 'core-verwaltung' },
};

/**
 * Where an old address of a built-in part leads: `(entry, tab)` from the outline or from the
 * dropped pages — `undefined` if the page is unknown.
 */
export function bestandteilSeitenZiel(
  bestandteil: string,
  seite: string
): { eintrag: string; reiter: string } | undefined {
  const ort = bestandteilSeitenOrt(bestandteil, seite);
  if (ort) return { eintrag: ort.eintrag, reiter: ort.reiter };
  const weg = ENTFALLENE_SEITEN[`${bestandteil}:${seite}`];
  return weg ? { eintrag: weg.eintrag, reiter: weg.reiter } : undefined;
}

/** The address that a dropped entry together with `?tab=` means today — `null` if it was not dropped. */
export function entfallenerEintragZiel(
  eintrag: string,
  tab: string | null | undefined
): string | null {
  const weg = ENTFALLENE_EINTRAEGE[eintrag];
  if (!weg) return null;
  const ziel = tab ? bestandteilSeitenZiel(weg.bestandteil, tab) : undefined;
  const pfad = bestandteilEintragPfad(ziel?.eintrag ?? weg.nach);
  return ziel ? `${pfad}?tab=${encodeURIComponent(ziel.reiter)}` : pfad;
}

/**
 * **The outline: every page of a built-in part → (entry, tab)** (ADR 0461). From here read the
 * tab bars of the entries, the address of a page ({@link bestandteilSeitenAdresse}: quick search,
 * commissioning, operations check), the redirect of the old addresses `/core-console/<page>`, the
 * counterparts (ADR 0459), the tab aliases and the order in the bundle (`menue-struktur.mjs`).
 *
 * Guards (`core-console-bundle.test.ts`, `verwaltung-gliederung.test.tsx`): every page of the bundle
 * has **exactly one** place, every place names a page that exists, an entry that exists, and
 * a tab that the entry shows.
 */
export const BESTANDTEIL_SEITEN_ORTE: readonly BestandteilSeitenOrt[] = [
  ...BESTANDTEIL_EINTRAEGE.flatMap((e) =>
    e.seiten.map(
      (seite): BestandteilSeitenOrt => ({
        bestandteil: e.bestandteil,
        seite,
        eintrag: e.key,
        reiter: seite,
      })
    )
  ),
  ...BESTANDTEIL_REITER_IN_EINTRAEGEN,
];

/** The address of an entry — the instance level names no app (ADR 0434). */
export function bestandteilEintragPfad(key: string): string {
  return `/admin-global/${key}`;
}

/** Where this page of the built-in part stands — `undefined` if nowhere (then it is no page of the bundle). */
export function bestandteilSeitenOrt(
  bestandteil: string,
  seite: string
): BestandteilSeitenOrt | undefined {
  return BESTANDTEIL_SEITEN_ORTE.find((o) => o.bestandteil === bestandteil && o.seite === seite);
}

/** The pages of built-in parts that this entry shows as tabs — in the order of the outline. */
export function bestandteilOrteDesEintrags(eintrag: string): readonly BestandteilSeitenOrt[] {
  return BESTANDTEIL_SEITEN_ORTE.filter((o) => o.eintrag === eintrag);
}

/**
 * The address of a page of the built-in part in the Administration: `/admin-global/<entry>?tab=<tab>`.
 * `null` if the page stands in no entry (then it is no page of the bundle).
 */
export function bestandteilSeitenAdresse(bestandteil: string, seite: string): string | null {
  const ort = bestandteilSeitenOrt(bestandteil, seite);
  return ort
    ? `${bestandteilEintragPfad(ort.eintrag)}?tab=${encodeURIComponent(ort.reiter)}`
    : null;
}
