import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...args: unknown[]) => query(...args) },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import {
  listReleasedViews,
  listViewCandidates,
  viewKey,
} from '../services/assistant/view-registry.js';

/**
 * The registry is the user assistant's boundary: what does not appear here, it cannot
 * read. What matters is that a **turned-on but inadmissible** view does not slip through
 * — it silently returned wrong results instead of failing.
 */

const zeile = (over: Record<string, unknown> = {}) => ({
  id: 7,
  page_id: 3,
  page_active: true,
  page_slug: 'rechnungen',
  page_meta: { title: 'Rechnungen' },
  element_type: 'table',
  ref_name: 'offene',
  config: { columns: [{ field: 'kunde' }, { field: 'betrag' }] },
  data_source: {
    type: 'record',
    collection: 'rechnungen',
    assistant: { enabled: true, purpose: 'Offene Rechnungen.' },
  },
  ...over,
});

beforeEach(() => query.mockReset());

describe('viewKey — sprechend, weil ein Modell ihn wählen muss', () => {
  it('setzt Seite und Baustein zusammen', () => {
    expect(viewKey({ page_slug: 'rechnungen', ref_name: 'offene', id: 7 })).toBe(
      'rechnungen.offene'
    );
  });

  it('fällt ohne Namen auf die Element-Kennung zurück', () => {
    expect(viewKey({ page_slug: 'start', ref_name: null, id: 42 })).toBe('start.e42');
  });
});

describe('listReleasedViews', () => {
  it('liefert die freigegebene Ansicht mit Zweck, Feldern und Beleg-Angaben', async () => {
    query.mockResolvedValue({ rows: [zeile()] });
    const views = await listReleasedViews(1, 'alle');
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      key: 'rechnungen.offene',
      purpose: 'Offene Rechnungen.',
      fields: ['kunde', 'betrag'],
      page: { id: 3, slug: 'rechnungen', title: 'Rechnungen' },
      elementId: 7,
      filterPushdown: true,
    });
  });

  it('lässt eine nicht freigegebene Ansicht weg', async () => {
    query.mockResolvedValue({
      rows: [
        zeile({ data_source: { type: 'record', collection: 'x', assistant: { enabled: false } } }),
      ],
    });
    expect(await listReleasedViews(1, 'alle')).toEqual([]);
  });

  it('lässt eine eingeschaltete Ansicht mit offenem Blocker weg (still falsch statt sichtbar)', async () => {
    query.mockResolvedValue({
      rows: [
        zeile({
          config: {}, // no columns ⇒ no field boundary
        }),
      ],
    });
    expect(await listReleasedViews(1, 'alle')).toEqual([]);
  });

  it('lässt eine Ansicht weg, deren Platzhalter ohne Seite keinen Wert hat', async () => {
    query.mockResolvedValue({
      rows: [
        zeile({
          data_source: {
            type: 'record',
            collection: 'rechnungen',
            filters: { kunde: '${page.elements.kunde.value}' },
            assistant: { enabled: true, purpose: 'Rechnungen des gewählten Kunden.' },
          },
        }),
      ],
    });
    expect(await listReleasedViews(1, 'alle')).toEqual([]);
  });

  it('nimmt dieselbe Ansicht auf, sobald der Platzhalter als Pflichtangabe erklärt ist', async () => {
    query.mockResolvedValue({
      rows: [
        zeile({
          data_source: {
            type: 'record',
            collection: 'rechnungen',
            filters: { kunde: '${page.elements.kunde.value}' },
            assistant: {
              enabled: true,
              purpose: 'Rechnungen des gewählten Kunden.',
              params: [{ token: 'page.elements.kunde.value', label: 'Kunde' }],
            },
          },
        }),
      ],
    });
    const views = await listReleasedViews(1, 'alle');
    expect(views).toHaveLength(1);
    expect(views[0]?.params).toEqual([{ token: 'page.elements.kunde.value', label: 'Kunde' }]);
  });
});

