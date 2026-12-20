import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * **The evidence below an answer** (ADR 0600 — shared by both assistants): one entry
 * per reading,
 * read again only when opened; opened, the table of the page with what was asked, a link there,
 * and the note when the data has changed since the answer. The texts are the real German ones.
 */

const LOCALES = resolve(import.meta.dirname, '../../../locales');
const de = JSON.parse(readFileSync(resolve(LOCALES, 'de.json'), 'utf8')) as Record<string, unknown>;
const en = JSON.parse(readFileSync(resolve(LOCALES, 'en.json'), 'utf8')) as Record<string, unknown>;

/** A `t` that reads de.json — with `_one`/`_other` and `{{…}}` — instead of echoing the key. */
function lies(baum: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((k, teil) => (k as Record<string, unknown>)?.[teil], baum);
}
function t(key: string, o: Record<string, unknown> = {}): string {
  const count = typeof o['count'] === 'number' ? o['count'] : undefined;
  const text =
    (count !== undefined ? lies(de, `${key}_${count === 1 ? 'one' : 'other'}`) : undefined) ??
    lies(de, key) ??
    o['defaultValue'] ??
    key;
  return String(text).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(o[name] ?? ''));
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t, i18n: { language: 'de', changeLanguage: vi.fn() } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('@tanstack/react-router', () => ({
  Link: (p: {
    to: string;
    params: Record<string, string>;
    children: unknown;
    className?: string;
  }) =>
    createElement(
      'a',
      { href: `/${p.params['appSlug']}/${p.params['pageSlug']}`, className: p.className },
      p.children as never
    ),
}));

const abrufe: number[] = [];
let antwort: Record<string, unknown> = {};
const lade = async (n: number) => {
  abrufe.push(n);
  return antwort as never;
};

const { default: Belege } = await import('../Belege.js');
const { bedingungenKurz, weichtRang, zielTitel } = await import('../belege-text.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const offeneRechnungen = {
  tool: 'apps_query_view' as const,
  args: {
    app: 'dach',
    view: 'rechnungen.liste',
    filters: [{ field: 'status', op: 'ne', value: 'Bezahlt' }],
    sort: { field: 'faellig_am' },
  },
  total: 7,
  fingerprint: 'a'.repeat(16),
  day: '2026-12-11',
};

const lesung = {
  ok: true,
  tool: 'apps_query_view',
  app: 'dach',
  target: 'rechnungen.liste',
  title: 'Rechnungen',
  link: { appSlug: 'dach', pageSlug: 'rechnungen' },
  columns: [
    { field: 'rechnung_nr', title: 'Nr.' },
    { field: 'brutto', title: 'Brutto', formatter: { type: 'money', params: { currency: 'EUR' } } },
    { field: 'faellig_am', title: 'Fällig am', formatter: { type: 'datetime' } },
  ],
  rows: [
    { rechnung_nr: 'RE-2026-0098', brutto: 16488.4, faellig_am: '2026-09-29' },
    { rechnung_nr: 'RE-2026-0095', brutto: 36063.14, faellig_am: '2026-10-05' },
  ],
  total: 7,
  truncated: true,
  aggregates: { 'brutto:sum': 99946.95 },
  groups: null,
  filters: [{ field: 'status', title: 'Status', op: 'ne', value: 'Bezahlt' }],
  sort: { field: 'faellig_am', title: 'Fällig am', dir: 'asc' },
  day: '2026-12-11',
  totalThen: 7,
  changed: false,
};

let container: HTMLElement | undefined;
let root: Root | undefined;
const warte = () =>
  act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });

async function zeige(props: { belege: (typeof offeneRechnungen)[]; juengste: boolean }) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(Belege, { lade, schluessel: ['test', 100, 'r-1'], ...props })
      )
    );
  });
  await warte();
  return container;
}
const q = (c: HTMLElement, id: string) => c.querySelector(`[data-testid="${id}"]`);

