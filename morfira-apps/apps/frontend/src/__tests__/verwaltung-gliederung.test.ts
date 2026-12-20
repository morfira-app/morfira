// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import {
  BESTANDTEIL_EINTRAEGE,
  BESTANDTEIL_REITER_IN_EINTRAEGEN,
  BESTANDTEIL_SEITEN_ORTE,
  ENTFALLENE_EINTRAEGE,
  bestandteilOrteDesEintrags,
  entfallenerEintragZiel,
  bestandteilSeitenAdresse,
  bestandteilSeitenOrt,
} from '@morfira/zod-schemas';

/**
 * **The one outline: page of a built-in part → (entry, tab)** (ADR 0461)
 * and the **tab aliases** that lead old addresses there.
 *
 * The promises:
 * - **Every page has exactly one place**, every place an entry that exists in the registry (level
 *   “Instanz”, address `/admin-global/<eintrag>`), and a tab that this entry shows — also
 *   in a mixed entry (there: the list next to the bundle, `betrieb-gliederung.ts`).
 * - **Every address that existed in ADR 0461 leads to a tab that exists** — directly or via
 *   exactly one alias (no target is itself an alias, so no chain and no loop). The list
 *   `ADRESSEN_0461` is the state of this decision, copied down verbatim: If a page moves in a
 *   later phase, its old address must still arrive here.
 *
 * The mixed test with a moved page (redirect, tab per tab, notice per tab)
 * is in `gemischter-eintrag.test.tsx`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { VERWALTUNG_REGISTER, verwaltungsEintrag } =
  await import('../features/verwaltung/register.js');
const { REITER_ALIASSE, reiterAlias } = await import('../features/verwaltung/reiter-aliasse.js');
const { BETRIEB_GRUPPEN, istBetriebsReiter } =
  await import('../features/admin/betrieb-gliederung.js');
const { KI_MODELLE_REITER, istKiModelleReiter } =
  await import('../features/admin/ki-modelle-gliederung.js');
const { BENACHRICHTIGUNGS_REITER, istBenachrichtigungsReiter } =
  await import('../features/admin/benachrichtigungen-gliederung.js');

/**
 * The entries that have a component of their own and may show pages of a built-in part next to their own
 * tabs — with the tabs they build. A place in another entry would have
 * nobody to render it.
 */
const GEMISCHT_MOEGLICH: Record<string, readonly string[]> = {
  operations: BETRIEB_GRUPPEN.flatMap((g) => [...g.reiter]),
  // “KI-Modelle” (ADR 0462): list next to the bundle as with “Betrieb” (operations).
  'ai-models': KI_MODELLE_REITER,
  // “Benachrichtigungen” (ADR 0465): list next to the bundle as with “Betrieb” (operations).
  notifications: BENACHRICHTIGUNGS_REITER,
};

/**
 * Entries of the apps without pages of a built-in part whose tabs an alias names as source or target —
 * here “Verbindungen” (connections) of the instance (`AdminConnectionsPage global`; checked rendered in
 * `ki-modelle.test.tsx`). Since ADR 0462 without `llm`.
 */
const APPS_REITER: Record<string, readonly string[]> = {
  connections: ['data-sources', 'secrets'],
};

/** The tabs an entry shows today (static; the open setup counted in). */
function reiterDes(eintrag: string): readonly string[] {
  if (eintrag in GEMISCHT_MOEGLICH) return GEMISCHT_MOEGLICH[eintrag]!;
  if (eintrag in APPS_REITER) return APPS_REITER[eintrag]!;
  return bestandteilOrteDesEintrags(eintrag).map((o) => o.reiter);
}

/** State of ADR 0461: every tab address of the AI entries and of “Betrieb” (operations). */
const ADRESSEN_0461: Record<string, readonly string[]> = {
  'ai-operations': ['dashboard', 'monitoring', 'traces', 'autonomie', 'audit', 'betrieb'],
  'ai-models': ['models', 'budgets', 'playground'],
  'ai-agents': ['agents', 'setups', 'skills', 'prompts', 'council-runs', 'eval', 'eval-runs'],
  'ai-extensions': ['plugins', 'tools', 'mcp-servers'],
  'ai-knowledge': ['collections', 'sources', 'dokumente', 'rules', 'notes', 'tools-rag'],
  'ai-notifications': ['channels', 'event-rules', 'contacts'],
  'ai-settings': ['settings', 'api-keys', 'anbindung', 'sitzungen'],
  operations: [
    'check',
    'setup',
    'monitoring',
    'ai-usage',
    'ops',
    'backups',
    'retention',
    'diagnose',
    'db-health',
  ],
};

