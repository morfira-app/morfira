import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bestandteilOrteDesEintrags,
  bestandteilSeitenAdresse,
  bestandteilSeitenOrt,
} from '@morfira/zod-schemas';

/**
 * The state of Morfira Core in the operations check — one item per Core check (ADR 0464, Core
 * ADR-072). The statements an operator relies on:
 *
 * - Every check that Core knows (`ops.py`) has an item here with a sentence and a jump that
 *   points to a tab that exists.
 * - Without Core, without an answer or with a Core without information there is **one** item (“Morfira Core
 *   antwortet” (Morfira Core responds)), not seven times “not checkable”.
 * - The traffic light turns red only if a must check fails; a model in Core without a key turns
 *   it yellow. A network probe without a result and a skipped check do not color it — and are
 *   never “OK”.
 * - A run asks Core **once**, not per item.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const fetchCoreSetupStatus = vi.fn();
vi.mock('../services/ai/core-status.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/core-status.js')>()),
  fetchCoreSetupStatus,
}));

const {
  CORE_PRUEFUNGEN,
  bewerteCoreEinzel,
  coreZiel,
  fuehreBetriebsCheckAus,
  listBetriebsChecks,
  verwirfCoreStatusFuerCheck,
} = await import('../services/betriebs-check/index.js');
const { parseCoreStatus } = await import('../services/ai/core-status.js');
const { embedderStep } = await import('../services/setup-status.js');
type CoreStatusResult = import('../services/ai/core-status.js').CoreStatusResult;

const suite = resolve(import.meta.dirname, '..', '..', '..', '..', '..');
const coreChecks = () => listBetriebsChecks().filter((c) => c.thema === 'core');

type Pruefung = {
  name: string;
  status: string;
  detail: string;
  checkedAt?: string;
  pending?: boolean;
};
const ALLE_OK: Pruefung[] = CORE_PRUEFUNGEN.map((p) => ({
  name: p.name,
  status: 'ok',
  detail: `${p.name} in Ordnung`,
}));

function coreMit(checks: Pruefung[], status = 'ok'): CoreStatusResult {
  return {
    kind: 'ok',
    connection: 'Umgebung (.env)',
    status: {
      identity: { subject: 'morfira-apps', scopes: ['api', 'act_as'], actAs: true },
      collections: [],
      privacy: null,
      operations: { status, checks },
    },
  };
}

function mitGeaendert(name: string, aenderung: Partial<Pruefung>): Pruefung[] {
  return ALLE_OK.map((c) => (c.name === name ? { ...c, ...aenderung } : c));
}

async function lauf(core: CoreStatusResult) {
  verwirfCoreStatusFuerCheck();
  fetchCoreSetupStatus.mockResolvedValue(core);
  return fuehreBetriebsCheckAus(coreChecks());
}

beforeEach(() => {
  vi.clearAllMocks();
  verwirfCoreStatusFuerCheck();
});

// ── Every Core check has an item ──────────────────────────────────────────────────────────────

describe('jede Prüfung des Core hat einen Punkt', () => {
  it('kennt genau die Prüfungen, die Cores ops.py meldet', () => {
    // Read from the source text, not copied: a new check in Core without an item here stands
    // out (at runtime `coreErreichbar` catches it as “weitere” (further) so that nothing disappears).
    const quelle = readFileSync(
      join(suite, 'morfira-core', 'backend', 'app', 'maintenance', 'ops.py'),
      'utf8'
    );
    const namen = new Set([...quelle.matchAll(/_check\(\s*"([a-z_]+)"/g)].map((m) => m[1]));
    expect(namen.size).toBeGreaterThanOrEqual(7);
    expect(new Set(CORE_PRUEFUNGEN.map((p) => p.name))).toEqual(namen);
  });

  it('registriert je Prüfung einen Punkt im Thema „core“, dazu „Morfira Core antwortet“', () => {
    expect(coreChecks().map((c) => c.key)).toEqual([
      'coreErreichbar',
      ...CORE_PRUEFUNGEN.map((p) => p.key),
    ]);
    expect(listBetriebsChecks().some((c) => c.key === 'coreBetrieb')).toBe(false);
  });

  it('hat für jeden Punkt Titel und Sätze in jeder Sprache', () => {
    const locales = resolve(import.meta.dirname, '..', '..', '..', 'frontend', 'src', 'locales');
    for (const l of ['de', 'en']) {
      const texte = JSON.parse(readFileSync(join(locales, `${l}.json`), 'utf8')) as {
        betriebsCheck: {
          thema: Record<string, string>;
          check: Record<string, Record<string, string>>;
        };
      };
      expect(texte.betriebsCheck.thema['core'], `${l}: thema.core`).toBeTruthy();
      for (const c of coreChecks()) {
        for (const feld of ['title', 'ok', 'warn', 'todo', 'unbekannt']) {
          expect(texte.betriebsCheck.check[c.key]?.[feld], `${l}: ${c.key}.${feld}`).toBeTruthy();
        }
      }
    }
  });
});

// ── Jump to fixing ────────────────────────────────────────────────────────────────────────────

describe('„Beheben“ springt auf einen Reiter, den es gibt', () => {
  const erwartet: Record<string, string> = {
    disk: '/admin-global/ai-operations?tab=betrieb',
    attachments: '/admin-global/ai-operations?tab=betrieb',
    schedulers: '/admin-global/ai-operations?tab=betrieb',
    migrations: '/admin-global/ai-operations?tab=betrieb',
    keys: '/admin-global/ai-settings?tab=api-keys',
    embedder: '/admin-global/ai-knowledge?tab=collections',
    llm: '/admin-global/ai-models?tab=models',
    // Since ADR 0465 under “Ganze Instanz › Benachrichtigungen” (whole instance › notifications) (channels in Core).
    smtp: '/admin-global/notifications?tab=channels',
  };

  it.each(CORE_PRUEFUNGEN.map((p) => [p.name, p] as const))('%s', (name, pruefung) => {
    const ziel = coreZiel(pruefung.seite);
    expect(ziel.href && ziel.tab, `${name}: Ziel`).toBeTruthy();
    // From the one outline — and the entry really shows this tab (no dead tab).
    const ort = bestandteilSeitenOrt('core-verwaltung', pruefung.seite)!;
    expect(bestandteilOrteDesEintrags(ort.eintrag).map((o) => o.reiter)).toContain(ziel.tab);
    expect(`${ziel.href}?tab=${ziel.tab}`).toBe(
      bestandteilSeitenAdresse('core-verwaltung', pruefung.seite)
    );
    expect(`${ziel.href}?tab=${ziel.tab}`).toBe(erwartet[name]);
    // The page exists in the Core administration's bundle.
    const buendel = JSON.parse(
      readFileSync(
        join(suite, 'morfira-apps', 'bundles', 'core-console', 'core-console.json'),
        'utf8'
      )
    ) as { pages: { slug: string }[] };
    expect(buendel.pages.map((p) => p.slug)).toContain(pruefung.seite);
  });

  it('jeder offene Punkt trägt seinen Sprung', async () => {
    const stand = await lauf(
      coreMit(
        ALLE_OK.map((c) => ({ ...c, status: 'fail', detail: 'kaputt' })),
        'fail'
      )
    );
    for (const e of stand.ergebnisse.filter((x) => x.key !== 'coreErreichbar')) {
      const p = CORE_PRUEFUNGEN.find((x) => x.key === e.key)!;
      expect(e.status, e.key).toBe('todo');
      expect(`${e.href}?tab=${e.tab}`).toBe(erwartet[p.name]);
    }
  });
});

// ── Without Core, without an answer ───────────────────────────────────────────────────────────

describe('ohne Core keine Einzelpunkte', () => {
  it('ohne Core: ein Punkt „nutzt Morfira Core nicht“, sonst nichts — Ampel grün', async () => {
    const stand = await lauf({ kind: 'no-core' });
    expect(stand.ergebnisse).toEqual([
      expect.objectContaining({ key: 'coreErreichbar', status: 'ok', grund: 'keinCore' }),
    ]);
    expect(stand.ampel).toBe('gruen');
  });

  it('nicht erreichbar: ein wichtiger offener Punkt mit Sprung zum Zustand — Ampel rot', async () => {
    const stand = await lauf({
      kind: 'unreachable',
      connection: 'Umgebung (.env)',
      reason: 'timeout',
    });
    expect(stand.ergebnisse).toHaveLength(1);
    expect(stand.ergebnisse[0]).toMatchObject({
      key: 'coreErreichbar',
      status: 'todo',
      schwere: 'muss',
      grund: 'nichtErreichbar',
      href: '/admin-global/ai-operations',
      tab: 'betrieb',
    });
    expect(stand.ampel).toBe('rot');
  });

  it('alter Core ohne Auskunft und gescheiterte Auskunft: ein Punkt „nicht prüfbar“, nie ok', async () => {
    for (const [ops, grund] of [
      ['fehlt', 'zuAlt'],
      [null, 'ohneAuskunft'],
    ] as const) {
      const core = coreMit([]);
      if (core.kind === 'ok') core.status.operations = ops;
      const stand = await lauf(core);
      expect(stand.ergebnisse).toEqual([
        expect.objectContaining({ key: 'coreErreichbar', status: 'unbekannt', grund }),
      ]);
    }
  });

  it('ein Core vor ADR-072 ohne Netzproben: die Punkte Embedder und Modelle entfallen', async () => {
    const stand = await lauf(coreMit(ALLE_OK.filter((c) => !['embedder', 'llm'].includes(c.name))));
    const keys = stand.ergebnisse.map((e) => e.key);
    expect(keys).not.toContain('coreEmbedder');
    expect(keys).not.toContain('coreModelle');
    expect(keys).toContain('corePlatte');
  });
});

// ── Ampel ─────────────────────────────────────────────────────────────────────────────────────

describe('Ampel: rot nur bei Ausfall einer Muss-Prüfung', () => {
  it('alles in Ordnung: neun Punkte (acht Prüfungen und die Erreichbarkeit), grün', async () => {
    const stand = await lauf(coreMit(ALLE_OK));
    expect(stand.ergebnisse).toHaveLength(9);
    expect(stand.ampel).toBe('gruen');
  });

  it('volle Platte: rot', async () => {
    const stand = await lauf(coreMit(mitGeaendert('disk', { status: 'fail' }), 'fail'));
    expect(stand.ergebnisse.find((e) => e.key === 'corePlatte')).toMatchObject({
      status: 'todo',
      schwere: 'muss',
    });
    expect(stand.ampel).toBe('rot');
  });

  it('Modell im Core ohne Schlüssel oder Embedder antwortet nicht: gelb, nicht rot', async () => {
    for (const name of ['llm', 'embedder']) {
      const stand = await lauf(coreMit(mitGeaendert(name, { status: 'fail' }), 'fail'));
      expect(stand.ampel, name).toBe('gelb');
      expect(stand.offenMuss).toBe(0);
    }
  });

  it('Probe ohne Ergebnis und übersprungene Prüfung: Hinweis, färbt nicht, nie ok', async () => {
    const stand = await lauf(
      coreMit(
        ALLE_OK.map((c) =>
          c.name === 'llm'
            ? { ...c, status: 'skipped', pending: true, detail: 'Probe läuft' }
            : c.name === 'embedder'
              ? { ...c, status: 'skipped', detail: 'Keine Wissensbasis angelegt' }
              : c
        )
      )
    );
    expect(stand.ergebnisse.find((e) => e.key === 'coreModelle')).toMatchObject({
      status: 'unbekannt',
      grund: 'ausstehend',
      schwere: 'info',
    });
    expect(stand.ergebnisse.find((e) => e.key === 'coreEmbedder')).toMatchObject({
      status: 'unbekannt',
      grund: 'uebersprungen',
      schwere: 'info',
    });
    expect(stand.ampel).toBe('gruen');
  });

  it('eine Prüfung, die dieses Morfira nicht kennt, verschwindet nicht', async () => {
    const stand = await lauf(
      coreMit([...ALLE_OK, { name: 'queue', status: 'fail', detail: 'Warteschlange voll' }], 'fail')
    );
    expect(stand.ergebnisse.find((e) => e.key === 'coreErreichbar')).toMatchObject({
      status: 'todo',
      grund: 'weitere',
      detail: 'queue: Warteschlange voll',
    });
    expect(stand.ampel).toBe('rot');
  });
});

// ── One query, time of the probe ──────────────────────────────────────────────────────────────

describe('eine Abfrage für alle Punkte', () => {
  it('ein Durchlauf fragt den Core einmal', async () => {
    await lauf(coreMit(ALLE_OK));
    expect(fetchCoreSetupStatus).toHaveBeenCalledTimes(1);
  });

  it('eine scheiternde Abfrage wird „nicht erreichbar“, nie eine Ausnahme', async () => {
    verwirfCoreStatusFuerCheck();
    fetchCoreSetupStatus.mockRejectedValue(new Error('DB weg'));
    const stand = await fuehreBetriebsCheckAus(coreChecks());
    expect(stand.ergebnisse).toEqual([
      expect.objectContaining({
        key: 'coreErreichbar',
        status: 'todo',
        detail: 'Morfira Core · DB weg',
      }),
    ]);
  });

  it('nennt, wann die Netzprobe lief', () => {
    const p = CORE_PRUEFUNGEN.find((x) => x.name === 'embedder')!;
    const befund = bewerteCoreEinzel(
      coreMit(mitGeaendert('embedder', { checkedAt: '2026-11-15T12:00:00+00:00' })),
      p
    );
    expect(befund.detail).toBe('embedder in Ordnung · checked 2026-11-15T12:00:00+00:00');
  });

  it('liest Zeitpunkt und „läuft noch“ aus Cores Antwort', () => {
    const status = parseCoreStatus({
      identity: { act_as: true, scopes: [] },
      knowledge: { collections: [] },
      operations: {
        status: 'ok',
        checks: [
          { name: 'disk', status: 'ok', detail: 'x', data: 1 },
          { name: 'llm', status: 'ok', detail: 'y', checked_at: '2026-11-15T12:00:00+00:00' },
          { name: 'embedder', status: 'skipped', detail: 'z', pending: true },
        ],
      },
    });
    expect(status?.operations).toEqual({
      status: 'ok',
      checks: [
        { name: 'disk', status: 'ok', detail: 'x' },
        { name: 'llm', status: 'ok', detail: 'y', checkedAt: '2026-11-15T12:00:00+00:00' },
        { name: 'embedder', status: 'skipped', detail: 'z', pending: true },
      ],
    });
  });
});

// ── Commissioning additionally reads “responds”, without probing itself ───────────────────────────────

describe('Inbetriebnahme: Embedder antwortet (aus Cores Probe)', () => {
  const sammlung = {
    name: 'wissen',
    embedderPlugin: 'litellm_embeddings',
    embeddingDim: 384,
    semantic: true,
    chunks: 10,
    migrationRunning: false,
  };
  function mitSammlung(embedder: Pruefung | null): CoreStatusResult {
    const core = coreMit(embedder ? [embedder] : []);
    if (core.kind === 'ok') core.status.collections = [sammlung];
    return core;
  }

  it('antwortet: ok mit Grund „antwortet“', () => {
    expect(
      embedderStep(mitSammlung({ name: 'embedder', status: 'ok', detail: 'ok' }))
    ).toMatchObject({ status: 'ok', grund: 'antwortet' });
  });

  it('antwortet nicht: Warnung mit Cores Satz und Sprung zur Wissensbasis', () => {
    expect(
      embedderStep(mitSammlung({ name: 'embedder', status: 'fail', detail: 'ConnectError' }))
    ).toMatchObject({
      status: 'warn',
      grund: 'antwortetNicht',
      detail: 'litellm_embeddings: ConnectError',
      href: '/admin-global/ai-knowledge?tab=collections',
    });
  });

  it('noch keine Probe: wie bisher, ohne Behauptung', () => {
    const step = embedderStep(
      mitSammlung({ name: 'embedder', status: 'skipped', detail: 'läuft', pending: true })
    );
    expect(step).toMatchObject({ status: 'ok' });
    expect(step?.grund).toBeUndefined();
  });

  it('hat die Sätze in jeder Sprache', () => {
    const locales = resolve(import.meta.dirname, '..', '..', '..', 'frontend', 'src', 'locales');
    for (const l of ['de', 'en']) {
      const texte = JSON.parse(readFileSync(join(locales, `${l}.json`), 'utf8')) as {
        setup: { step: Record<string, Record<string, string>> };
      };
      for (const g of ['antwortet', 'antwortetNicht']) {
        expect(texte.setup.step['embedder']?.[g], `${l}: ${g}`).toBeTruthy();
      }
    }
  });
});
