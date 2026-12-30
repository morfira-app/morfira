import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ankerPaare,
  auswahlFelderMitKennungen,
  collectOberflaechenHinweise,
  kennungsFeldFix,
  OBERFLAECHEN_REGELN,
  oberflaechenRegel,
  plaketteErwartet,
  reiterBekannt,
  sqlSpalten,
  SPALTEN_HOECHSTENS,
  type OberflaechenElement,
  type OberflaechenKontext,
  type OberflaechenPlatz,
} from '../oberflaechen-hinweise.js';
import type { FormatFeld } from '../spalten-format.js';

// Guard of the surface linter (ADR 0486): every rule with a bad case, a good case against false alarms
// and — where the rule waits for a context — the case “context missing, rule stays silent”. All
// findings are hints (`info`), never warnings.

const FELDER: ReadonlyMap<string, readonly FormatFeld[]> = new Map([
  [
    'auftraege',
    [
      { name: 'titel', type: 'text', label: 'Titel' },
      { name: 'status', type: 'select', options: ['Offen', 'In Arbeit', 'Fertig'] },
      { name: 'art', type: 'select', options: ['neubau', 'stoerung', 'pruefung'] },
      { name: 'kategorie', type: 'select', options: ['Privat', 'Gewerbe'] },
      { name: 'einheit', type: 'select', options: ['Stk', 'kg'] },
      { name: 'betrag', type: 'number', label: 'Betrag', unit: '€' },
      { name: 'preis', type: 'number', label: 'Preis' },
      { name: 'menge', type: 'number', label: 'Menge' },
      { name: 'anteil', type: 'number', label: 'Anteil (%)' },
      { name: 'termin', type: 'date', label: 'Termin' },
      { name: 'zeit', type: 'select', options: ['morgens', 'abends'] },
    ] as FormatFeld[],
  ],
]);

const tabelle = (
  id: number,
  columns: unknown[],
  extra: { options?: Record<string, unknown>; dataSource?: unknown; ref?: string } = {}
): OberflaechenElement => ({
  id,
  type: 'table',
  ref: extra.ref ?? `liste${id}`,
  config: { columns, options: { emptyText: 'Nichts offen.', ...extra.options } },
  dataSource: extra.dataSource ?? { type: 'record', collection: 'auftraege' },
});
const platz = (elementId: number, x: number, y: number, w = 12, h = 4): OberflaechenPlatz => ({
  elementId,
  x,
  y,
  w,
  h,
});
const lauf = (
  els: OberflaechenElement[],
  plaetze: OberflaechenPlatz[] = els.map((e, i) => platz(e.id, 0, i * 4)),
  kontext: OberflaechenKontext = { felder: FELDER }
) => collectOberflaechenHinweise(els, { default: { items: plaetze } }, kontext);
const keys = (...a: Parameters<typeof lauf>) => lauf(...a).map((p) => p.messageKey);

