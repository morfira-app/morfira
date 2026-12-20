import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The card names the record a reference parameter means (ADR 0606): `K-1004` alone says little to
 * the human who decides, “Familie Nowak” is what they asked for. The list of waiting proposals
 * carries the display values next to the frozen keys — read when the list is shown, for the
 * contracts of the actions this human may approve. The read itself runs against Postgres in
 * `verweis-parameter-pg.test.ts`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));

const ANFRAGE = {
  id: 14,
  name: 'Anfrage aufnehmen',
  risk: { level: 'autonomous', reasons: [] },
  params: [
    {
      key: 'kunde',
      type: 'text',
      required: true,
      reference: { collection: 'kunden', display: 'name' },
    },
    { key: 'titel', type: 'text', required: true },
  ],
  paramsUsed: ['kunde', 'titel'],
};
const STORNO = {
  id: 12,
  name: 'Rechnung stornieren',
  risk: { level: 'confirm', reasons: [] },
  params: [{ key: 're_nr', type: 'text', required: true }],
  paramsUsed: ['re_nr'],
};
vi.mock('../services/assistant/aktionen.js', async (orig) => ({
  ...(await orig<typeof import('../services/assistant/aktionen.js')>()),
  anwenderAktionen: vi.fn(async () => ({ ausfuehrbar: [ANFRAGE, STORNO], nurUeberDieSeite: [] })),
}));

const anzeigenMock = vi.fn();
vi.mock('../services/actions/verweis-parameter.js', async (orig) => ({
  ...(await orig<typeof import('../services/actions/verweis-parameter.js')>()),
  verweisAnzeigen: anzeigenMock,
}));

const { offeneVorlagen } = await import('../services/vorlagen.js');

const zeile = (over: Record<string, unknown>) => ({
  id: 9,
  app_id: 5,
  action_id: 14,
  aktion_name: 'Anfrage aufnehmen',
  params: { kunde: 'K-1004', titel: 'Dachrinne' },
  begruendung: null,
  vorgelegt_von: 'assistent:alice',
  zugang_verantwortlich: 'alice',
  stand: 'wartet',
  erstellt_am: new Date('2026-12-13T10:00:00Z'),
  laeuft_ab_am: new Date('2026-12-16T10:00:00Z'),
  entschieden_von: null,
  entschieden_am: null,
  kommentar: null,
  lauf_id: null,
  ergebnis: null,
  fuer_person: 'alice',
  ...over,
});
const alice = { username: 'alice', isAdmin: false };
let zeilen: Array<Record<string, unknown>> = [];

beforeEach(() => {
  anzeigenMock.mockReset();
  queryMock
    .mockReset()
    .mockImplementation(async (sql: string) =>
      sql.includes('FROM app.aktion_vorlage') && sql.includes('SELECT')
        ? { rows: zeilen, rowCount: zeilen.length }
        : { rows: [], rowCount: 0 }
    );
});

describe('Anzeigewert der Verweise in der Liste der Vorlagen (ADR 0606)', () => {
  it('die Vorlage trägt den Namen des Datensatzes neben dem eingefrorenen Schlüssel', async () => {
    zeilen = [
      zeile({}),
      zeile({ id: 10, action_id: 12, aktion_name: 'Rechnung stornieren', params: { re_nr: 'R1' } }),
    ];
    anzeigenMock.mockResolvedValue([{ kunde: 'Familie Nowak' }, {}]);
    const liste = await offeneVorlagen(5, alice);
    expect(anzeigenMock).toHaveBeenCalledWith(5, [
      { contract: ANFRAGE.params, params: { kunde: 'K-1004', titel: 'Dachrinne' } },
      { contract: STORNO.params, params: { re_nr: 'R1' } },
    ]);
    expect(liste[0]).toMatchObject({ id: 9, params: { kunde: 'K-1004' } });
    expect(liste[0]!.verweise).toEqual({ kunde: 'Familie Nowak' });
    // A proposal without a reference stays as it was.
    expect(liste[1]).not.toHaveProperty('verweise');
  });

  it('ohne Verweis im Vertrag wird nichts gelesen', async () => {
    zeilen = [
      zeile({ id: 10, action_id: 12, aktion_name: 'Rechnung stornieren', params: { re_nr: 'R1' } }),
    ];
    const liste = await offeneVorlagen(5, alice);
    expect(anzeigenMock).not.toHaveBeenCalled();
    expect(liste).toHaveLength(1);
    expect(liste[0]).not.toHaveProperty('verweise');
  });
});
