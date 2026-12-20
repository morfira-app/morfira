import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADR 0477 — format from the data model, at the level of the tools: `add_element` and
 * `update_element` are called the way the build assistant does it, and what is checked is what would
 * end up in the database (the INSERT or UPDATE) and what the tool reports back.
 *
 * The acceptance from the plan (AP 1.4): a table over a table with a select, money and
 * date field without a format specification → the stored configuration carries three formats; missing
 * labels are reported. Plus the existing data: an unrelated `update_element` on an
 * existing table does not add a format.
 */

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const loadCollectionSchema = vi.fn();
vi.mock('../services/records/record-store.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/record-store.js')>()),
  loadCollectionSchema,
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const addElement = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;
const updateElement = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;
const ctx = { appId: 203, username: 'admin' };

/** The data model “auftraege”: identifiers without a label, currency in the label. */
const AUFTRAEGE = {
  collection: 'auftraege',
  fields: [
    { name: 'titel', type: 'text', label: 'Titel' },
    { name: 'status', type: 'select', options: ['offen', 'in_arbeit', 'erledigt'] },
    { name: 'betrag', type: 'number', label: 'Betrag (€)' },
    { name: 'eingang_am', type: 'date', label: 'Eingang am' },
  ],
};

const SPALTEN = [
  { field: 'titel', title: 'Titel' },
  { field: 'status', title: 'Status' },
  { field: 'betrag', title: 'Betrag' },
  { field: 'eingang_am', title: 'Eingang' },
];

/** The existing table for `update_element` — without formats, like 390 columns of the demo apps. */
let bestand: { config: Record<string, unknown>; data_source: Record<string, unknown> | null };

function antworte(sql: string): { rows: unknown[]; rowCount?: number } {
  if (sql.includes('FROM app.config_schema WHERE scope LIKE')) return { rows: [{ typ: 'table' }] };
  if (sql.includes('SELECT id FROM app.application_page WHERE')) return { rows: [{ id: 7 }] };
  if (sql.includes('count(*) AS n')) return { rows: [{ n: '0' }] };
  if (sql.includes('INSERT INTO app.application_page_element')) return { rows: [{ id: 501 }] };
  if (sql.includes('SELECT config, data_source, ref_name, page_id, element_type')) {
    return {
      rows: [{ ...bestand, ref_name: 'liste', page_id: 7, element_type: 'table' }],
      rowCount: 1,
    };
  }
  return { rows: [] };
}

/** The config that the INSERT or UPDATE writes. */
function gespeichert(art: 'INSERT' | 'UPDATE'): Record<string, unknown> {
  const call = query.mock.calls.find(([sql]) =>
    String(sql).includes(`${art} ${art === 'INSERT' ? 'INTO ' : ''}app.application_page_element`)
  );
  expect(call, `kein ${art} auf application_page_element`).toBeDefined();
  return JSON.parse(String((call![1] as unknown[])[art === 'INSERT' ? 4 : 0])) as Record<
    string,
    unknown
  >;
}

const formatTypen = (config: Record<string, unknown>): Record<string, string | undefined> =>
  Object.fromEntries(
    (config['columns'] as Array<{ field: string; formatter?: { type: string } }>).map((c) => [
      c.field,
      c.formatter?.type,
    ])
  );

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: unknown) => antworte(String(sql)));
  loadCollectionSchema.mockReset();
  loadCollectionSchema.mockResolvedValue(AUFTRAEGE);
  bestand = {
    config: { columns: SPALTEN },
    data_source: { type: 'record', collection: 'auftraege' },
  };
});