describe('collectOberflaechenHinweise — Tabellen', () => {
  it('jeder Befund ist ein Hinweis mit Sprungziel', () => {
    const befunde = lauf([tabelle(1, [{ field: 'status' }], { options: { emptyText: '' } })]);
    expect(befunde.length).toBeGreaterThan(0);
    expect(befunde.every((b) => b.severity === 'info' && b.targetId === 1)).toBe(true);
  });

  it('1) Zustand und Kennungen ohne Plakette — Kategorie, Einheit und Plakette sind still', () => {
    const [b] = lauf([tabelle(1, [{ field: 'status', title: 'Status' }, { field: 'art' }])]);
    expect(b?.messageKey).toBe('problems.surfaceSelectWithoutBadge');
    expect(b?.messageParams).toMatchObject({ count: 2, columns: 'Status, art' });
    // Good cases: badge set, `null` (explicitly no format), readable category, unit.
    // (That `art` stores identifiers is reported by rule 9 itself — only rule 1 counts here.)
    expect(
      keys([
        tabelle(1, [
          { field: 'status', formatter: { type: 'badge' } },
          { field: 'art', formatter: null },
          { field: 'kategorie' },
          { field: 'einheit' },
          { field: 'zeit' },
        ]),
      ]).filter((k) => k === 'problems.surfaceSelectWithoutBadge')
    ).toEqual([]);
  });

  it('1) ohne Datenmodell schweigt die Regel — sie rät nicht', () => {
    expect(keys([tabelle(1, [{ field: 'status' }])], undefined, {})).toEqual([]);
  });

  describe('1b) Verweis als technischer Schlüssel (ADR 0639)', () => {
    const REFERENCES: ReadonlyMap<string, readonly FormatFeld[]> = new Map([
      [
        'stundenzettel',
        [
          {
            name: 'auftrag',
            type: 'reference',
            reference: { collection: 'auftraege', display: 'nummer' },
          },
          {
            name: 'artikel',
            type: 'reference',
            reference: { collection: 'artikel', display: 'name' },
          },
          { name: 'fremd', type: 'reference', reference: { collection: 'andere_app.kunden' } },
          { name: 'stunden', type: 'number' },
        ] as FormatFeld[],
      ],
      ['auftraege', [{ name: 'nummer', type: 'text' }] as FormatFeld[]],
      ['artikel', [{ name: 'name', type: 'text' }] as FormatFeld[]],
    ]);
    const k: OberflaechenKontext = {
      felder: REFERENCES,
      keyFields: new Map([
        ['stundenzettel', null],
        ['auftraege', null],
        ['artikel', 'nummer'],
      ]),
      dbSchema: 'elektro',
    };
    const list = (columns: unknown[], options?: Record<string, unknown>) =>
      tabelle(1, columns, {
        dataSource: { type: 'record', collection: 'stundenzettel' },
        ...(options ? { options } : {}),
      });
    const sql = (query: string, columns: unknown[]) =>
      tabelle(1, columns, { dataSource: { type: 'sql', query } });

    it('meldet die Spalte, wenn die Zieltabelle kein Schlüsselfeld hat', () => {
      const [b, ...rest] = lauf(
        [list([{ field: 'auftrag', title: 'Auftrag' }, { field: 'stunden' }])],
        undefined,
        k
      );
      expect(rest).toEqual([]);
      expect(b).toMatchObject({
        messageKey: 'problems.surfaceReferenceKeys',
        severity: 'info',
        targetId: 1,
        messageParams: { element: 'liste1', count: 1, columns: 'Auftrag' },
      });
    });

    it('auch an einer SQL-Spalte, die das Feld unverändert ausgibt — das Anzeigefeld nicht', () => {
      expect(
        keys(
          [sql('SELECT s.auftrag AS a FROM elektro.stundenzettel s', [{ field: 'a' }])],
          undefined,
          k
        )
      ).toEqual(['problems.surfaceReferenceKeys']);
      expect(
        keys(
          [
            sql(
              'SELECT s.auftrag, a.nummer FROM elektro.stundenzettel s JOIN elektro.auftraege a ON a.record_key = s.auftrag',
              [{ field: 'nummer' }, { field: 'auftrag', visible: false }]
            ),
          ],
          undefined,
          k
        )
      ).toEqual([]);
    });

    it('auf einer Karte nur, wenn die Karte die Spalte zeigt', () => {
      const columns = [{ field: 'stunden' }, { field: 'auftrag' }];
      expect(keys([list(columns, { cards: true })], undefined, k)).toEqual([
        'problems.surfaceReferenceKeys',
      ]);
      expect(keys([list(columns, { cards: true, cardFields: ['stunden'] })], undefined, k)).toEqual(
        []
      );
      expect(
        keys(
          [list(columns, { cards: true, cardTitle: 'auftrag', cardFields: ['stunden'] })],
          undefined,
          k
        )
      ).toEqual(['problems.surfaceReferenceKeys']);
    });

    it('schweigt, wo der Mensch etwas Lesbares sieht oder die Plattform es nicht weiß', () => {
      const silent = [
        // The resolved label, a hidden key column, a target with a key field (article number).
        { field: 'auftrag_label', title: 'Auftrag' },
        { field: 'auftrag', visible: false },
        { field: 'artikel', title: 'Artikel' },
        // The table of another app is not in the data model.
        { field: 'fremd' },
        // A link with its own label, a hand-written label per value, a short id on purpose.
        {
          field: 'auftrag',
          formatter: { type: 'link', params: { labelField: 'auftrag_label', urlField: 'u' } },
        },
        {
          field: 'auftrag',
          formatter: { type: 'badge', params: { labels: { 'sample-1': 'Neubau' } } },
        },
        { field: 'auftrag', formatter: { type: 'shortId' } },
      ];
      expect(keys([list(silent)], undefined, k)).toEqual([]);
      // Without the key fields the rule does not guess.
      expect(keys([list([{ field: 'auftrag' }])], undefined, { felder: REFERENCES })).toEqual([]);
    });
  });

  it('2) Geld, Prozent und Datum ohne Format — Text und Zahl ohne Einheit sind still', () => {
    const [b] = lauf([
      tabelle(1, [
        { field: 'betrag', title: 'Betrag' },
        { field: 'anteil', title: 'Anteil' },
        { field: 'termin', title: 'Termin' },
        { field: 'preis', title: 'Preis (€)' },
      ]),
    ]);
    expect(b?.messageKey).toBe('problems.surfaceColumnsWithoutFormat');
    expect(b?.messageParams).toMatchObject({
      count: 4,
      columns: 'Betrag → money, Anteil → percent, Termin → datetime, Preis (€) → money',
    });
    expect(
      keys([
        tabelle(1, [
          { field: 'titel' },
          { field: 'menge' },
          // Sounds like money but names no currency — no money format guessed (ADR 0477); that is
          // what the separate hint 2b says, not this rule.
          { field: 'preis', title: 'Preis' },
          { field: 'betrag', formatter: { type: 'money' } },
          { field: 'termin', visible: false },
        ]),
      ])
    ).toEqual(['problems.surfaceMoneyWithoutCurrency']);
  });

  it('2) SQL: ein unverändert ausgegebenes Feld wie bei record, eine Währung im Titel nur ohne Text-Ausdruck', () => {
    const sql = (query: string, columns: unknown[]) =>
      tabelle(1, columns, { dataSource: { type: 'sql', query } });
    const k = { felder: FELDER, dbSchema: 'elektro' };
    const [b] = lauf(
      [
        sql(
          'SELECT a.termin, a.betrag AS summe, sum(a.menge) AS gesamt_eur FROM elektro.auftraege a',
          [{ field: 'termin' }, { field: 'summe' }, { field: 'gesamt_eur', title: 'Gesamt' }]
        ),
      ],
      undefined,
      k
    );
    expect(b?.messageParams).toMatchObject({
      count: 3,
      columns: 'termin → datetime, summe → money, Gesamt → money',
    });
    // Good cases: formatted text (to_char, ||), a date only by name, a foreign schema.
    expect(
      keys(
        [
          sql(
            "SELECT to_char(a.termin, 'DD.MM.') AS datum, a.betrag || ' €' AS betrag_text FROM elektro.auftraege a",
            [
              { field: 'datum', title: 'Datum' },
              { field: 'betrag_text', title: 'Betrag (€)' },
            ]
          ),
          sql('SELECT x.termin FROM anderes.auftraege x', [{ field: 'termin' }]),
        ],
        undefined,
        k
      )
    ).toEqual([]);
  });

  it('2b) Betrag ohne Währung — Währung im Format, im Titel oder am Feld ist still', () => {
    const [b] = lauf([
      tabelle(1, [
        { field: 'preis', title: 'EK', formatter: { type: 'number' } },
        { field: 'preis', title: 'VK' },
      ]),
    ]);
    expect(b?.messageKey).toBe('problems.surfaceMoneyWithoutCurrency');
    expect(b?.messageParams).toMatchObject({ count: 2, columns: 'EK, VK' });
    expect(
      keys([
        tabelle(1, [
          { field: 'preis', formatter: { type: 'money' } },
          { field: 'preis', formatter: { type: 'number', params: { suffix: ' €' } } },
          { field: 'betrag', formatter: { type: 'money' } },
          { field: 'menge' },
        ]),
      ])
    ).toEqual([]);
  });

  it('3) mehr als acht immer sichtbare Spalten — verborgene und weichende zählen nicht', () => {
    const n = (k: number, extra: Record<string, unknown> = {}) =>
      Array.from({ length: k }, (_, i) => ({ field: `f${i}`, ...extra }));
    expect(keys([tabelle(1, n(SPALTEN_HOECHSTENS + 1))])).toEqual(['problems.surfaceManyColumns']);
    expect(keys([tabelle(1, n(SPALTEN_HOECHSTENS))])).toEqual([]);
    expect(
      keys([
        tabelle(1, [
          ...n(SPALTEN_HOECHSTENS),
          { field: 'x', visible: false },
          { field: 'y', responsivePriority: 1 },
        ]),
      ])
    ).toEqual([]);
    // As cards there are no columns.
    expect(keys([tabelle(1, n(12), { options: { cards: true } })])).toEqual([]);
  });

  it('4) Liste ohne Leertext — mit Leertext still', () => {
    expect(keys([tabelle(1, [{ field: 'titel' }], { options: { emptyText: ' ' } })])).toEqual([
      'problems.surfaceListWithoutEmptyText',
    ]);
    expect(keys([tabelle(1, [{ field: 'titel' }])])).toEqual([]);
  });

  it('5) Löschen als einzige Zeilenaktion — mit einem Arbeitsschritt daneben still', () => {
    const loeschen = { type: 'run_action', builtin: 'record_delete' };
    expect(keys([tabelle(1, [], { options: { rowActions: [loeschen] } })])).toEqual([
      'problems.surfaceDeleteOnlyRowAction',
    ]);
    expect(
      keys([
        tabelle(1, [], {
          options: { rowActions: [loeschen, { type: 'run_action', label: 'Erledigt' }] },
        }),
      ])
    ).toEqual([]);
    expect(keys([tabelle(1, [], { options: { rowActions: [] } })])).toEqual([]);
  });

  it('5) Stammdaten mit Bearbeiten in der Zelle dürfen Löschen als Symbol allein behalten (ADR 0496)', () => {
    const symbol = { type: 'run_action', builtin: 'record_delete', iconOnly: true };
    const zelle = { saveBuiltin: 'record_save_cell' };
    expect(keys([tabelle(1, [], { options: { rowActions: [symbol], editing: zelle } })])).toEqual(
      []
    );
    expect(
      keys([
        tabelle(1, [{ field: 'name', edit: { editable: true } }], {
          options: { rowActions: [symbol] },
        }),
      ])
    ).toEqual([]);
    // Only one of the two is not enough: as text in every row, or without editing in the cell.
    expect(
      keys([
        tabelle(1, [], {
          options: { rowActions: [{ ...symbol, iconOnly: false }], editing: zelle },
        }),
      ])
    ).toEqual(['problems.surfaceDeleteOnlyRowAction']);
    expect(keys([tabelle(1, [], { options: { rowActions: [symbol] } })])).toEqual([
      'problems.surfaceDeleteOnlyRowAction',
    ]);
  });

  it('fasst gleichartige Spalten zu einer Meldung je Tabelle zusammen und kürzt lange Listen', () => {
    const viele = Array.from({ length: 8 }, () => ({ field: 'status', title: 'Status' }));
    const befunde = lauf([tabelle(1, viele)]);
    expect(befunde).toHaveLength(1);
    expect(befunde[0]?.messageParams?.['columns']).toMatch(/… \(\+2\)$/);
  });
});

