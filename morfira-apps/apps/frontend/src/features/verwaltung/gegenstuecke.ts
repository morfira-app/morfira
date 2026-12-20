import { BESTANDTEILE, bestandteilEintragPfad, bestandteilSeitenOrt } from '@morfira/zod-schemas';

import { eintragsZiel, verwaltungsEintrag } from './register.js';

/**
 * **Counterparts between “Ganze Instanz” (whole instance) and “KI & Wissen” (AI & Knowledge)**
 * (ADR 0459).
 *
 * Since the Core administration lives in the Administration (ADR 0452), two worlds stand side by
 * side there, which partly use the same word for different things and partly maintain related things
 * in two places: MCP access lets foreign agents in, MCP servers lead the AI out; skills extend the
 * apps, agent skills are instructions. Until ADR 0459 there was **no** cross-reference between
 * the two.
 *
 * **A pair applies only between two entries** (ADR 0462). Since mixed entries merge both worlds,
 * some pairs stand in **one** entry: the LLM connections and the Core models under
 * “KI & Wissen › KI-Modelle”, the AI usage and the Core budgets under “Betrieb › KI-Kosten”. There
 * the tab bar says what stands side by side; a sentence with a jump to the neighboring tab would be
 * a self-reference — these pairs (`llm`, `coreVerbindung`, `kiVerbrauch`) were dropped.
 * Guard: `gegenstuecke.test.tsx` (no pair with both sides in the same entry).
 *
 * Step 1 changes no data model: each side of a pair says in one sentence what it is, and jumps to
 * its counterpart. **This list is the one place** — the pages of the AI administration read it in
 * the frame (`BestandteilEintragSeite`), the pages of the instance render `GegenstueckVerweis` with
 * the key. Guard: `gegenstuecke.test.ts` (every pair, both directions, only valid targets, names as
 * at the target).
 */

/** A tab of the Administration outside “KI & Wissen”. */
export interface VerwaltungsReiter {
  /** Key of the entry in the registry (`register.ts`). */
  eintrag: string;
  /** Key of the tab (`?tab=`) in the bundle of the entry. */
  tab: string;
  /** i18n key of the tab name — the same one the bundle gives to the tab bar. */
  titelKey: string;
}

export interface Gegenstueck {
  /** Stable; also the i18n part `verwaltung.gegenstueck.<key>.*`. */
  key: string;
  /** The page in the administration of the instance (for the MCP access: of the app). */
  instanz: VerwaltungsReiter;
  /** The page of the AI administration — its slug in the bundle (location: `BESTANDTEIL_SEITEN_ORTE`). */
  ki: string;
  /**
   * `beide` (both): each page names the other. `zuKi` (to AI): only the instance page leads
   * there — because the counterpart there shows the same object (privacy of the models) or only
   * part of the page is meant (a single connection).
   */
  richtung: 'beide' | 'zuKi';
}

const BETRIEB_KI_VERBRAUCH: VerwaltungsReiter = {
  eintrag: 'operations',
  tab: 'ai-usage',
  titelKey: 'aiUsage.title',
};
const BETRIEB_SELBSTUEBERWACHUNG: VerwaltungsReiter = {
  eintrag: 'operations',
  tab: 'ops',
  titelKey: 'ops.title',
};
export const GEGENSTUECKE = [
  // The same object, mirrored: the classification of the Core models is shown under “KI-Verbrauch” (AI usage).
  { key: 'datenschutz', instanz: BETRIEB_KI_VERBRAUCH, ki: 'models', richtung: 'zuKi' },
  // In (foreign agents to the data of the apps) ↔ out (tool servers that the Core uses).
  {
    key: 'mcp',
    instanz: { eintrag: 'integrations', tab: 'mcp-clients', titelKey: 'mcpClients.title' },
    ki: 'mcp-servers',
    richtung: 'beide',
  },
  // Named the same, different: skills extend the apps, agent skills are instructions.
  {
    key: 'skills',
    instanz: { eintrag: 'building-blocks', tab: 'skills', titelKey: 'skills.title' },
    ki: 'skills',
    richtung: 'beide',
  },
  // The health of the instance ↔ the health of the Core.
  { key: 'zustand', instanz: BETRIEB_SELBSTUEBERWACHUNG, ki: 'betrieb', richtung: 'beide' },
  // The alarm mail of the instance ↔ the channels of the Core: dropped since ADR 0465 — both stand in the
  // same entry “Benachrichtigungen” (a counterpart applies only between two entries, ADR 0462).
] as const satisfies readonly Gegenstueck[];

export type GegenstueckKey = (typeof GEGENSTUECKE)[number]['key'];

/**
 * The secrets that the reconciliation writes into the AI administration (`BESTANDTEILE[].geheimnisse`,
 * ADR 0451), and where you see them in the Core: the admin key under “API-Schlüssel” (API keys), the
 * gateway key there and under “Anbindung an Core” (connection to Core; that checks exactly it).
 * Complete for every secret of a built-in part — guard in `gegenstuecke.test.ts`.
 */
export const GEHEIMNIS_GEGENSTUECKE: Readonly<Record<string, readonly string[]>> = {
  CORE_ADMIN_KEY: ['api-keys'],
  CORE_API_KEY: ['api-keys', 'anbindung'],
};

/** All secrets that a built-in part gets from the environment — the cross-check for the list above. */
export const BESTANDTEIL_GEHEIMNISSE: readonly string[] = [
  ...new Set(BESTANDTEILE.flatMap((b) => [...b.geheimnisse])),
];

export function gegenstueck(key: GegenstueckKey): Gegenstueck {
  return GEGENSTUECKE.find((g) => g.key === key)!;
}

/** The pairs that a page of the AI administration names (only `beide`). */
export function gegenstueckeDerKiSeite(seite: string): readonly Gegenstueck[] {
  return GEGENSTUECKE.filter((g) => g.richtung === 'beide' && g.ki === seite);
}

/** A jump target: address without search part, plus the tab. */
export interface GegenstueckZiel {
  to: string;
  tab: string;
}

/**
 * Where a page of the instance jumps to: the page of the AI administration at its location from the
 * outline (ADR 0461) — entry and tab, even if it stands in a mixed entry.
 */
export function kiZiel(seite: string): GegenstueckZiel | null {
  const ort = bestandteilSeitenOrt('core-verwaltung', seite);
  return ort ? { to: bestandteilEintragPfad(ort.eintrag), tab: ort.reiter } : null;
}

/**
 * Where a page of the AI administration jumps to: the tab of the instance — via the registry. An
 * entry of the “Diese App” level (MCP access) needs an app; without one `null` (then the sentence
 * appears without a jump).
 */
export function instanzZiel(
  reiter: VerwaltungsReiter,
  appSlug: string | null
): GegenstueckZiel | null {
  const eintrag = verwaltungsEintrag(reiter.eintrag);
  const to = eintrag ? eintragsZiel(eintrag, appSlug) : null;
  return to ? { to, tab: reiter.tab } : null;
}