/**
 * State of ADR 0462 — plus what newly arose or moved there: the tabs of “KI-Modelle”, the tab
 * “Budgets im Core” under “Betrieb” and the tabs of “Verbindungen” of the instance as they were before the move
 * (`llm` moved to “KI-Modelle”). Copied down verbatim like `ADRESSEN_0461`.
 */
const ADRESSEN_0462: Record<string, readonly string[]> = {
  'ai-models': ['connections', 'models', 'setups', 'prices', 'playground'],
  'ai-agents': ['agents', 'skills', 'prompts', 'council-runs', 'eval', 'eval-runs'],
  operations: ['ai-usage', 'core-budgets'],
  connections: ['data-sources', 'llm', 'secrets'],
};

/**
 * State of ADR 0465 — the pure entry `ai-notifications` was dropped (its route redirects via
 * `ENTFALLENE_EINTRAEGE`), “Kontakte” (contacts) was dropped entirely; plus the tabs of “Benachrichtigungen”
 * and the former place of the alarm settings. Copied down verbatim like `ADRESSEN_0461`.
 */
const ADRESSEN_0465: Record<string, readonly string[]> = {
  'ai-notifications': ['channels', 'event-rules', 'contacts'],
  notifications: ['empfaenger', 'wer-bekommt-was', 'channels', 'event-rules', 'contacts'],
  operations: ['ops'],
};

/**
 * Where an address leads: a tab that exists, or exactly one alias — for a dropped entry
 * its redirect. `null` = gone.
 */
function adresseFuehrt(eintrag: string, tab: string): { eintrag: string; tab: string } | null {
  if (eintrag in ENTFALLENE_EINTRAEGE) {
    const ziel = new globalThis.URL(entfallenerEintragZiel(eintrag, tab)!, 'http://x');
    return {
      eintrag: ziel.pathname.replace('/admin-global/', ''),
      tab: ziel.searchParams.get('tab') ?? '',
    };
  }
  if (reiterDes(eintrag).includes(tab)) return { eintrag, tab };
  return reiterAlias(eintrag, tab);
}

describe('Die Gliederung Seite → (Eintrag, Reiter) (ADR 0461)', () => {
  it('jede Seite hat genau einen Ort, und kein Reiter steht in einem Eintrag zweimal', () => {
    const seiten = BESTANDTEIL_SEITEN_ORTE.map((o) => `${o.bestandteil}:${o.seite}`);
    expect(seiten.filter((s, i) => seiten.indexOf(s) !== i)).toEqual([]);
    const adressen = BESTANDTEIL_SEITEN_ORTE.map((o) => `${o.eintrag}?tab=${o.reiter}`);
    expect(adressen.filter((a, i) => adressen.indexOf(a) !== i)).toEqual([]);
  });

  it('jeder Ort nennt einen Eintrag der Instanz unter /admin-global/<eintrag>', () => {
    for (const o of BESTANDTEIL_SEITEN_ORTE) {
      const e = verwaltungsEintrag(o.eintrag);
      expect(e, `${o.seite} → ${o.eintrag}`).toBeDefined();
      expect(e?.ebene, o.eintrag).toBe('instanz');
      expect(e?.pfad, o.eintrag).toBe(`admin-global/${o.eintrag}`);
      expect(e?.editor, o.eintrag).toBeUndefined();
    }
  });

  it('die reinen Einträge zeigen genau ihre Orte, in der Reihenfolge der Gliederung', () => {
    for (const e of VERWALTUNG_REGISTER.filter((x) => x.bestandteilSeiten)) {
      expect(
        bestandteilOrteDesEintrags(e.key).map((o) => o.seite),
        e.key
      ).toEqual([...e.bestandteilSeiten!.seiten]);
    }
    // A pure entry has not “lost” a place in another entry: What is in
    // `BESTANDTEIL_EINTRAEGE` is not additionally in a mixed entry.
    const rein = new Set(
      BESTANDTEIL_EINTRAEGE.flatMap((e) => e.seiten.map((s) => `${e.bestandteil}:${s}`))
    );
    expect(
      BESTANDTEIL_REITER_IN_EINTRAEGEN.filter((o) => rein.has(`${o.bestandteil}:${o.seite}`))
    ).toEqual([]);
  });

  it('jeder Ort in einem gemischten Eintrag wird dort gerendert — als Reiter der Liste, nicht als Komponente der Apps', () => {
    for (const o of BESTANDTEIL_REITER_IN_EINTRAEGEN) {
      const reiter = GEMISCHT_MOEGLICH[o.eintrag];
      expect(
        reiter,
        `${o.seite}: Eintrag ${o.eintrag} rendert keine Seiten eines Bestandteils`
      ).toBeDefined();
      expect(reiter, `${o.seite} → ${o.eintrag}?tab=${o.reiter}`).toContain(o.reiter);
      if (o.eintrag === 'operations') expect(istBetriebsReiter(o.reiter), o.reiter).toBe(false);
      if (o.eintrag === 'ai-models') expect(istKiModelleReiter(o.reiter), o.reiter).toBe(false);
      if (o.eintrag === 'notifications') {
        expect(istBenachrichtigungsReiter(o.reiter), o.reiter).toBe(false);
      }
    }
  });

  it('die Adresse einer Seite folgt ihrem Ort', () => {
    for (const o of BESTANDTEIL_SEITEN_ORTE) {
      expect(bestandteilSeitenAdresse(o.bestandteil, o.seite)).toBe(
        `/admin-global/${o.eintrag}?tab=${encodeURIComponent(o.reiter)}`
      );
      expect(bestandteilSeitenOrt(o.bestandteil, o.seite)).toEqual(o);
    }
    expect(bestandteilSeitenAdresse('core-verwaltung', 'gibtsnicht')).toBeNull();
  });
});