describe('collectOberflaechenHinweise — Kacheln', () => {
  const kpi = (id: number, c: Record<string, unknown> = {}, dataSource?: unknown) => ({
    id,
    type: 'kpi',
    ref: `k${id}`,
    config: { label: `K${id}`, valueColumn: 'wert', ...c },
    dataSource: dataSource ?? { type: 'sql', query: `SELECT ${id} AS wert` },
  });
  const zeile = (els: OberflaechenElement[]) => els.map((e, i) => platz(e.id, i * 3, 2, 3, 2));

  it('6a) Kachel-Zeile ohne ein Klickziel — eine Meldung je Zeile; mit einem Ziel still', () => {
    const els = [kpi(1), kpi(2), kpi(3)];
    const befunde = lauf(els, zeile(els));
    expect(befunde.map((b) => b.messageKey)).toEqual(['problems.surfaceTilesWithoutTarget']);
    expect(befunde[0]?.messageParams).toMatchObject({ count: 3, elements: 'K1, K2, K3' });
    const mitZiel = [kpi(1, { url: '#reiter=maengel' }), kpi(2), kpi(3)];
    expect(keys(mitZiel, zeile(mitZiel))).not.toContain('problems.surfaceTilesWithoutTarget');
  });

  it('6a) eine Kennzahlen-Gruppe ist eine eigene Zeile, ihre Metriken die Kacheln', () => {
    const gruppe = {
      id: 1,
      type: 'metric-group',
      config: {
        metrics: [
          { label: 'A', valueColumn: 'a' },
          { label: 'B', valueColumn: 'b' },
        ],
      },
      dataSource: { type: 'sql', query: 'SELECT 1 a, 2 b' },
    };
    expect(keys([gruppe])).toEqual(['problems.surfaceTilesWithoutTarget']);
    const mitZiel = {
      ...gruppe,
      config: {
        metrics: [
          { label: 'A', valueColumn: 'a', url: '/x/y' },
          { label: 'B', valueColumn: 'b' },
        ],
      },
    };
    expect(keys([mitZiel])).toEqual([]);
  });

  it('6b) gemischt mit und ohne Unterzeile — alle oder keine ist still', () => {
    const gemischt = [
      kpi(1, { url: '/a', subtitle: 'seit Montag' }),
      kpi(2),
      kpi(3, { subtitleColumn: 'n' }),
    ];
    const [b] = lauf(gemischt, zeile(gemischt));
    expect(b?.messageKey).toBe('problems.surfaceTilesMixedSubtitle');
    expect(b?.messageParams).toMatchObject({ elements: 'K2', with: 2, count: 3 });
    const alle = [kpi(1, { url: '/a', subtitle: 'x' }), kpi(2, { subtitle: 'y' })];
    expect(keys(alle, zeile(alle))).toEqual([]);
  });

  it('6c) freie Schwellenfarbe statt Ton — nur ab Generation 2, mit Ton still', () => {
    const farbig = [kpi(1, { url: '/a', thresholds: [{ value: 1, color: '#ef4444' }] })];
    expect(keys(farbig, zeile(farbig), { generation: 2 })).toEqual([
      'problems.surfaceTileColorThresholds',
    ]);
    // Generation 1 colors only the digit anyway, a tone had no effect there.
    expect(keys(farbig, zeile(farbig), { generation: 1 })).toEqual([]);
    const mitTon = [
      kpi(1, { url: '/a', thresholds: [{ value: 1, color: '#ef4444', tone: 'kritisch' }] }),
    ];
    expect(keys(mitTon, zeile(mitTon), { generation: 2 })).toEqual([]);
  });

  it('6d) zwei Kacheln mit derselben Spalte derselben Quelle — andere Quelle oder keine Quelle still', () => {
    const q = { type: 'sql', query: 'SELECT sum(x)  AS wert FROM t' };
    const doppelt = [
      kpi(1, { url: '/a' }, q),
      kpi(2, {}, { type: 'sql', query: 'SELECT sum(x) AS wert FROM t' }),
    ];
    const befunde = lauf(doppelt, zeile(doppelt)).filter(
      (b) => b.messageKey === 'problems.surfaceTileDuplicateValue'
    );
    expect(befunde).toHaveLength(1);
    expect(befunde[0]?.messageParams).toMatchObject({ element: 'K2', other: 'K1', column: 'wert' });
    const verschieden = [kpi(1, { url: '/a' }), kpi(2)];
    expect(keys(verschieden, zeile(verschieden))).toEqual([]);
    const ohneQuelle = [
      { ...kpi(1, { url: '/a' }), dataSource: undefined },
      { ...kpi(2), dataSource: undefined },
    ];
    expect(keys(ohneQuelle, zeile(ohneQuelle))).toEqual([]);
  });
});

