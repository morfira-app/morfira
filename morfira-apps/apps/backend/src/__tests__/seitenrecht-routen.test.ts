// Guard: every `seite-direkt` route rejects a blocked page (ADR 0330).
//
// The inventory (`services/seitenrecht/routen-inventar.ts`) says per route what its page follows from.
// For `seite-direkt` that is a promise: the route goes through `scopedPageElements` & co. or
// `loadPage`, and the page permission applies there. This test keeps the promise — it calls **every**
// route of this category with a page that the user may not see, and expects 403
// (element routes) or 404 (page load, E5). As a counter-check, the same route with an open page:
// there the rejection must not come — otherwise the guard would already pass on a 400.
//
// A new `seite-direkt` route without a recipe below makes the test fail: whoever adds it has to
// show that it applies the page permission.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/feature-flags.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  assertFeatureEnabled: vi.fn().mockResolvedValue(undefined),
}));
const runDataSourceQuery = vi.fn();
vi.mock('../services/data-source.js', async () => ({
  ...(await vi.importActual<object>('../services/data-source.js')),
  runDataSourceQuery: (...a: unknown[]) => runDataSourceQuery(...a),
}));

// The AI routes check before the element whether a model exists at all — in the test yes, none is called.
vi.mock('../services/ai/llm-client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isAiConfigured: vi.fn().mockResolvedValue(true),
}));
const runChat = vi.fn();
vi.mock('../services/ai/chat.js', () => ({ runChat, runChatStream: runChat }));

// The throttle for `/api/apps` (120 per minute, ADR 0388) is not the subject of this guard — it
// calls every seite-direkt route several times and would exceed the budget with every new route.
vi.mock('../middleware/rate-limit.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  appsLimiter: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { ROUTEN_KATEGORIE } = await import('../services/seitenrecht/routen-inventar.js');

const app = createApp();
const GESPERRT = 70;
const FREI = 71;

const geselle = signToken({
  userId: 3,
  username: 'geselle',
  displayName: 'Geselle',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

/** Roles that see element 5 (ADR 0336) — `null` = no value of its own. */
let elementRollen: string[] | null = null;

/** The journeyman (level `editor`, role `geselle`); page 70 is seen only by masters, 71 by all. */
function datenbank() {
  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('application_user_role')) return { rows: [{ total: '1', role: 'editor' }] };
    if (sql.includes('app.app_role_member') && sql.includes('r.level')) {
      return { rows: [{ name: 'geselle', level: 'editor' }] };
    }
    if (/SELECT id, parent_id, meta FROM app\.application_page WHERE app_id = \$1/.test(sql)) {
      return {
        rows: [
          { id: GESPERRT, parent_id: null, meta: { title: 'Rechnungen', roles: ['meister'] } },
          { id: FREI, parent_id: null, meta: { title: 'Baustelle' } },
        ],
      };
    }
    if (/is_public = true/.test(sql)) {
      return { rows: [{ id: 3, slug: 'dach', name: 'Dach', meta: {} }] };
    }
    if (/FROM app\.application_page WHERE app_id = \$1 AND slug = \$2/.test(sql)) {
      const id = params[1] === 'rechnungen' ? GESPERRT : FREI;
      return { rows: [{ id, app_id: 3, slug: params[1], meta: { title: 'x' } }] };
    }
    if (/SELECT id, name FROM app\.application WHERE id = \$1/.test(sql)) {
      return { rows: [{ id: 3, name: 'Dach' }] };
    }
    if (sql.includes('application_page_element')) {
      return {
        rows: [
          {
            id: 5,
            element_type: 'sql-editor',
            ref_name: 'el',
            config: { connectorId: 9, ...(elementRollen ? { roles: elementRollen } : {}) },
            data_source: { type: 'sql', query: 'SELECT 1' },
          },
        ],
      };
    }
    return { rows: [], rowCount: 0 };
  });
}

interface Rezept {
  /** Path with parameters substituted; `SEITE` is replaced by the page identifier or the abbreviation. */
  pfad: string;
  koerper?: Record<string, unknown>;
  anonym?: boolean;
  /** Page load: 404 instead of 403 (E5). */
  laden?: boolean;
}

const KI = { messages: [{ role: 'user', content: 'Hallo' }], elementId: 5, pageId: 'SEITE' };

