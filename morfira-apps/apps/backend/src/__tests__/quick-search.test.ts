import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Quick search of the command palette. The core is **not** finding, but not-finding:
 * a search that shows hits from apps the user may not open betrays names of
 * pages and flows — the same class of error that the audit describes as S-06.
 *
 * Four lines are held here:
 * - Pages only from apps the user may open at least as `viewer`.
 * - Actions/workflows only for administrators (build artifacts).
 * - Hidden pages (`showInMenu: false`) never show up — they are deliberately reachable only by link,
 *   the palette would otherwise be a back door around that.
 * - Below two characters nothing is searched at all.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { quickSearch } = await import('../services/quick-search.js');

const APPS = [
  { id: 1, slug: 'kontakte', name: 'Kontaktverwaltung' },
  { id: 2, slug: 'geheim', name: 'Kontingentplanung' },
];

/** An answer router over the service's four queries (independent of order). */
function db(opts: {
  roles?: { app_id: number; username: string; role: string }[];
  pages?: { app_id: number; slug: string; title: unknown }[];
  actions?: { id: number; app_id: number; name: string }[];
  workflows?: { id: number; name: string }[];
}) {
  queryMock.mockImplementation(async (sql: string) => {
    const text = String(sql);
    if (text.includes('FROM app.application WHERE is_active')) return { rows: APPS };
    if (text.includes('application_user_role')) return { rows: opts.roles ?? [] };
    if (text.includes('application_page')) return { rows: opts.pages ?? [] };
    if (text.includes('application_action')) return { rows: opts.actions ?? [] };
    if (text.includes('app.workflow')) return { rows: opts.workflows ?? [] };
    return { rows: [] };
  });
}

const ADMIN = { isAdmin: true, username: 'admin' };
const USER = { isAdmin: false, username: 'nutzer' };

beforeEach(() => queryMock.mockReset());

