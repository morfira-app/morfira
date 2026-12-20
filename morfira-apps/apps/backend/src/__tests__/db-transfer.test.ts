import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * GUARD for the takeover from an external database (ADR 0233). The value traps come from spike V5
 * on real drivers (MariaDB 11, Postgres 16): `DATE` arrives as a `Date` at local midnight (via
 * `toISOString()` in Berlin the previous day), `decimal`/`numeric` as text, `tinyint(1)` as 0/1,
 * JSON as an object. The test environment showed the whole path against both databases.
 */

const poolQuery = vi.fn(
  async (_sql: string, _params?: unknown[]): Promise<{ rows: unknown[]; rowCount: number }> => ({
    rows: [],
    rowCount: 0,
  })
);
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const queryConnectorMock = vi.fn();
vi.mock('../services/connectors/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/connectors/index.js')>()),
  queryConnector: queryConnectorMock,
}));

const {
  fieldTypeOf,
  fieldTypeFromValues,
  fieldNameOf,
  transferValue,
  proposeSchema,
  suggestMapping,
  mapRows,
  MAX_TRANSFER_ROWS,
} = await import('../services/db-transfer.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

beforeEach(() => {
  queryConnectorMock.mockReset();
  poolQuery
    .mockReset()
    .mockImplementation(async (sql: string) =>
      sql.includes('FROM app.application_connector')
        ? { rows: [{ id: 9, name: 'ERP', type: 'mariadb', dialect: null }], rowCount: 1 }
        : { rows: [], rowCount: 0 }
    );
});

describe('Typen der Quelle', () => {
  it.each([
    ['int', 'number'],
    ['DECIMAL', 'number'],
    ['double precision', 'number'],
    ['tinyint', 'number'],
    ['bit', 'boolean'],
    ['boolean', 'boolean'],
    ['date', 'date'],
    ['datetime2', 'datetime'],
    ['timestamp with time zone', 'datetime'],
    ['varchar', 'text'],
    ['jsonb', 'text'],
    ['uuid', 'text'],
  ])('%s → %s', (dataType, expected) => {
    expect(fieldTypeOf(dataType)).toBe(expected);
  });

  it('ohne Katalog aus den Werten: Datum ohne Uhrzeit ist ein Datum', () => {
    expect(fieldTypeFromValues([new Date(2019, 2, 8), null])).toBe('date');
    expect(fieldTypeFromValues([new Date(2019, 2, 8, 14, 30)])).toBe('datetime');
    expect(fieldTypeFromValues([1, 2.5])).toBe('number');
    expect(fieldTypeFromValues([true, false])).toBe('boolean');
    expect(fieldTypeFromValues(['a', 1])).toBe('text');
    expect(fieldTypeFromValues([null])).toBe('text');
  });
});

describe('Feldnamen nach der Feldregel', () => {
  it('Leerzeichen, Großschreibung, Umlaute, Ziffer vorn, Doppelte, record_key', () => {
    const taken = new Set<string>();
    expect(fieldNameOf('Firmen Name', taken)).toBe('firmen_name');
    expect(fieldNameOf('KundenNr', taken)).toBe('kundennr');
    expect(fieldNameOf('Größe (m²)', taken)).toBe('groesse_m2');
    expect(fieldNameOf('2019', taken)).toBe('f_2019');
    expect(fieldNameOf('firmen-name', taken)).toBe('firmen_name_2');
    expect(fieldNameOf('record_key', taken)).toBe('record_key_2');
    expect(fieldNameOf('!!!', taken)).toBe('feld');
  });
});

describe('Werte der Treiber (Spike V5)', () => {
  it('DATE um lokale Mitternacht bleibt derselbe Tag', () => {
    expect(transferValue(new Date(2019, 2, 8), 'date')).toBe('2019-03-08');
  });
  it('Zeitpunkt als ISO, JSON-Objekt als Text, Buffer als Base64, bigint als Text', () => {
    expect(transferValue(new Date('2026-10-01T12:30:00Z'), 'datetime')).toBe(
      '2026-10-01T12:30:00.000Z'
    );
    expect(transferValue({ x: 1 }, 'text')).toBe('{"x":1}');
    expect(transferValue(Buffer.from('hi'), 'text')).toBe('aGk=');
    expect(transferValue(9007199254740993n, 'number')).toBe('9007199254740993');
    expect(transferValue(5, 'text')).toBe('5');
    expect(transferValue(null, 'number')).toBeNull();
  });
});

describe('Datenmodell und Zuordnung', () => {
  const cols = [
    { column: 'KundenNr', sourceType: 'int', fieldType: 'number' as const },
    { column: 'Firmen Name', sourceType: 'varchar', fieldType: 'text' as const },
    { column: 'Seit', sourceType: 'date', fieldType: 'date' as const },
  ];

  it('schlägt je Spalte ein Feld vor — mit der Spalte als Bezeichnung, wo der Name abweicht', () => {
    const p = proposeSchema(cols);
    expect(p.schema.fields).toEqual([
      { name: 'kundennr', type: 'number', label: 'KundenNr' },
      { name: 'firmen_name', type: 'text', label: 'Firmen Name' },
      { name: 'seit', type: 'date', label: 'Seit' },
    ]);
    // Without rows every column is unburdened — the name decides.
    expect(p.keyColumn).toBe('KundenNr');
  });

  it('schlägt keinen Schlüssel mit Lücken oder Doppelten vor (Prüfumgebung: id mit leerer Zeile)', () => {
    const c = [
      { column: 'id', sourceType: 'uuid', fieldType: 'text' as const },
      { column: 'kunden_nr', sourceType: 'int', fieldType: 'number' as const },
    ];
    const luecke = [
      { id: 'a', kunden_nr: 1 },
      { id: null, kunden_nr: 2 },
    ];
    expect(proposeSchema(c, luecke).keyColumn).toBe('kunden_nr');
    const doppelt = [
      { id: 'a', kunden_nr: 1 },
      { id: 'b', kunden_nr: 1 },
    ];
    expect(proposeSchema(c, doppelt).keyColumn).toBe('id');
    const keiner = [
      { id: null, kunden_nr: 1 },
      { id: 'b', kunden_nr: 1 },
    ];
    expect(proposeSchema(c, keiner).keyColumn).toBeNull();
  });

  it('bestehende Tabelle: über Namen oder Bezeichnung', () => {
    const m = suggestMapping(cols, [
      { name: 'kundennr', type: 'number' },
      { name: 'firma', type: 'text', label: 'Firmen Name' },
    ]);
    expect(m).toEqual([
      { column: 'KundenNr', field: 'kundennr' },
      { column: 'Firmen Name', field: 'firma' },
    ]);
  });

  it('zählt, was die Feldprüfung abweisen würde, und setzt den Schlüssel', () => {
    const { schema, mapping } = proposeSchema(cols);
    const out = mapRows(
      [
        { KundenNr: 1, 'Firmen Name': 'Müller', Seit: new Date(2019, 2, 8) },
        { KundenNr: 2, 'Firmen Name': 'Schmidt', Seit: 'kein Datum' },
      ],
      mapping,
      schema,
      'KundenNr'
    );
    expect(out.records[0]).toEqual({
      recordKey: '1',
      data: { kundennr: 1, firmen_name: 'Müller', seit: '2019-03-08' },
    });
    expect(out.issues).toEqual([
      { field: 'seit', column: 'Seit', kind: 'invalid', count: 1, example: 'kein Datum' },
    ]);
    // int8 as text: as a number digits would be lost — reported, not silently rounded.
    const gross = mapRows([{ KundenNr: '9007199254740993' }], mapping, schema, undefined);
    expect(gross.issues).toEqual([
      {
        field: 'kundennr',
        column: 'KundenNr',
        kind: 'precision',
        count: 1,
        example: '9007199254740993',
      },
    ]);
    expect(out.withoutKey).toBe(0);
    const ohne = mapRows(
      [{ KundenNr: null }, { KundenNr: 3 }, { KundenNr: 3 }],
      mapping,
      schema,
      'KundenNr'
    );
    expect(ohne.withoutKey).toBe(1);
    expect(ohne.duplicateKeys).toBe(1);
  });
});

describe('POST /api/admin/apps/:appId/db/transfer/preview', () => {
  it('zu viele Zeilen: Abbruch nach der Zählung, vor dem Laden', async () => {
    queryConnectorMock.mockImplementation(async (_a: unknown, _c: unknown, sql: string) =>
      sql.startsWith('SELECT count(*)') ? [{ n: MAX_TRANSFER_ROWS + 1 }] : []
    );
    const res = await request(app)
      .post('/api/admin/apps/1/db/transfer/preview')
      .set('Authorization', `Bearer ${token}`)
      .send({ connectorId: 9, source: { kind: 'table', name: 'kunden' } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TOO_LARGE');
    expect(queryConnectorMock).toHaveBeenCalledTimes(1);
    // MariaDB quotes with backticks.
    expect(String(queryConnectorMock.mock.calls[0]?.[2])).toContain('SELECT * FROM `kunden`');
  });
});