/** How every `seite-direkt` route is called. */
const REZEPTE: Record<string, Rezept> = {
  // With a body as in the browser — without it the call already ended at `body.elements` with a 500.
  'POST /api/apps/:appId/pages/:pageId/resolve': {
    pfad: '/api/apps/3/pages/SEITE/resolve',
    koerper: {},
  },
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/page': {
    pfad: '/api/apps/3/pages/SEITE/elements/5/page',
    koerper: { offset: 0, limit: 10 },
  },
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/filter-values': {
    pfad: '/api/apps/3/pages/SEITE/elements/5/filter-values',
    koerper: { column: 'a' },
  },
  'POST /api/apps/:appId/pages/:pageId/elements/:elementId/field-options': {
    pfad: '/api/apps/3/pages/SEITE/elements/5/field-options',
    koerper: { field: 'a' },
  },
  'GET /api/apps/:appId/pages/:pageId/elements/:elementId/stream': {
    pfad: '/api/apps/3/pages/SEITE/elements/5/stream',
  },
  'GET /api/apps/:appId/schema': {
    pfad: '/api/apps/3/schema?connectorId=9&pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/query': {
    pfad: '/api/apps/3/query',
    koerper: { query: 'SELECT 1', connectionId: 9, pageId: 'SEITE', elementId: 5 },
  },
  'POST /api/apps/:appId/ai/chat': { pfad: '/api/apps/3/ai/chat', koerper: KI },
  'POST /api/apps/:appId/ai/council': {
    pfad: '/api/apps/3/ai/council',
    koerper: { question: 'Was nun?', model: 'gremium', elementId: 5, pageId: 'SEITE' },
  },
  'POST /api/apps/:appId/ai/chat/stream': { pfad: '/api/apps/3/ai/chat/stream', koerper: KI },
  // Element `agent` (ADR 0510): page and element in the body or in the address.
  'POST /api/apps/:appId/agenten/lauf': {
    pfad: '/api/apps/3/agenten/lauf',
    koerper: { pageId: 'SEITE', elementId: 5, eingabe: 'Hallo' },
  },
  'GET /api/apps/:appId/agenten/info': {
    pfad: '/api/apps/3/agenten/info?pageId=SEITE&elementId=5',
  },
  'GET /api/apps/:appId/agenten/laeufe': {
    pfad: '/api/apps/3/agenten/laeufe?pageId=SEITE&elementId=5',
  },
  // Feedback on a result (ADR 0598): page and element in the body, the same barrier.
  'POST /api/apps/:appId/agenten/laeufe/:runId/bewertung': {
    pfad: '/api/apps/3/agenten/laeufe/lauf-1/bewertung',
    koerper: { pageId: 'SEITE', elementId: 5, wert: 1 },
  },
  // Element `agent-overview` (ADR 0594): the same barrier.
  'GET /api/apps/:appId/agenten/uebersicht': {
    pfad: '/api/apps/3/agenten/uebersicht?pageId=SEITE&elementId=5',
  },
  // AI help in the note editor (ADR 0343): the same barrier via pageId/elementId.
  'POST /api/apps/:appId/ai/dictation': {
    pfad: '/api/apps/3/ai/dictation?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/ai/note-assist': {
    pfad: '/api/apps/3/ai/note-assist',
    koerper: { pageId: 'SEITE', elementId: 5, mode: 'smooth', text: 'Hallo' },
  },
  // Interview (ADR 0351): page and element in the call.
  'GET /api/apps/:appId/knowledge/interview/tables': {
    pfad: '/api/apps/3/knowledge/interview/tables?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/interview/questions': {
    pfad: '/api/apps/3/knowledge/interview/questions',
    koerper: { pageId: 'SEITE', elementId: 5, table: 'auftraege' },
  },
  'POST /api/apps/:appId/knowledge/interview/answers': {
    pfad: '/api/apps/3/knowledge/interview/answers',
    koerper: {
      pageId: 'SEITE',
      elementId: 5,
      table: 'auftraege',
      key: 'app:dach/auftraege|sparse:kunde',
      title: 'T',
      question: 'F?',
      answer: 'A',
    },
  },
  // Notebook (ADR 0380): page and element in the call, like the interview.
  'GET /api/apps/:appId/knowledge/notebook/notes': {
    pfad: '/api/apps/3/knowledge/notebook/notes?pageId=SEITE&elementId=5',
  },
  // Cleanup (ADR 0504).
  'GET /api/apps/:appId/knowledge/notebook/tags': {
    pfad: '/api/apps/3/knowledge/notebook/tags?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/tags/rename': {
    pfad: '/api/apps/3/knowledge/notebook/tags/rename',
    koerper: { pageId: 'SEITE', elementId: 5, old: 'a', new: 'b' },
  },
  'POST /api/apps/:appId/knowledge/notebook/tags/remove': {
    pfad: '/api/apps/3/knowledge/notebook/tags/remove',
    koerper: { pageId: 'SEITE', elementId: 5, tag: 'a' },
  },
  'POST /api/apps/:appId/knowledge/notebook/structure': {
    pfad: '/api/apps/3/knowledge/notebook/structure',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'GET /api/apps/:appId/knowledge/notebook/structure-proposals': {
    pfad: '/api/apps/3/knowledge/notebook/structure-proposals?pageId=SEITE&elementId=5',
  },
  'GET /api/apps/:appId/knowledge/notebook/structure-proposals/:proposalId': {
    pfad: '/api/apps/3/knowledge/notebook/structure-proposals/11111111-1111-1111-1111-111111111111?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/structure-proposals/:proposalId/items/:index/accept': {
    pfad: '/api/apps/3/knowledge/notebook/structure-proposals/11111111-1111-1111-1111-111111111111/items/0/accept',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'POST /api/apps/:appId/knowledge/notebook/structure-proposals/:proposalId/items/:index/reject': {
    pfad: '/api/apps/3/knowledge/notebook/structure-proposals/11111111-1111-1111-1111-111111111111/items/0/reject',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'GET /api/apps/:appId/knowledge/notebook/move-targets': {
    pfad: '/api/apps/3/knowledge/notebook/move-targets?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/move-collection': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/move-collection',
    koerper: { pageId: 'SEITE', elementId: 5, collection: 'projekte' },
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/merge': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/merge',
    koerper: { pageId: 'SEITE', elementId: 5, sourceId: '22222222-2222-2222-2222-222222222222' },
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/extract': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/extract',
    koerper: { pageId: 'SEITE', elementId: 5, heading: 'Kapitel' },
  },
  'POST /api/apps/:appId/knowledge/notebook/bulk': {
    pfad: '/api/apps/3/knowledge/notebook/bulk',
    koerper: {
      pageId: 'SEITE',
      elementId: 5,
      ids: ['11111111-1111-1111-1111-111111111111'],
      action: 'delete',
    },
  },
  // Import of a vault (ADR 0503).
  'GET /api/apps/:appId/knowledge/notebook/imports': {
    pfad: '/api/apps/3/knowledge/notebook/imports?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/imports': {
    pfad: '/api/apps/3/knowledge/notebook/imports',
    koerper: { pageId: 'SEITE', elementId: 5, name: 'Vault' },
  },
  'GET /api/apps/:appId/knowledge/notebook/imports/:importId': {
    pfad: '/api/apps/3/knowledge/notebook/imports/11111111-1111-1111-1111-111111111111?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/mail': {
    pfad: '/api/apps/3/knowledge/notebook/mail?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/parts': {
    pfad: '/api/apps/3/knowledge/notebook/imports/11111111-1111-1111-1111-111111111111/parts?pageId=SEITE&elementId=5&index=0',
  },
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/prepare': {
    pfad: '/api/apps/3/knowledge/notebook/imports/11111111-1111-1111-1111-111111111111/prepare',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/start': {
    pfad: '/api/apps/3/knowledge/notebook/imports/11111111-1111-1111-1111-111111111111/start',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/cancel': {
    pfad: '/api/apps/3/knowledge/notebook/imports/11111111-1111-1111-1111-111111111111/cancel',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'POST /api/apps/:appId/knowledge/notebook/imports/:importId/undo': {
    pfad: '/api/apps/3/knowledge/notebook/imports/11111111-1111-1111-1111-111111111111/undo',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'POST /api/apps/:appId/knowledge/notebook/notes': {
    pfad: '/api/apps/3/knowledge/notebook/notes',
    koerper: { pageId: 'SEITE', elementId: 5, title: 'T' },
  },
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111?pageId=SEITE&elementId=5',
  },
  'PUT /api/apps/:appId/knowledge/notebook/notes/:noteId': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111',
    koerper: { pageId: 'SEITE', elementId: 5, bodyMd: 'x' },
  },
  'DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/presence': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/presence',
    koerper: { pageId: 'SEITE', elementId: 5, editing: false },
  },
  'DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId/presence': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/presence?pageId=SEITE&elementId=5',
  },
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId/panel/:panel': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/panel/revisions?pageId=SEITE&elementId=5',
  },
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId/graph': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/graph?pageId=SEITE&elementId=5&depth=2',
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/revisions/:version/restore': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/revisions/2/restore',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/links': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/links',
    koerper: { pageId: 'SEITE', elementId: 5, title: 'T', mode: 'see_also' },
  },
  'POST /api/apps/:appId/knowledge/notebook/folders': {
    pfad: '/api/apps/3/knowledge/notebook/folders',
    koerper: { pageId: 'SEITE', elementId: 5, path: 'Ideen' },
  },
  'DELETE /api/apps/:appId/knowledge/notebook/folders': {
    pfad: '/api/apps/3/knowledge/notebook/folders?pageId=SEITE&elementId=5&path=Ideen',
  },
  'POST /api/apps/:appId/knowledge/notebook/folders/rename': {
    pfad: '/api/apps/3/knowledge/notebook/folders/rename',
    koerper: { pageId: 'SEITE', elementId: 5, from: 'A', to: 'B' },
  },
  'PUT /api/apps/:appId/knowledge/notebook/folders/order': {
    pfad: '/api/apps/3/knowledge/notebook/folders/order',
    koerper: { pageId: 'SEITE', elementId: 5, paths: ['A'] },
  },
  'PUT /api/apps/:appId/knowledge/notebook/folders/style': {
    pfad: '/api/apps/3/knowledge/notebook/folders/style',
    koerper: { pageId: 'SEITE', elementId: 5, path: 'A', color: 'rot', icon: null },
  },
  'PUT /api/apps/:appId/knowledge/notebook/order': {
    pfad: '/api/apps/3/knowledge/notebook/order',
    koerper: { pageId: 'SEITE', elementId: 5, items: [] },
  },
  'POST /api/apps/:appId/knowledge/notebook/move-block': {
    pfad: '/api/apps/3/knowledge/notebook/move-block',
    koerper: {
      pageId: 'SEITE',
      elementId: 5,
      folder: 'A',
      ids: ['11111111-1111-1111-1111-111111111111'],
      items: [{ id: '11111111-1111-1111-1111-111111111111' }],
    },
  },
  'GET /api/apps/:appId/knowledge/notebook/search': {
    pfad: '/api/apps/3/knowledge/notebook/search?pageId=SEITE&elementId=5&q=dach',
  },
  'GET /api/apps/:appId/knowledge/notebook/tasks': {
    pfad: '/api/apps/3/knowledge/notebook/tasks?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/tasks/toggle': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/tasks/toggle',
    koerper: { pageId: 'SEITE', elementId: 5, line: 0, text: 'T', done: true },
  },
  'GET /api/apps/:appId/knowledge/notebook/templates': {
    pfad: '/api/apps/3/knowledge/notebook/templates?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/from-template': {
    pfad: '/api/apps/3/knowledge/notebook/from-template',
    koerper: { pageId: 'SEITE', elementId: 5, template: 'V', title: 'T' },
  },
  'POST /api/apps/:appId/knowledge/notebook/daily': {
    pfad: '/api/apps/3/knowledge/notebook/daily',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId/revisions/:version': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/revisions/2?pageId=SEITE&elementId=5',
  },
  'PUT /api/apps/:appId/knowledge/notebook/notes/:noteId/stewardship': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/stewardship',
    koerper: { pageId: 'SEITE', elementId: 5, stewardUser: 'anna' },
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/stewardship/claim': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/stewardship/claim',
    koerper: { pageId: 'SEITE', elementId: 5 },
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/proposals': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/proposals',
    koerper: { pageId: 'SEITE', elementId: 5, bodyMd: 'x', reason: 'r' },
  },
  // Kommentare an Textstellen (ADR 0521).
  'GET /api/apps/:appId/knowledge/notebook/notes/:noteId/comments': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/comments?pageId=SEITE&elementId=5',
  },
  'POST /api/apps/:appId/knowledge/notebook/notes/:noteId/comments': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/comments',
    koerper: { pageId: 'SEITE', elementId: 5, body: 'x' },
  },
  'PATCH /api/apps/:appId/knowledge/notebook/notes/:noteId/comments/:commentId': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/comments/22222222-2222-2222-2222-222222222222',
    koerper: { pageId: 'SEITE', elementId: 5, resolved: true },
  },
  'DELETE /api/apps/:appId/knowledge/notebook/notes/:noteId/comments/:commentId': {
    pfad: '/api/apps/3/knowledge/notebook/notes/11111111-1111-1111-1111-111111111111/comments/22222222-2222-2222-2222-222222222222?pageId=SEITE&elementId=5',
  },
  'GET /api/apps/:appId/pages/:slug': { pfad: '/api/apps/3/pages/SEITE', laden: true },
  'GET /api/public/apps/:appId/pages/:slug': {
    pfad: '/api/public/apps/3/pages/SEITE',
    anonym: true,
    laden: true,
  },
  'POST /api/public/apps/:appId/pages/:pageId/resolve': {
    pfad: '/api/public/apps/3/pages/SEITE/resolve',
    koerper: {},
    anonym: true,
  },
};

const SEITE_DIREKT = Object.entries(ROUTEN_KATEGORIE)
  .filter(([, k]) => k === 'seite-direkt')
  .map(([route]) => route);

function aufruf(route: string, seite: 'gesperrt' | 'frei') {
  const rezept = REZEPTE[route]!;
  const wert = rezept.laden
    ? seite === 'gesperrt'
      ? 'rechnungen'
      : 'baustelle'
    : String(seite === 'gesperrt' ? GESPERRT : FREI);
  const ersetzt = (v: unknown): unknown => (v === 'SEITE' ? Number(wert) : v);
  const pfad = rezept.pfad.replace('SEITE', wert);
  const methode = route.split(' ')[0]!.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
  let req = request(app)[methode](pfad);
  if (!rezept.anonym) req = req.set('Authorization', `Bearer ${geselle}`);
  if (rezept.koerper) {
    req = req.send(
      Object.fromEntries(Object.entries(rezept.koerper).map(([k, v]) => [k, ersetzt(v)]))
    );
  }
  return req;
}

beforeEach(() => {
  elementRollen = null;
  queryMock.mockReset();
  runDataSourceQuery.mockReset().mockResolvedValue({ rows: [] });
  runChat.mockReset();
  datenbank();
});

describe('Seitenrecht: jede seite-direkt-Route lehnt eine gesperrte Seite ab (ADR 0330)', () => {
  it('das Inventar führt seite-direkt-Routen, und jede hat ein Rezept', () => {
    expect(SEITE_DIREKT.length).toBeGreaterThanOrEqual(13);
    expect(
      SEITE_DIREKT.filter((r) => !(r in REZEPTE)),
      'Neue seite-direkt-Route? Rezept in seitenrecht-routen.test.ts ergänzen'
    ).toEqual([]);
  });

  it.each(SEITE_DIREKT)('%s', async (route) => {
    const laden = REZEPTE[route]?.laden ?? false;
    const gesperrt = await aufruf(route, 'gesperrt');
    expect(gesperrt.status).toBe(laden ? 404 : 403);
    expect(gesperrt.body.code).toBe(laden ? 'PAGE_NOT_FOUND' : 'PAGE_FORBIDDEN');
    expect(runDataSourceQuery).not.toHaveBeenCalled();
    expect(runChat).not.toHaveBeenCalled();

    // Counter-check: the open page gets past the barrier.
    const frei = await aufruf(route, 'frei');
    expect(frei.body.code ?? null).not.toBe('PAGE_FORBIDDEN');
    expect(frei.body.code ?? null).not.toBe('PAGE_NOT_FOUND');
  });
});

describe('Rechte je Element: jede seite-direkt-Route lässt ein verstecktes Element aus (ADR 0336)', () => {
  // Element 5 is seen only by the master; the page is open. If the route addresses the element, 403 comes;
  // page load and `/resolve` leave it out. In no case does its data source or the AI run.
  it.each(SEITE_DIREKT)('%s', async (route) => {
    elementRollen = ['meister'];
    const res = await aufruf(route, 'frei');
    const sprichtElementAn =
      /elements\/5|elementId=5/.test(REZEPTE[route]!.pfad) ||
      REZEPTE[route]!.koerper?.['elementId'] === 5;
    if (sprichtElementAn) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ELEMENT_FORBIDDEN');
    } else {
      expect(res.status).toBeLessThan(400);
      expect(JSON.stringify(res.body)).not.toContain('"connectorId"');
    }
    expect(runDataSourceQuery).not.toHaveBeenCalled();
    expect(runChat).not.toHaveBeenCalled();
  });
});
