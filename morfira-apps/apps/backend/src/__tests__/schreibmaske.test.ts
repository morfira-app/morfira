import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Write mask (ADR 0332, E4a): the record route writes only what an element of a visible page
 * offers — separated by kind (create / change / delete). First the derivation from the
 * element configurations, then the route with “does the record already exist?”.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const writeRecord = vi.fn().mockResolvedValue({ recordKey: 'k1', created: false });
vi.mock('../services/records/record-store.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  writeRecord: (...a: unknown[]) => writeRecord(...a),
}));
vi.mock('../services/records/collection-table.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveCollectionTable: vi.fn().mockResolvedValue({ ident: 'app_dach.zeiten', schema: {} }),
}));

const { tabellenAngebot } = await import('../services/seitenrecht/tabellen.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const el = (elementType: string, config: object, dataSource: object | null = null) => ({
  id: 1,
  pageId: 1,
  pageSlug: 's',
  pageTitle: 'S',
  elementType,
  refName: null,
  config: config as Record<string, unknown>,
  dataSource: dataSource as Record<string, unknown> | null,
});
const liste = (s: Set<string>) => [...s].sort();

describe('tabellenAngebot — was die Elemente anbieten', () => {
  it('Formular ohne eigene Aktion: anlegen und ändern; löschen nur mit allowDelete', () => {
    const a = tabellenAngebot([
      el('record-form', { collection: 'zeiten' }),
      el('record-form', { collection: 'kunden', allowDelete: true }),
      el('record-form', { collection: 'rechnungen', submitActionId: 4 }),
    ]);
    expect(liste(a.anlegen)).toEqual(['kunden', 'zeiten']);
    expect(liste(a.aendern)).toEqual(['kunden', 'zeiten']);
    expect(liste(a.loeschen)).toEqual(['kunden']);
    // With its own action the action writes — the table is only displayed.
    expect(liste(a.gezeigt)).toEqual(['kunden', 'rechnungen', 'zeiten']);
  });

  it('Tabelle: Standard-Aktionen nach Art, in jeder Tiefe der Konfiguration', () => {
    const a = tabellenAngebot([
      el(
        'table',
        {
          options: {
            editing: { saveBuiltin: 'record_save_cell', addRow: { builtin: 'record_create' } },
            rowActions: [{ builtin: 'record_delete' }, { actionId: 9 }],
          },
        },
        { type: 'record', collection: 'material' }
      ),
      el(
        'table',
        { options: { rowActions: [{ builtin: 'record_duplicate' }] } },
        {
          type: 'record',
          collection: 'geraete',
        }
      ),
      el('table', {}, { type: 'record', collection: 'lesen' }),
    ]);
    expect(liste(a.anlegen)).toEqual(['geraete', 'material']);
    expect(liste(a.aendern)).toEqual(['material']);
    expect(liste(a.loeschen)).toEqual(['material']);
    expect(a.gezeigt.has('lesen')).toBe(true);
    expect(a.aendern.has('lesen')).toBe(false);
  });

  it('Tabelle über SQL schreibt in ihre Zieltabelle (ADR 0228)', () => {
    const a = tabellenAngebot([
      el(
        'table',
        {
          options: { editing: { targetCollection: 'auftraege', saveBuiltin: 'record_save_cell' } },
        },
        { type: 'sql', query: 'SELECT 1' }
      ),
    ]);
    expect(liste(a.aendern)).toEqual(['auftraege']);
  });

  it('Kalender ändert nur, und nur wenn er ziehbar ist', () => {
    expect(
      liste(
        tabellenAngebot([
          el('calendar', { editable: true }, { type: 'record', collection: 'einsaetze' }),
        ]).aendern
      )
    ).toEqual(['einsaetze']);
    const nur = tabellenAngebot([el('calendar', {}, { type: 'record', collection: 'einsaetze' })]);
    expect(nur.aendern.size + nur.anlegen.size + nur.loeschen.size).toBe(0);
  });

  it('Uploads: file-upload, und knowledge nur mit Aufnahme-Aktion', () => {
    expect(tabellenAngebot([el('file-upload', {})]).uploads).toBe(true);
    expect(tabellenAngebot([el('knowledge', { uploadActionId: 3 })]).uploads).toBe(true);
    expect(tabellenAngebot([el('knowledge', {})]).uploads).toBe(false);
  });
});

describe('POST /records — die Art folgt aus dem Bestand', () => {
  const app = createApp();
  const token = signToken({
    userId: 3,
    username: 'geselle',
    displayName: 'Geselle',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
  });

  /** The page offers only a create form for `zeiten`; `vorhanden` = does k1 already exist? */
  function db(vorhanden: boolean) {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('application_user_role')) return { rows: [{ total: '1', role: 'editor' }] };
      if (/FROM app\.application_page_element e/.test(sql)) {
        return {
          rows: [
            {
              id: 5,
              page_id: 1,
              element_type: 'table',
              ref_name: 'buchen',
              config: { options: { editing: { addRow: { builtin: 'record_create' } } } },
              data_source: { type: 'record', collection: 'zeiten' },
              sort_order: 0,
              slug: 'baustelle',
              meta: {},
            },
          ],
        };
      }
      if (/SELECT 1 FROM app_dach\.zeiten WHERE record_key/.test(sql)) {
        return { rows: vorhanden ? [{ '?column?': 1 }] : [] };
      }
      return { rows: [] };
    });
  }
  const schreibe = (koerper: object) =>
    request(app)
      .post('/api/apps/3/records/zeiten')
      .set('Authorization', `Bearer ${token}`)
      .send(koerper);

  beforeEach(() => {
    queryMock.mockReset();
    writeRecord.mockClear();
  });

  it('ein neuer Datensatz geht über das Anlege-Formular', async () => {
    db(false);
    expect((await schreibe({ data: { stunden: 8 } })).status).toBe(200);
    expect(writeRecord).toHaveBeenCalled();
  });

  it('einen vorhandenen Datensatz ändert die Seite nicht — 403', async () => {
    db(true);
    const res = await schreibe({ recordKey: 'k1', data: { stunden: 1 } });
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('Changing records in "zeiten"');
    expect(res.body.messageKey).toBe('serverErrors.tabellen.writeNoPageChange');
    expect(writeRecord).not.toHaveBeenCalled();
  });

  it('ein recordKey, den es nicht gibt, ist ein Anlegen (Upsert) — erlaubt', async () => {
    db(false);
    expect((await schreibe({ recordKey: 'neu-1', data: { stunden: 2 } })).status).toBe(200);
  });

  it('löschen bietet die Seite nicht an — 403', async () => {
    db(true);
    const res = await request(app)
      .delete('/api/apps/3/records/zeiten/k1')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('Deleting records in "zeiten"');
  });
});