describe('quickSearch', () => {
  it('returns nothing for a query below two characters', async () => {
    db({});
    expect(await quickSearch('k', ADMIN)).toEqual([]);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('finds apps by name', async () => {
    db({});
    const hits = await quickSearch('Kontaktver', ADMIN);
    expect(hits).toContainEqual({ kind: 'app', title: 'Kontaktverwaltung', href: '/kontakte' });
  });

  it('matches fuzzily, not just by substring', async () => {
    db({});
    const hits = await quickSearch('kvw', ADMIN);
    expect(hits.some((h) => h.title === 'Kontaktverwaltung')).toBe(true);
  });

  it('finds a translated page title in any language and shows it in the searcher’s', async () => {
    const title = { $i18n: { de: 'Kunden', en: 'Customers' } };
    db({ pages: [{ app_id: 1, slug: 'kunden', title }] });
    const hits = await quickSearch('Kunden', ADMIN, 'en');
    expect(hits).toContainEqual({
      kind: 'page',
      title: 'Customers',
      context: 'Kontaktverwaltung',
      href: '/kontakte/kunden',
    });
    expect((await quickSearch('Customers', ADMIN, 'de')).map((h) => h.title)).toContain('Kunden');
  });

  it('returns pages with their app as context', async () => {
    db({ pages: [{ app_id: 1, slug: 'liste', title: 'Kontakte' }] });
    const hits = await quickSearch('Kontakte', ADMIN);
    expect(hits).toContainEqual({
      kind: 'page',
      title: 'Kontakte',
      context: 'Kontaktverwaltung',
      href: '/kontakte/liste',
    });
  });

  it('hides pages of apps the user may not open (RBAC configured, no assignment)', async () => {
    db({
      // App 2 has assignments, but none for this user ⇒ fail closed.
      roles: [{ app_id: 2, username: 'jemand-anderes', role: 'viewer' }],
      pages: [{ app_id: 2, slug: 'plan', title: 'Kontingente' }],
    });
    const hits = await quickSearch('Kontingent', USER);
    expect(hits.some((h) => h.kind === 'page')).toBe(false);
    // The app itself must not show up either.
    expect(hits.some((h) => h.kind === 'app' && h.title === 'Kontingentplanung')).toBe(false);
  });

  it('shows pages of apps the user is assigned to', async () => {
    db({
      roles: [{ app_id: 2, username: 'nutzer', role: 'viewer' }],
      pages: [{ app_id: 2, slug: 'plan', title: 'Kontingente' }],
    });
    const hits = await quickSearch('Kontingente', USER);
    expect(hits.some((h) => h.kind === 'page' && h.href === '/geheim/plan')).toBe(true);
  });

  it('hides apps without any role assignment from a non-admin (ADR 0299)', async () => {
    db({ roles: [], pages: [{ app_id: 1, slug: 'liste', title: 'Kontakte' }] });
    const hits = await quickSearch('Kontakte', USER);
    expect(hits).toEqual([]);
  });

  it('never returns actions or workflows to a non-admin', async () => {
    db({
      roles: [],
      actions: [{ id: 5, app_id: 1, name: 'Kontakt anlegen' }],
      workflows: [{ id: 9, name: 'Kontaktpflege' }],
    });
    const hits = await quickSearch('Kontakt', USER);
    expect(hits.some((h) => h.kind === 'action')).toBe(false);
    expect(hits.some((h) => h.kind === 'workflow')).toBe(false);
  });

  it('returns actions and workflows to an admin, with builder links', async () => {
    db({
      actions: [{ id: 5, app_id: 1, name: 'Kontakt anlegen' }],
      workflows: [{ id: 9, name: 'Kontaktpflege' }],
    });
    const hits = await quickSearch('Kontakt', ADMIN);
    expect(hits).toContainEqual({
      kind: 'action',
      title: 'Kontakt anlegen',
      context: 'Kontaktverwaltung',
      href: '/kontakte/admin/actions/5',
    });
    expect(hits.some((h) => h.kind === 'workflow' && h.href === '/admin-global/workflows/9')).toBe(
      true
    );
  });

  it('asks the database only for menu-visible pages', async () => {
    db({ pages: [] });
    await quickSearch('irgendwas', ADMIN);
    const pageQuery = queryMock.mock.calls.find((c) => String(c[0]).includes('application_page'));
    expect(String(pageQuery?.[0])).toContain('showInMenu');
  });

  it('returns nothing when the user can access no app at all', async () => {
    db({
      roles: [
        { app_id: 1, username: 'x', role: 'viewer' },
        { app_id: 2, username: 'x', role: 'viewer' },
      ],
    });
    expect(await quickSearch('Kontakt', USER)).toEqual([]);
  });
});

describe('quickSearch — die Core-Verwaltung wohnt in der Verwaltung (ADR 0452)', () => {
  const CORE = {
    id: 186,
    slug: 'core-console',
    name: 'KI-Verwaltung',
    system_key: 'core-verwaltung',
  };
  beforeEach(() => {
    (APPS as Array<Record<string, unknown>>).push(CORE);
  });
  afterEach(() => {
    APPS.splice(APPS.indexOf(CORE as never), 1);
  });

  it('findet ihre Seiten unter der neuen Adresse, mit dem Eintrag als Ort — die App selbst nicht', async () => {
    db({
      pages: [
        { app_id: 186, slug: 'models', title: 'Modelle' },
        { app_id: 186, slug: 'gibtsnicht', title: 'Modelle alt' },
      ],
      actions: [{ id: 9, app_id: 186, name: 'Modell testen' }],
    });
    const hits = await quickSearch('Model', ADMIN);
    expect(hits).toContainEqual({
      kind: 'page',
      title: 'Modelle',
      href: '/admin-global/ai-models?tab=models',
      bereich: 'ai-models',
    });
    // A page without an entry would have no address there — no dead link.
    expect(hits.some((h) => h.title === 'Modelle alt')).toBe(false);
    // No action: its editor is blocked for built-in parts (ADR 0450).
    expect(hits.some((h) => h.kind === 'action')).toBe(false);
    // No app hit, no path to the former address.
    expect((await quickSearch('KI-Verw', ADMIN)).some((h) => h.kind === 'app')).toBe(false);
    expect(hits.some((h) => h.href.startsWith('/core-console'))).toBe(false);
  });

  it('eine Rolle an der App öffnet sie nicht — auch nicht in der Suche (E4)', async () => {
    db({
      roles: [{ app_id: 186, username: 'nutzer', role: 'admin' }],
      pages: [{ app_id: 186, slug: 'models', title: 'Modelle' }],
    });
    expect(await quickSearch('Modelle', USER)).toEqual([]);
  });
});

describe('quickSearch — Wissen ist ein Werkzeug der Anwender (ADR 0453)', () => {
  const WISSEN = { id: 252, slug: 'wissen', name: 'Wissen', system_key: 'wissen' };
  beforeEach(() => {
    (APPS as Array<Record<string, unknown>>).push(WISSEN);
  });
  afterEach(() => {
    APPS.splice(APPS.indexOf(WISSEN as never), 1);
  });

  it('findet Wissen und seine Seiten unter `/wissen/…`, mit Wissen als Ort', async () => {
    db({ pages: [{ app_id: 252, slug: 'notizen', title: 'Notizen' }] });
    expect(await quickSearch('Notiz', ADMIN)).toContainEqual({
      kind: 'page',
      title: 'Notizen',
      context: 'Wissen',
      href: '/wissen/notizen',
    });
    expect(await quickSearch('Wissen', ADMIN)).toContainEqual({
      kind: 'app',
      title: 'Wissen',
      href: '/wissen',
    });
  });

  it('keine Aktions-Treffer — sie führten in einen für Bestandteile gesperrten Editor (ADR 0450)', async () => {
    db({
      actions: [
        { id: 7, app_id: 252, name: 'Notiz anlegen' },
        { id: 8, app_id: 1, name: 'Notiz an Kontakt' },
      ],
    });
    const hits = await quickSearch('Notiz', ADMIN);
    const aktionen = hits.filter((h) => h.kind === 'action').map((h) => h.href);
    expect(aktionen).toEqual(['/kontakte/admin/actions/8']);
    // The actions of Knowledge are not even queried.
    const frage = queryMock.mock.calls.find((c) => String(c[0]).includes('application_action'));
    expect(frage?.[1]).toEqual([[1, 2]]);
  });

  it('wer eine Rolle an Wissen hat, findet seine Seiten; ohne Rolle nicht', async () => {
    db({
      roles: [{ app_id: 252, username: 'nutzer', role: 'viewer' }],
      pages: [{ app_id: 252, slug: 'notizen', title: 'Notizen' }],
    });
    expect((await quickSearch('Notiz', USER)).map((h) => h.href)).toEqual(['/wissen/notizen']);
    db({ pages: [{ app_id: 252, slug: 'notizen', title: 'Notizen' }] });
    expect(await quickSearch('Notiz', USER)).toEqual([]);
  });
});