describe('collectOberflaechenHinweise — Seite, Menü, Anker, Diagramm', () => {
  const link = (id: number) => ({
    id,
    type: 'link',
    config: { url: `/a/z${id}`, label: `Z${id}` },
  });
  const text = { id: 0, type: 'text', config: { content: '# Stammdaten', renderMode: 'markdown' } };

  it('7) Seite nur aus Verweisen (mit Kopf) — ein Verweis oder etwas anderes daneben ist still', () => {
    expect(keys([text, link(1), link(2), link(3)])).toEqual(['problems.surfaceLinksOnlyPage']);
    expect(keys([text, link(1)])).toEqual([]);
    expect(keys([text, link(1), link(2), tabelle(9, [{ field: 'titel' }])])).toEqual([]);
  });

  it('8) Menü-Seite ohne Icon im gemischten Menü — für die offene Seite; ganz ohne Icons still', () => {
    const seiten = [
      { slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
      { slug: 'kunden', meta: { title: 'Kunden' } },
    ];
    const [b] = lauf([], [], { menue: { seiten, seite: 'kunden' } });
    expect(b).toMatchObject({
      severity: 'info',
      messageKey: 'problems.menuPageWithoutIcon',
      messageParams: { page: 'Kunden', withIcon: 1, total: 2 },
    });
    expect(keys([], [], { menue: { seiten, seite: 'start' } })).toEqual([]);
    expect(
      keys([], [], {
        menue: {
          seiten: seiten.map((s) => ({ slug: s.slug, meta: { title: s.slug } })),
          seite: 'kunden',
        },
      })
    ).toEqual([]);
    const unbekannt = [
      seiten[0]!,
      { slug: 'kunden', meta: { title: 'Kunden', icon: 'boxicons:gibtsnicht' } },
    ];
    expect(keys([], [], { menue: { seiten: unbekannt, seite: 'kunden' } })).toEqual([
      'problems.menuPageUnknownIcon',
    ]);
  });

  it('9) Auswahlfeld mit Kennungen am Element, das es zeigt — beschriftete Spalte still', () => {
    const els = [
      tabelle(1, [{ field: 'art', formatter: { type: 'badge' } }]),
      { id: 2, type: 'record-form', config: { collection: 'auftraege' } },
    ];
    const befunde = lauf(els).filter((b) => b.messageKey === 'problems.surfaceSelectCodes');
    expect(befunde.map((b) => b.targetId)).toEqual([1, 2]);
    expect(befunde[0]?.messageParams?.['fields']).toBe('art (neubau, stoerung, pruefung)');
    const beschriftet = tabelle(1, [
      {
        field: 'art',
        formatter: {
          type: 'badge',
          params: { labels: { neubau: 'Neubau', stoerung: 'Störung', pruefung: 'Prüfung' } },
        },
      },
    ]);
    expect(keys([beschriftet])).toEqual([]);
    // A form with its own field list without the field does not show it.
    expect(
      keys([
        {
          id: 2,
          type: 'record-form',
          config: { collection: 'auftraege', fields: [{ name: 'titel' }] },
        },
      ])
    ).toEqual([]);
  });

  it('9) auch an einer SQL-Spalte, die das Feld unverändert ausgibt — ein Ausdruck nicht', () => {
    const sql = (query: string) =>
      tabelle(1, [{ field: 'art', formatter: { type: 'badge' } }], {
        dataSource: { type: 'sql', query },
      });
    expect(keys([sql('SELECT a.art FROM auftraege a')])).toEqual(['problems.surfaceSelectCodes']);
    expect(keys([sql('SELECT upper(a.art) AS art FROM auftraege a')])).toEqual([]);
  });

  it('9) app-weit: die Fehlalarme morgens/abends und offen/erledigt bleiben still', () => {
    const felder = new Map<string, FormatFeld[]>([
      [
        't',
        [
          { name: 'zeit', type: 'select', options: ['morgens', 'abends'] },
          { name: 'status', type: 'select', options: ['offen', 'erledigt'] },
          { name: 'wetter', type: 'select', options: ['sonnig', 'bewölkt', 'Regen'] },
          { name: 'rolle', type: 'select', options: ['meister', 'buero'] },
          { name: 'ergebnis', type: 'select', options: ['bestanden', 'nicht_bestanden'] },
          { name: 'stufe', type: 'select', options: ['stufe1', 'stufe2'] },
          {
            name: 'lage',
            type: 'select',
            options: ['vor_ort'],
            valueMeanings: { vor_ort: 'Vor Ort' },
          },
        ],
      ],
    ]);
    expect(auswahlFelderMitKennungen(felder).map((f) => f.feld)).toEqual([
      'rolle',
      'ergebnis',
      'stufe',
    ]);
    expect(kennungsFeldFix({ collection: 't', feld: 'rolle', werte: ['buero'] })).toMatch(/labels/);
  });

  it('10) Anker auf einen Reiter, den es nicht gibt — Kennung, Position und Platzhalter still', () => {
    const reiter = {
      id: 5,
      type: 'tabs',
      config: { urlKey: 'reiter', tabs: [{ key: 'maengel', label: 'Mängel' }, { label: 'Fotos' }] },
    };
    const ziel = (id: number, url: string) => ({
      id,
      type: 'link',
      ref: `l${id}`,
      config: { url },
    });
    const befunde = lauf([
      reiter,
      ziel(1, '#reiter=fotos'),
      ziel(2, '#tab=maengel'),
      ziel(3, '#reiter=maengel'),
      ziel(4, '#reiter=2'),
      ziel(6, '#reiter=${page.params.r}'),
      ziel(7, '/arch/start#reiter=x'),
    ]);
    expect(befunde.map((b) => [b.messageKey, b.targetId])).toEqual([
      ['problems.surfaceAnchorUnknownTab', 1],
      ['problems.surfaceAnchorUnknownName', 2],
    ]);
    // Also the target of a UI rule and of a tile.
    const regel = { actions: [{ type: 'navigate', url: '#reiter=9' }] };
    expect(
      keys([reiter, { id: 8, type: 'kpi', config: { url: '#reiter=3' } }], [], { uiRules: [regel] })
    ).toEqual(['problems.surfaceAnchorUnknownTab', 'problems.surfaceAnchorUnknownTab']);
  });

  it('12) Diagramm mit festen Reihenfarben — nur ab Generation 2', () => {
    const chart = {
      id: 1,
      type: 'chart',
      config: { datasetColumns: [{ field: 'x', color: '#2563eb' }] },
    };
    expect(keys([chart], [], { generation: 2 })).toEqual(['problems.surfaceChartFixedColors']);
    expect(keys([chart], [], { generation: 1 })).toEqual([]);
    const palette = { id: 1, type: 'chart', config: { options: { colors: ['#000'] } } };
    expect(keys([palette], [], { generation: 2 })).toEqual(['problems.surfaceChartFixedColors']);
    const ohne = { id: 1, type: 'chart', config: { datasetColumns: [{ field: 'x' }] } };
    expect(keys([ohne], [], { generation: 2 })).toEqual([]);
  });

  it('jede Regel hat genau einen Eintrag mit Werkzeug oder Feld und Leitfaden-Punkt (ADR 0491)', () => {
    // Every key the linter assigns — read from the source, so that a new one is not missing.
    const quelle = readFileSync(
      join(import.meta.dirname, '..', 'oberflaechen-hinweise.ts'),
      'utf8'
    );
    const vergeben = new Set(
      // Only the calls of `hinweis(…)` — the line carries the key alone, not `messageKey:`.
      [...quelle.matchAll(/^\s+'(problems\.surface\w+)',$/gm)].map((m) => m[1]!)
    );
    expect(vergeben.size).toBeGreaterThanOrEqual(15);
    const inTabelle = OBERFLAECHEN_REGELN.map((r) => r.messageKey);
    expect(new Set(inTabelle).size, 'kein Schlüssel doppelt').toBe(inTabelle.length);
    for (const key of vergeben) {
      const regel = oberflaechenRegel(key);
      expect(regel, key).toBeDefined();
      expect(regel!.fix, key).toMatch(/update_element|set_navigation|delete_element/);
      expect(regel!.leitfaden, key).toMatch(/^design\.(feinschliff|seiten-anatomie) #\d+$/);
    }
    // What disturbs most comes first: a target that does nothing, before raw values, before measure and color.
    const rang = (k: string) => inTabelle.indexOf(`problems.${k}`);
    expect(rang('surfaceAnchorUnknownName')).toBeLessThan(rang('surfaceReferenceKeys'));
    expect(rang('surfaceReferenceKeys')).toBeLessThan(rang('surfaceListWithoutEmptyText'));
    expect(rang('surfaceSelectCodes')).toBeLessThan(rang('surfaceListWithoutEmptyText'));
    expect(rang('surfaceListWithoutEmptyText')).toBeLessThan(rang('surfaceManyColumns'));
    expect(rang('surfaceManyColumns')).toBeLessThan(rang('surfaceChartFixedColors'));
  });
});

describe('Hilfen des Oberflächen-Linters', () => {
  it('sqlSpalten: Felder nur, wo eindeutig; WITH/UNION/Komma-Join ohne Zuordnung', () => {
    const t = new Set(['auftraege', 'kunden']);
    const m = sqlSpalten(
      "SELECT a.status, k.name AS kunde, count(*) AS n, a.titel || '' AS t FROM app1.auftraege a JOIN app1.kunden k ON k.record_key = a.kunde",
      t,
      'app1'
    )!;
    expect(m.get('status')?.feld).toEqual({ collection: 'auftraege', name: 'status' });
    expect(m.get('kunde')?.feld).toEqual({ collection: 'kunden', name: 'name' });
    expect(m.get('n')?.feld).toBeUndefined();
    expect(m.get('t')?.feld).toBeUndefined();
    expect(sqlSpalten('WITH x AS (SELECT 1) SELECT * FROM x', t)).toBeNull();
    expect(
      sqlSpalten('SELECT status FROM auftraege UNION SELECT status FROM kunden', t)
    ).toBeNull();
    // Without an alias only with exactly one table — a comma join is a second one.
    expect(sqlSpalten('SELECT status FROM auftraege', t)!.get('status')?.feld?.collection).toBe(
      'auftraege'
    );
    expect(
      sqlSpalten('SELECT status FROM auftraege, kunden', t)!.get('status')?.feld
    ).toBeUndefined();
    // Subqueries do not count as top-level tables.
    expect(
      sqlSpalten('SELECT a.status, (SELECT 1 FROM kunden k) AS x FROM auftraege a', t)!.get(
        'status'
      )?.feld
    ).toEqual({ collection: 'auftraege', name: 'status' });
  });

  it('plaketteErwartet: Zustand und Kennung ja, Kategorie und Einheit nein', () => {
    expect(plaketteErwartet({ name: 'status', type: 'select', options: ['Offen'] })).toBe(true);
    expect(
      plaketteErwartet({ name: 'x', label: 'Zustand', type: 'select', options: ['gut'] })
    ).toBe(true);
    expect(plaketteErwartet({ name: 'art', type: 'select', options: ['in_arbeit'] })).toBe(true);
    expect(plaketteErwartet({ name: 'art', type: 'select', options: ['Neubau'] })).toBe(false);
    expect(plaketteErwartet({ name: 'status', type: 'text' })).toBe(false);
  });

  it('reiterBekannt und ankerPaare lesen wie das Frontend', () => {
    const tabs = [{ key: 'a' }, {}, { key: ' b ' }];
    expect(reiterBekannt(tabs, 'a')).toBe(true);
    expect(reiterBekannt(tabs, 'b')).toBe(true);
    expect(reiterBekannt(tabs, '2')).toBe(true);
    expect(reiterBekannt(tabs, '4')).toBe(false);
    expect(reiterBekannt(tabs, '')).toBe(false);
    expect(ankerPaare('#reiter=m%C3%A4ngel&tage=7')).toEqual([
      ['reiter', 'mängel'],
      ['tage', '7'],
    ]);
  });
});
