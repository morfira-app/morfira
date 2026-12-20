import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Permissions overview, setting page permission, hints (ADR 0333) — the pure parts and the two
 * write paths: the app manager's route and the admin assistant's tool.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { seitenRechte, rechteHinweise, setzeSeitenRecht } =
  await import('../services/seitenrecht/rechte.js');
const { RECHTE_TOOLS } = await import('../services/ai/tools-rechte.js');

const zeile = (
  id: number,
  slug: string,
  parent_id: number | null,
  meta: object,
  is_active = true
) => ({
  id,
  slug,
  parent_id,
  sort_order: id,
  is_active,
  meta: { title: slug.toUpperCase(), ...meta },
});
const ZEILEN = [
  zeile(1, 'baustelle', null, {}),
  zeile(2, 'stammdaten', null, { roles: ['meister', 'buero'] }),
  zeile(3, 'material', 2, {}),
  zeile(4, 'mitarbeiter', 2, { roles: ['meister'] }),
  zeile(5, 'archiv', null, { roles: ['azubi'] }),
  zeile(6, 'alt', null, {}, false),
];
const rolle = (name: string, level: 'viewer' | 'editor' | 'admin', extra: object = {}) => ({
  name,
  level,
  builtin: ['viewer', 'editor', 'admin'].includes(name),
  startPage: null as string | null,
  members: [] as string[],
  ...extra,
});

describe('seitenRechte', () => {
  it('eigene Angabe, wirksame Rollen und Herkunft der geerbten', () => {
    const s = Object.fromEntries(seitenRechte(ZEILEN).map((x) => [x.slug, x]));
    expect(s['baustelle']).toMatchObject({ roles: [], wirksam: null, geerbtVon: null });
    expect(s['material']).toMatchObject({
      roles: [],
      wirksam: ['meister', 'buero'],
      geerbtVon: 'stammdaten',
    });
    expect(s['mitarbeiter']).toMatchObject({ roles: ['meister'], geerbtVon: null });
    expect(s['material']!.title).toBe('MATERIAL');
  });
});

describe('rechteHinweise', () => {
  const ROLLEN = [
    rolle('viewer', 'viewer'),
    rolle('admin', 'admin'),
    rolle('meister', 'admin', { members: ['meister'] }),
    rolle('buero', 'editor', { members: ['buero'], startPage: 'mitarbeiter' }),
    rolle('geselle', 'editor', { members: ['geselle'], startPage: 'gibtsnicht' }),
  ];

  it('nennt offene Seiten, unbekannte und überflüssige Rollen, verwaiste Rechte und Startseiten', () => {
    const h = rechteHinweise(ROLLEN, seitenRechte(ZEILEN));
    expect(h).toEqual(
      expect.arrayContaining([
        { code: 'seite-ohne-recht', severity: 'info', page: 'baustelle' },
        { code: 'unbekannte-rolle', severity: 'warning', page: 'archiv', roles: ['azubi'] },
        { code: 'verwalter-rolle', severity: 'info', page: 'stammdaten', roles: ['meister'] },
        { code: 'niemand-mit-rolle', severity: 'info', page: 'archiv', roles: ['azubi'] },
        { code: 'startseite-fehlt', severity: 'warning', role: 'geselle', page: 'gibtsnicht' },
        { code: 'startseite-unsichtbar', severity: 'warning', role: 'buero', page: 'mitarbeiter' },
      ])
    );
    // Inactive pages are not in it, the inherited subpage is not listed as “open” either.
    expect(h.some((x) => x.page === 'alt' || x.page === 'material')).toBe(false);
  });

  it('eine Verwalter-Rolle allein ist kein „überflüssig“ — sie heißt „nur Verwalter“', () => {
    const h = rechteHinweise(ROLLEN, seitenRechte(ZEILEN));
    // `mitarbeiter` names only `meister`: without the value the page would inherit “meister, buero”.
    expect(h.some((x) => x.code === 'verwalter-rolle' && x.page === 'mitarbeiter')).toBe(false);
  });

  it('ohne eigene Fachrollen ist eine offene Seite kein Hinweis (E5a)', () => {
    const h = rechteHinweise(
      [rolle('viewer', 'viewer'), rolle('admin', 'admin')],
      seitenRechte(ZEILEN)
    );
    expect(h.some((x) => x.code === 'seite-ohne-recht')).toBe(false);
  });
});

function db() {
  queryMock.mockImplementation(async (sql: string) => {
    if (/SELECT slug, meta FROM app\.application_page WHERE id/.test(sql)) {
      return { rows: [{ slug: 'rechnungen', meta: { title: 'R', roles: ['buero'] } }] };
    }
    if (/SELECT id FROM app\.application_page WHERE app_id = \$1 AND slug/.test(sql)) {
      return { rows: [{ id: 7 }] };
    }
    if (/FROM app\.app_role r/.test(sql)) {
      return {
        rows: ['viewer', 'editor', 'admin', 'buero', 'geselle'].map((name, i) => ({
          id: i + 1,
          name,
          label: null,
          level: name === 'admin' ? 'admin' : 'editor',
          builtin: ['viewer', 'editor', 'admin'].includes(name),
          start_page: null,
          members: [],
        })),
      };
    }
    return { rows: [] };
  });
}

beforeEach(() => {
  queryMock.mockReset();
  db();
});

describe('setzeSeitenRecht', () => {
  it('setzt die Liste ohne Doppel und meldet vorher/nachher', async () => {
    const r = await setzeSeitenRecht(3, 7, ['buero', 'geselle', 'geselle']);
    expect(r).toEqual({ slug: 'rechnungen', vorher: ['buero'], nachher: ['buero', 'geselle'] });
    const update = queryMock.mock.calls.find(([sql]) => String(sql).includes('UPDATE'));
    expect(String(update![0])).toContain("jsonb_set(COALESCE(meta, '{}'::jsonb), '{roles}'");
    expect(update![1]).toEqual([7, 3, JSON.stringify(['buero', 'geselle'])]);
  });

  it('eine leere Liste nimmt die eigene Angabe weg', async () => {
    await setzeSeitenRecht(3, 7, []);
    const update = queryMock.mock.calls.find(([sql]) => String(sql).includes('UPDATE'));
    expect(String(update![0])).toContain("- 'roles'");
  });

  it('eine unbekannte Fachrolle ist ein Fehler, kein stilles Sperren', async () => {
    await expect(setzeSeitenRecht(3, 7, ['azubi'])).rejects.toMatchObject({ statusCode: 400 });
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes('UPDATE'))).toBe(false);
  });
});

describe('Werkzeug set_page_roles', () => {
  const werkzeug = (name: string) => RECHTE_TOOLS.find((t) => t.definition.name === name)!;
  const ctx = { appId: 3, username: 'verwalterin', runId: 9 } as never;

  it('setzt das Seitenrecht über den Kürzel und protokolliert es', async () => {
    const out = JSON.parse(
      await werkzeug('set_page_roles').handler({ page: 'rechnungen', roles: ['geselle'] }, ctx)
    );
    expect(out).toEqual({ page: 'rechnungen', roles: ['geselle'], before: { roles: ['buero'] } });
    const audit = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO app.audit_log')
    );
    expect(audit).toBeTruthy();
  });

  it('save_role lehnt eine neue Rolle ohne Stufe ab', async () => {
    await expect(werkzeug('save_role').handler({ name: 'azubi' }, ctx)).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});