describe('add_element: eine Tabelle trägt die Formate ihres Datenmodells', () => {
  it('speichert drei Formate und meldet die fehlenden Beschriftungen', async () => {
    const out = JSON.parse(
      (await addElement.handler(
        {
          pageId: 7,
          elementType: 'table',
          config: { columns: SPALTEN },
          dataSource: { type: 'record', collection: 'auftraege', limit: 50 },
        },
        ctx
      )) as string
    ) as Record<string, unknown>;

    expect(formatTypen(gespeichert('INSERT'))).toEqual({
      titel: undefined,
      status: 'badge',
      betrag: 'money',
      eingang_am: 'datetime',
    });
    expect(out['formatsFromDataModel']).toEqual({
      added: { status: 'badge', betrag: 'money', eingang_am: 'datetime' },
      notes: [expect.stringMatching(/^status: select values look like codes \(offen, in_arbeit/)],
    });
    expect(loadCollectionSchema).toHaveBeenCalledWith(expect.anything(), 203, 'auftraege');
  });

  it('lässt ein gesetztes Format stehen (Gut-Fall)', async () => {
    const eigene = { type: 'number', params: { precision: 0 } };
    await addElement.handler(
      {
        pageId: 7,
        elementType: 'table',
        config: { columns: [{ field: 'betrag', title: 'Betrag', formatter: eigene }] },
        dataSource: { type: 'record', collection: 'auftraege' },
      },
      ctx
    );
    const spalte = (gespeichert('INSERT')['columns'] as Array<Record<string, unknown>>)[0];
    expect(spalte).toEqual({ field: 'betrag', title: 'Betrag', formatter: eigene });
  });

  it('eine SQL-Quelle bekommt kein Format, aber einen Hinweis — und das Modell wird nicht gelesen', async () => {
    const out = JSON.parse(
      (await addElement.handler(
        {
          pageId: 7,
          elementType: 'table',
          config: { columns: [{ field: 'status', title: 'Status' }] },
          dataSource: { type: 'sql', query: 'SELECT a.status FROM auftraege a' },
        },
        ctx
      )) as string
    ) as Record<string, { notes?: string[] }>;
    expect(formatTypen(gespeichert('INSERT'))).toEqual({ status: undefined });
    expect(out['formatsFromDataModel']?.notes?.[0]).toMatch(/SQL source/);
    expect(loadCollectionSchema).not.toHaveBeenCalled();
  });

  it('auch eine SQL-Quelle mit Schreibziel bekommt kein Format — Spalten aus einem Join gehören nicht dazu', async () => {
    await addElement.handler(
      {
        pageId: 7,
        elementType: 'table',
        config: {
          columns: [{ field: 'status', title: 'Status' }],
          options: { editing: { targetCollection: 'auftraege' } },
        },
        dataSource: {
          type: 'sql',
          query: 'SELECT a.record_key, k.status FROM auftraege a JOIN kunden k ON true',
        },
      },
      ctx
    );
    expect(formatTypen(gespeichert('INSERT'))).toEqual({ status: undefined });
    expect(loadCollectionSchema).not.toHaveBeenCalled();
  });

  it('formatter: null beim Anlegen heißt „kein Format“ — nichts abgeleitet, kein null gespeichert', async () => {
    await addElement.handler(
      {
        pageId: 7,
        elementType: 'table',
        config: { columns: [{ field: 'betrag', title: 'Betrag', formatter: null }] },
        dataSource: { type: 'record', collection: 'auftraege' },
      },
      ctx
    );
    expect(gespeichert('INSERT')['columns']).toEqual([{ field: 'betrag', title: 'Betrag' }]);
  });

  it('eine Tabelle ohne Spalten bleibt unberührt', async () => {
    const out = JSON.parse(
      (await addElement.handler(
        {
          pageId: 7,
          elementType: 'table',
          config: {},
          dataSource: { type: 'record', collection: 'auftraege' },
        },
        ctx
      )) as string
    ) as Record<string, unknown>;
    expect(out['formatsFromDataModel']).toBeUndefined();
    expect(gespeichert('INSERT')).toEqual({});
  });

  it('ein nicht lesbares Datenmodell kippt das Anlegen nicht', async () => {
    loadCollectionSchema.mockRejectedValue(new Error('permission denied'));
    await addElement.handler(
      {
        pageId: 7,
        elementType: 'table',
        config: { columns: SPALTEN },
        dataSource: { type: 'record', collection: 'auftraege' },
      },
      ctx
    );
    expect(gespeichert('INSERT')).toEqual({ columns: SPALTEN });
  });
});

describe('update_element: Bestand bleibt, neue Spalten bekommen ihr Format', () => {
  it('ein unbeteiligtes update_element trägt an einer Bestands-Tabelle kein Format nach', async () => {
    const out = JSON.parse(
      (await updateElement.handler(
        { elementId: 900, config: { title: 'Aufträge', options: { pageSize: 10 } } },
        ctx
      )) as string
    ) as Record<string, unknown>;
    expect(formatTypen(gespeichert('UPDATE'))).toEqual({
      titel: undefined,
      status: undefined,
      betrag: undefined,
      eingang_am: undefined,
    });
    expect(out['formatsFromDataModel']).toBeUndefined();
  });

  it('auch nicht, wenn derselbe Aufruf die Spalten erneut schickt (umsortiert, umbenannt)', async () => {
    await updateElement.handler(
      {
        elementId: 900,
        config: { columns: [...SPALTEN].reverse().map((c) => ({ ...c, title: `${c.title}!` })) },
      },
      ctx
    );
    expect(Object.values(formatTypen(gespeichert('UPDATE')))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('eine erneut geschickte Spalte ohne formatter behält ihr Format (kein stiller Verlust)', async () => {
    // The first real run on the test stack: the assistant sent its columns plus a new one —
    // without the formats that had been added on creation. All four were gone afterwards.
    const geld = { type: 'money', params: { currency: 'EUR', precision: 2 } };
    bestand = {
      config: {
        columns: [
          { field: 'status', title: 'Status', formatter: { type: 'badge' } },
          { field: 'betrag', title: 'Betrag', formatter: geld, align: 'right' },
        ],
      },
      data_source: { type: 'record', collection: 'auftraege' },
    };
    const out = JSON.parse(
      (await updateElement.handler(
        {
          elementId: 900,
          config: {
            columns: [
              { field: 'status', title: 'Status' },
              { field: 'betrag', title: 'Betrag' },
              { field: 'eingang_am', title: 'Eingang' },
            ],
          },
        },
        ctx
      )) as string
    ) as Record<string, unknown>;
    const spalten = gespeichert('UPDATE')['columns'] as Array<Record<string, unknown>>;
    expect(spalten[0]).toEqual({ field: 'status', title: 'Status', formatter: { type: 'badge' } });
    expect(spalten[1]).toEqual({
      field: 'betrag',
      title: 'Betrag',
      formatter: geld,
      align: 'right',
    });
    expect(formatTypen(gespeichert('UPDATE'))['eingang_am']).toBe('datetime');
    expect(out['keptFormats']).toEqual(['status', 'betrag']);
    expect(out['formatsFromDataModel']).toEqual({ added: { eingang_am: 'datetime' } });
  });

  it('formatter: null entfernt ein Format — gespeichert ohne den Schlüssel', async () => {
    bestand = {
      config: { columns: [{ field: 'betrag', title: 'Betrag', formatter: { type: 'money' } }] },
      data_source: { type: 'record', collection: 'auftraege' },
    };
    const out = JSON.parse(
      (await updateElement.handler(
        {
          elementId: 900,
          config: { columns: [{ field: 'betrag', title: 'Betrag', formatter: null }] },
        },
        ctx
      )) as string
    ) as Record<string, unknown>;
    expect(gespeichert('UPDATE')['columns']).toEqual([{ field: 'betrag', title: 'Betrag' }]);
    expect(out['keptFormats']).toBeUndefined();
  });

  it('eine neu hinzugefügte Spalte bekommt ihr Format — die alten nicht', async () => {
    bestand = {
      config: { columns: SPALTEN.filter((c) => c.field !== 'betrag') },
      data_source: { type: 'record', collection: 'auftraege' },
    };
    const out = JSON.parse(
      (await updateElement.handler({ elementId: 900, config: { columns: SPALTEN } }, ctx)) as string
    ) as Record<string, unknown>;
    expect(formatTypen(gespeichert('UPDATE'))).toEqual({
      titel: undefined,
      status: undefined,
      betrag: 'money',
      eingang_am: undefined,
    });
    expect(out['formatsFromDataModel']).toEqual({ added: { betrag: 'money' } });
  });
});