describe('Reiter-Aliasse (ADR 0461)', () => {
  it.each([
    ['0461', ADRESSEN_0461],
    ['0462', ADRESSEN_0462],
    ['0465', ADRESSEN_0465],
  ] as const)(
    'jede Adresse aus ADR %s führt zu einem Reiter, den es gibt — direkt oder über genau einen Alias',
    (_adr, adressen) => {
      for (const [eintrag, tabs] of Object.entries(adressen)) {
        // A dropped entry (ADR 0465) has no place in the registry, but a redirect.
        if (!(eintrag in ENTFALLENE_EINTRAEGE)) {
          expect(verwaltungsEintrag(eintrag), eintrag).toBeDefined();
        }
        for (const tab of tabs) {
          const ziel = adresseFuehrt(eintrag, tab);
          expect(ziel, `${eintrag}?tab=${tab} ist verschwunden, ohne Alias`).not.toBeNull();
          expect(verwaltungsEintrag(ziel!.eintrag), ziel!.eintrag).toBeDefined();
          expect(
            reiterDes(ziel!.eintrag),
            `${eintrag}?tab=${tab} → ${ziel!.eintrag}?tab=${ziel!.tab}`
          ).toContain(ziel!.tab);
        }
      }
    }
  );

  it('feste Aliasse: jedes Ziel gibt es, keines ist selbst ein Alias, keiner zeigt auf sich', () => {
    const quellen = new Set(REITER_ALIASSE.map((a) => `${a.von.eintrag}?tab=${a.von.tab}`));
    for (const a of REITER_ALIASSE) {
      const ziel = `${a.nach.eintrag}?tab=${a.nach.tab}`;
      expect(verwaltungsEintrag(a.nach.eintrag), ziel).toBeDefined();
      expect(reiterDes(a.nach.eintrag), ziel).toContain(a.nach.tab);
      expect(quellen.has(ziel), ziel).toBe(false);
      expect(ziel).not.toBe(`${a.von.eintrag}?tab=${a.von.tab}`);
    }
  });

  it('die erledigte Inbetriebnahme führt zum Betriebs-Check', () => {
    expect(reiterAlias('operations', 'setup')).toEqual({ eintrag: 'operations', tab: 'check' });
  });

  it('ein unbekannter Reiter hat keinen Alias — dann gilt der erste (bewusst)', () => {
    expect(reiterAlias('operations', 'gibtsnicht')).toBeNull();
    expect(reiterAlias('ai-models', 'gibtsnicht')).toBeNull();
    // Short names of a built-in part apply only in entries that show pages of this part.
    expect(reiterAlias('settings', 'models')).toBeNull();
  });

  it('eine Seite des Bestandteils, die im falschen Eintrag gesucht wird, führt an ihren Ort', () => {
    expect(reiterAlias('ai-models', 'agents')).toEqual({ eintrag: 'ai-agents', tab: 'agents' });
  });

  it('die Umzüge von ADR 0462: jede alte Adresse genau an den neuen Ort', () => {
    // From the outline — one row in `BESTANDTEIL_REITER_IN_EINTRAEGEN`, the old address follows.
    expect(reiterAlias('ai-agents', 'setups')).toEqual({ eintrag: 'ai-models', tab: 'setups' });
    expect(reiterAlias('ai-models', 'budgets')).toEqual({
      eintrag: 'operations',
      tab: 'core-budgets',
    });
    // Fixed: The cross-app LLM connections are not a page of a built-in part.
    expect(reiterAlias('connections', 'llm')).toEqual({ eintrag: 'ai-models', tab: 'connections' });
    // The level “Diese App” (this app) keeps its tab `llm` — no alias applies there.
    expect(reiterAlias('integrations', 'llm')).toBeNull();
    // What stayed where it was needs none.
    expect(reiterAlias('ai-models', 'models')).toBeNull();
    expect(reiterAlias('ai-models', 'playground')).toBeNull();
  });
});