describe('listViewCandidates — die Sicht der Verwaltung', () => {
  it('zeigt auch die nicht freigebbare Ansicht, mit ihrem Grund', async () => {
    query.mockResolvedValue({ rows: [zeile({ config: {} })] });
    const [kandidat] = await listViewCandidates(1);
    expect(kandidat?.enabled).toBe(true);
    expect(kandidat?.released).toBe(false);
    expect(kandidat?.inspection.blockers).toEqual([{ code: 'fields-unknown' }]);
  });

  it('meldet den fehlenden Filter-Durchgriff einer api-Quelle', async () => {
    query.mockResolvedValue({
      rows: [
        zeile({
          data_source: {
            type: 'api',
            endpoint: '/v1/rechnungen',
            assistant: { enabled: true, purpose: 'Rechnungen aus dem Vorsystem.' },
          },
        }),
      ],
    });
    const [kandidat] = await listViewCandidates(1);
    expect(kandidat?.released).toBe(true);
    expect(kandidat?.filterPushdown).toBe(false);
    expect(kandidat?.sourceType).toBe('api');
  });

  it('fragt nur aktive Elemente dieser App ab', async () => {
    query.mockResolvedValue({ rows: [] });
    await listViewCandidates(42);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('e.app_id = $1');
    expect(sql).toContain('e.is_active = true');
    expect(sql).toContain('e.data_source IS NOT NULL');
    expect(params).toEqual([42]);
  });
});

describe('listReleasedViews — Bedeutung der Felder (ADR 0249)', () => {
  const schema = {
    collection: 'rechnungen',
    fields: [
      { name: 'kunde', type: 'text', label: 'Kunde' },
      {
        name: 'betrag',
        type: 'number',
        unit: 'EUR netto',
        description: 'Nettobetrag der Rechnung.',
      },
      {
        name: 'st',
        type: 'select',
        options: ['O', 'S'],
        valueMeanings: { O: 'offen', S: 'storniert — zählt nicht zum Umsatz' },
      },
      { name: 'gehalt', type: 'number', description: 'Intern.' },
    ],
    meta: { description: 'Rechnungen zu Aufträgen.' },
  };

  const mitSchema = (viewRows: unknown[]) =>
    query.mockImplementation((sql: unknown) =>
      Promise.resolve({
        rows: String(sql).includes('application_record_schema') ? [schema] : viewRows,
      })
    );

  it('liefert die gepflegte Bedeutung — nur der freigegebenen Felder', async () => {
    mitSchema([
      zeile({ config: { columns: [{ field: 'kunde' }, { field: 'betrag' }, { field: 'st' }] } }),
    ]);
    const [view] = await listReleasedViews(1, 'alle');
    expect(view?.tableDescription).toBe('Rechnungen zu Aufträgen.');
    expect(view?.fieldInfo).toEqual({
      kunde: { type: 'text', label: 'Kunde' },
      betrag: { type: 'number', description: 'Nettobetrag der Rechnung.', unit: 'EUR netto' },
      st: {
        type: 'select',
        valueMeanings: { O: 'offen', S: 'storniert — zählt nicht zum Umsatz' },
      },
    });
    // What the form does not show, the description does not mention either.
    expect(JSON.stringify(view)).not.toContain('gehalt');
  });

  it('nennt Auswahlwerte, solange keine Bedeutung gepflegt ist', async () => {
    query.mockImplementation((sql: unknown) =>
      Promise.resolve({
        rows: String(sql).includes('application_record_schema')
          ? [
              {
                collection: 'rechnungen',
                fields: [{ name: 'st', type: 'select', options: ['O', 'S'] }],
                meta: null,
              },
            ]
          : [zeile({ config: { columns: [{ field: 'st' }] } })],
      })
    );
    const [view] = await listReleasedViews(1, 'alle');
    expect(view?.fieldInfo).toEqual({ st: { type: 'select', options: ['O', 'S'] } });
    expect(view?.tableDescription).toBeUndefined();
  });

  it('fragt kein Schema ab, wenn keine Ansicht aus einer Tabelle liest', async () => {
    query.mockResolvedValue({
      rows: [
        zeile({
          data_source: {
            type: 'sql',
            query: 'SELECT kunde, betrag FROM rechnungen',
            assistant: { enabled: true, purpose: 'Rechnungen.', fields: ['kunde', 'betrag'] },
          },
        }),
      ],
    });
    const views = await listReleasedViews(1, 'alle');
    expect(views[0]?.fieldInfo).toBeUndefined();
    expect(query).toHaveBeenCalledTimes(1);
  });
});
