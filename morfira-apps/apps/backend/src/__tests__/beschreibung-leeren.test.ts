import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * A description can be cleared again — for action, report and workflow.
 *
 * Until then each of the three editors did not send a cleared field at all
 * (`description || undefined`), the PUT skipped it as “not mentioned”, and the old text stayed
 * although saving reported success. The editors now always send the field; the
 * server turns empty text into `null` (`descriptionOrNull`), on create as on change. A PUT
 * without the field — such as activating from the list — still does not touch the description.
 */
const aufrufe: Array<{ text: string; values: unknown[] }> = [];
async function db(text: string, values: unknown[] = []) {
  aufrufe.push({ text, values });
  if (text.startsWith('SELECT updated_at FROM app.application_action')) {
    return { rows: [{ updated_at: new Date('2026-01-01T00:00:00.000Z') }], rowCount: 1 };
  }
  if (/^(UPDATE|INSERT INTO) app\.(workflow|application_action|application_report)\b/.test(text)) {
    return {
      rows: [
        {
          id: 5,
          app_id: 7,
          name: 'X',
          description: null,
          trigger_type: 'manual',
          trigger_config: {},
          config: { nodes: [], edges: [] },
          is_active: true,
        },
      ],
      rowCount: 1,
    };
  }
  if (text.includes('COALESCE(MAX(version)')) return { rows: [{ n: 1 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}
const queryMock = vi.fn(db);
const connectMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { descriptionOrNull } = await import('../routes/admin/shared.js');

const app = createApp();
const admin = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

beforeEach(() => {
  aufrufe.length = 0;
  queryMock.mockClear().mockImplementation(db);
  connectMock.mockResolvedValue({ query: vi.fn(db), release: vi.fn() });
});

/** The value that the write binds for the `description` column — `undefined` if it is missing. */
function gebunden(tabelle: string): { genannt: boolean; wert: unknown } {
  const schreiben = aufrufe.find(
    (a) =>
      a.text.startsWith(`UPDATE app.${tabelle} SET`) ||
      a.text.startsWith(`INSERT INTO app.${tabelle} `)
  );
  expect(schreiben, `kein Schreiben auf app.${tabelle}`).toBeDefined();
  const { text, values } = schreiben!;
  if (text.startsWith('INSERT')) {
    const spalten = text
      .slice(text.indexOf('(') + 1, text.indexOf(')'))
      .split(',')
      .map((s) => s.trim());
    return { genannt: true, wert: values[spalten.indexOf('description')] };
  }
  const treffer = /description = \$(\d+)/.exec(text);
  return treffer
    ? { genannt: true, wert: values[Number(treffer[1]) - 1] }
    : { genannt: false, wert: undefined };
}

const leer = { nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }], edges: [] };
const ZIELE = [
  {
    was: 'Workflow',
    tabelle: 'workflow',
    put: '/api/admin/workflows/5',
    post: '/api/admin/workflows',
    neu: { name: 'N', config: leer },
  },
  {
    was: 'Aktion',
    tabelle: 'application_action',
    put: '/api/admin/actions/5',
    post: '/api/admin/apps/7/actions',
    neu: { name: 'N', config: leer },
  },
  {
    was: 'Bericht',
    tabelle: 'application_report',
    put: '/api/admin/reports/5',
    post: '/api/admin/apps/7/reports',
    neu: { name: 'N', config: { blocks: [] } },
  },
] as const;

describe('descriptionOrNull', () => {
  it('leer, nur Leerraum und fehlend werden null; Text bleibt, wie er ist', () => {
    expect(descriptionOrNull('')).toBeNull();
    expect(descriptionOrNull('  \n ')).toBeNull();
    expect(descriptionOrNull(undefined)).toBeNull();
    expect(descriptionOrNull(' Mahnlauf am Montag ')).toBe(' Mahnlauf am Montag ');
  });
});

describe('Eine Beschreibung lässt sich leeren', () => {
  for (const z of ZIELE) {
    it(`${z.was}: PUT mit leerer Beschreibung schreibt null`, async () => {
      const res = await request(app)
        .put(z.put)
        .set('Authorization', `Bearer ${admin}`)
        .send({ name: 'X', description: '' });
      expect(res.status).toBe(200);
      expect(gebunden(z.tabelle)).toEqual({ genannt: true, wert: null });
    });

    it(`${z.was}: PUT mit Text schreibt den Text`, async () => {
      const res = await request(app)
        .put(z.put)
        .set('Authorization', `Bearer ${admin}`)
        .send({ description: 'Mahnlauf' });
      expect(res.status).toBe(200);
      expect(gebunden(z.tabelle)).toEqual({ genannt: true, wert: 'Mahnlauf' });
    });

    it(`${z.was}: PUT ohne das Feld fasst die Beschreibung nicht an`, async () => {
      const res = await request(app)
        .put(z.put)
        .set('Authorization', `Bearer ${admin}`)
        .send({ isActive: false });
      expect(res.status).toBe(200);
      expect(gebunden(z.tabelle).genannt).toBe(false);
    });

    it(`${z.was}: POST mit leerer Beschreibung legt null an`, async () => {
      const res = await request(app)
        .post(z.post)
        .set('Authorization', `Bearer ${admin}`)
        .send({ ...z.neu, description: '' });
      expect(res.status).toBe(201);
      expect(gebunden(z.tabelle)).toEqual({ genannt: true, wert: null });
    });
  }
});