beforeEach(() => {
  abrufe.length = 0;
  antwort = { ...lesung };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe('Belege unter der Antwort', () => {
  it('nennt je Lesung Ziel, Treffer und Bedingung — und liest bei einer älteren Antwort nichts', async () => {
    const c = await zeige({ belege: [offeneRechnungen], juengste: false });
    expect(q(c, 'beleg-0')!.textContent).toBe('Rechnungen· 7 Treffer· status ≠ Bezahlt');
    expect(q(c, 'beleg-0')!.getAttribute('aria-expanded')).toBe('false');
    expect(abrufe).toEqual([]);
  });

  it('klappt bei der jüngsten Antwort den ersten Beleg auf und zeigt die Tabelle der Seite', async () => {
    const c = await zeige({ belege: [offeneRechnungen], juengste: true });
    expect(abrufe).toEqual([0]);
    const inhalt = q(c, 'beleg-0-inhalt')!;
    // What was asked, with the column titles; the sort.
    expect(inhalt.textContent).toContain('Status ≠ Bezahlt');
    expect(inhalt.textContent).toContain('sortiert nach Fällig am');
    // The numbers come from Morfira, formatted as on the page.
    const zellen = [...inhalt.querySelectorAll('td')].map((td) => td.textContent);
    expect(zellen).toContain('RE-2026-0098');
    expect(zellen.some((z) => /16\.488,40\s€/.test(z ?? ''))).toBe(true);
    expect(zellen).toContain('29.09.2026');
    expect(inhalt.textContent).toMatch(/Summe Brutto: 99\.946,95\s€/);
    // Only part of the hits: said, with the way to the page.
    expect(inhalt.textContent).toContain('2 von 7 gezeigt');
    expect(inhalt.querySelector('a')!.getAttribute('href')).toBe('/dach/rechnungen');
    expect(q(c, 'beleg-0-geaendert')).toBeNull();
  });

  it('nennt den Eintrag nach dem Lesen mit dem Titel der Seite, nicht mit dem technischen Namen', async () => {
    antwort = { ...lesung, title: 'Aufträge' };
    const c = await zeige({
      belege: [
        { ...offeneRechnungen, args: { ...offeneRechnungen.args, view: 'auftraege.liste' } },
      ],
      juengste: true,
    });
    expect(q(c, 'beleg-0')!.textContent).toContain('Aufträge');
    expect(q(c, 'beleg-0')!.textContent).not.toContain('Auftraege');
  });

  it('öffnet nicht von selbst bei weniger als drei Treffern — aber auf Klick', async () => {
    const c = await zeige({ belege: [{ ...offeneRechnungen, total: 2 }], juengste: true });
    expect(abrufe).toEqual([]);
    await act(async () => {
      (q(c, 'beleg-0') as HTMLButtonElement).click();
    });
    await warte();
    expect(abrufe).toEqual([0]);
    expect(q(c, 'beleg-0-inhalt')).not.toBeNull();
  });

  it('sagt, wenn sich die Daten seit der Antwort geändert haben', async () => {
    antwort = { ...lesung, total: 6, totalThen: 7, changed: true };
    const c = await zeige({ belege: [offeneRechnungen], juengste: true });
    expect(q(c, 'beleg-0-geaendert')!.textContent).toBe('Stand jetzt 6 — zur Antwort waren es 7.');
  });

  it('sagt, wenn ein Beleg heute nicht mehr lesbar ist', async () => {
    antwort = { ok: false, reason: 'not-readable', detail: 'View not released' };
    const c = await zeige({ belege: [offeneRechnungen], juengste: true });
    expect(q(c, 'beleg-0-nicht-lesbar')!.textContent).toContain('nicht mehr lesen');
  });
});

describe('Texte der Belege', () => {
  it('nennt die Seite einer Ansicht und den Namen einer Tabelle', () => {
    expect(zielTitel({ args: { view: 'offene-rechnungen.liste' } })).toBe('Offene rechnungen');
    expect(zielTitel({ args: { collection: 'kunden' } })).toBe('Kunden');
  });

  it('schreibt einen Kalendertag als Datum der Person', () => {
    expect(
      bedingungenKurz(
        {
          tool: 'apps_query_records',
          day: '2026-12-11',
          args: {
            where: [{ field: 'faellig_am', op: 'between', values: ['2026-12-01', '2026-12-11'] }],
            filters: { status: 'Offen' },
          },
        },
        t as never,
        'de-DE'
      )
    ).toEqual(['faellig_am von 01.12.2026 bis 11.12.2026', 'status = Offen']);
  });

  it('zeigt einen relativen Wert als den Tag, den die Antwort meinte — nicht als „today“', () => {
    expect(
      bedingungenKurz(
        {
          tool: 'apps_query_view',
          day: '2026-12-11',
          args: { filters: [{ field: 'faellig_am', op: 'lt', value: 'today' }] },
        },
        t as never,
        'de-DE'
      )
    ).toEqual(['faellig_am < 11.12.2026']);
  });

  it('lässt im schmalen Panel Kennung und Beträge stehen, Text zuerst weichen', () => {
    const spalten = [
      { field: 'nr', title: 'Nr.' },
      { field: 'kunde', title: 'Kunde' },
      { field: 'art', title: 'Art' },
      { field: 'brutto', title: 'Brutto', formatter: { type: 'money' } },
      { field: 'faellig', title: 'Fällig', formatter: { type: 'datetime' } },
    ];
    const raenge = spalten.map((s, i) => weichtRang(s, i));
    expect(raenge[0]).toBeUndefined();
    expect(raenge[3]).toBeUndefined();
    // Higher gives way first: text from the right (Art before Kunde), the date last.
    expect(raenge[2]!).toBeGreaterThan(raenge[1]!);
    expect(raenge[1]!).toBeGreaterThan(raenge[4]!);
  });

  it('jeder zusammengesetzte Schlüssel steht in beiden Sprachen (der Wächter liest ihn nicht)', () => {
    const fehlend: string[] = [];
    const gruppen: Record<string, string[]> = {
      op: [
        'eq',
        'ne',
        'gt',
        'gte',
        'lt',
        'lte',
        'between',
        'in',
        'nin',
        'contains',
        'empty',
        'not_empty',
      ],
      kennzahl: ['sum', 'avg', 'min', 'max', 'count'],
      nichtLesbar: ['no-access', 'not-readable'],
      sortiert: ['asc', 'desc'],
    };
    for (const [sprache, baum] of [
      ['de', de],
      ['en', en],
    ] as const) {
      for (const [gruppe, schluessel] of Object.entries(gruppen)) {
        for (const s of schluessel) {
          const key = `belege.${gruppe}.${s}`;
          if (typeof lies(baum, key) !== 'string') fehlend.push(`${sprache}: ${key}`);
        }
      }
    }
    expect(fehlend).toEqual([]);
  });
});
