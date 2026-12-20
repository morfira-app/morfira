import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { alsMitglied } from './helpers/rolle.js';

/**
 * The mask is the permission, also at the side entrances (ADR 0166).
 *
 * Search, the selection list of a reference field and history read every table of the app, any
 * field or any old state, bypassing everything the pages show. What is checked is the view of an
 * ordinary viewer, namely whether the record query **runs** at all.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const searchMock = vi.fn();
vi.mock('../services/records/record-search.js', () => ({ searchRecords: searchMock }));
const historyMock = vi.fn();
vi.mock('../services/records/record-history.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getRecordHistory: historyMock,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'betrachter',
  displayName: 'Betrachter',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

interface Masken {
  suche?: Array<Record<string, unknown>>;
  historie?: Array<Record<string, unknown>>;
  /** References from the table schema: display field and the referencing table (ADR 0332). */
  referenzen?: Array<{ display: string | null; quelle: string }>;
  /** Tables that the pages show (one `record` source per table). */
  gezeigt?: string[];
}

function db(m: Masken) {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_user_role/.test(sql)) {
      return alsMitglied();
    }
    // Without a type restriction: all elements of the pages, one list per table shown, plus the search
    // and history elements (since ADR 0336 `elementeDerSeiten` narrows only afterwards).
    if (/FROM app\.application_page_element e/.test(sql) && !/element_type = ANY/.test(sql)) {
      const weitere = [
        ...(m.suche ?? []).map((config) => ({ typ: 'search', config })),
        ...(m.historie ?? []).map((config) => ({ typ: 'record-history', config })),
      ].map(({ typ, config }, i) => ({
        id: 200 + i,
        page_id: 1,
        element_type: typ,
        ref_name: null,
        config,
        data_source: null,
        sort_order: 50 + i,
        slug: 'start',
        meta: {},
      }));
      return Promise.resolve({
        rows: [
          ...weitere,
          ...(m.gezeigt ?? []).map((c, i) => ({
            id: 100 + i,
            page_id: 1,
            element_type: 'table',
            ref_name: null,
            config: {},
            data_source: { type: 'record', collection: c },
            sort_order: i,
            slug: 'start',
            meta: {},
          })),
        ],
      });
    }
    // The elements of the pages (`elementeDerSeiten`, ADR 0331), narrowed to one type.
    if (/element_type = ANY/.test(sql)) {
      const typ = (params[1] as string[])[0];
      const configs = typ === 'search' ? m.suche : typ === 'record-history' ? m.historie : [];
      return Promise.resolve({
        rows: (configs ?? []).map((config, i) => ({
          id: i + 1,
          page_id: 1,
          element_type: typ,
          ref_name: null,
          config,
          data_source: null,
          sort_order: i,
          slug: 'start',
          meta: {},
        })),
      });
    }
    if (/f->'reference'->>'display'/.test(sql)) {
      return Promise.resolve({ rows: m.referenzen ?? [] });
    }
    // Resolution of the collection table (ADR 0211); no reading of records yet.
    if (/JOIN app\.application_record_schema/.test(sql)) {
      return Promise.resolve({
        rows: [{ db_schema: 'personal', collection: params[1], fields: [], key_field: null }],
      });
    }
    // The actual record query of the selection list.
    if (/SELECT record_key/.test(sql))
      return Promise.resolve({ rows: [{ record_key: 'k1', label: 'x' }] });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const als = (req: request.Test) => req.set('Authorization', `Bearer ${token}`);
const auswahlGelesen = () => queryMock.mock.calls.some(([sql]) => /SELECT record_key/.test(sql));

beforeEach(() => {
  queryMock.mockReset();
  searchMock.mockReset().mockResolvedValue([]);
  historyMock.mockReset().mockResolvedValue([]);
});

describe('Suche', () => {
  it('sucht nicht, wenn kein Such-Element der App sie vorsieht', async () => {
    db({ suche: [] });
    const res = await als(request(app).get('/api/apps/3/search?q=%7B'));
    expect(res.status).toBe(403);
    expect(searchMock).not.toHaveBeenCalled();
  });

  it('sucht nur in den Tabellen, die ein Such-Element freigibt', async () => {
    db({ suche: [{ collections: 'kunden' }] });
    expect((await als(request(app).get('/api/apps/3/search?q=a&collections=gehalt'))).status).toBe(
      403
    );
    expect(searchMock).not.toHaveBeenCalled();

    await als(request(app).get('/api/apps/3/search?q=a'));
    expect(searchMock).toHaveBeenCalledWith(
      3,
      'a',
      expect.objectContaining({ collections: ['kunden'] })
    );
  });

  it('sucht überall, wenn ein Such-Element alle Tabellen freigibt', async () => {
    db({ suche: [{ collections: '' }] });
    const res = await als(request(app).get('/api/apps/3/search?q=a'));
    expect(res.status).toBe(200);
    expect(searchMock).toHaveBeenCalledTimes(1);
  });
});

describe('Auswahlliste eines Referenz-Felds', () => {
  it('liest kein Feld, das kein Referenz-Feld als Anzeige vorsieht', async () => {
    db({ referenzen: [{ display: 'name', quelle: 'zeiten' }], gezeigt: ['zeiten'] });
    const res = await als(request(app).get('/api/apps/3/records/mitarbeiter/options?display=iban'));
    expect(res.status).toBe(403);
    expect(auswahlGelesen()).toBe(false);
  });

  it('liefert die Auswahl für ein vorgesehenes Anzeigefeld', async () => {
    db({ referenzen: [{ display: 'name', quelle: 'zeiten' }], gezeigt: ['zeiten'] });
    const res = await als(request(app).get('/api/apps/3/records/mitarbeiter/options?display=name'));
    expect(res.status).toBe(200);
    expect(auswahlGelesen()).toBe(true);
  });

  it('ein Schema-Verweis zählt nur, wenn eine sichtbare Seite die verweisende Tabelle zeigt (ADR 0332)', async () => {
    db({ referenzen: [{ display: 'name', quelle: 'zeiten' }], gezeigt: ['kunden'] });
    const res = await als(request(app).get('/api/apps/3/records/mitarbeiter/options?display=name'));
    expect(res.status).toBe(403);
    expect(auswahlGelesen()).toBe(false);
  });

  it('liefert nichts für eine Tabelle, auf die kein Feld verweist', async () => {
    db({ referenzen: [] });
    const res = await als(request(app).get('/api/apps/3/records/gehalt/options'));
    expect(res.status).toBe(403);
    expect(auswahlGelesen()).toBe(false);
  });
});

describe('Historie', () => {
  it('zeigt keine alten Stände einer Tabelle ohne Historien-Element', async () => {
    db({ historie: [{ collection: 'kunden' }] });
    const res = await als(request(app).get('/api/apps/3/records/gehalt/k1/history'));
    expect(res.status).toBe(403);
    expect(historyMock).not.toHaveBeenCalled();
  });

  it('zeigt die Historie, die ein Element der App vorsieht', async () => {
    db({ historie: [{ collection: 'kunden' }] });
    const res = await als(request(app).get('/api/apps/3/records/kunden/k1/history'));
    expect(res.status).toBe(200);
    expect(historyMock).toHaveBeenCalledTimes(1);
  });
});
