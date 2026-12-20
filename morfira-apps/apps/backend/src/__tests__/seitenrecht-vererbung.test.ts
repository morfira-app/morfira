// Guard: the page permission is inherited by everything a page offers (ADR 0331, E3b).
//
// Actions, workflows, reports, connector entry points and the tables' mask entry points do not ask
// “does the app offer this?”, but “does a page that this person may see offer this?”. The test
// puts the offering element, for **every** route of these categories (per the inventory), once on a
// blocked page — then the route must reject or answer empty — and once on an open one: then
// exactly this rejection must not come. A new route without a recipe makes the test fail.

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
vi.mock('../services/actions/index.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runAction: vi.fn().mockResolvedValue({ status: 'success', steps: [] }),
}));
vi.mock('../services/report-service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  renderReport: vi.fn().mockResolvedValue({ kind: 'pdf', url: 'x' }),
}));
vi.mock('../services/workflows/engine.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  startWorkflow: vi.fn().mockResolvedValue({ runId: 7, status: 'success' }),
  resumeWorkflowRun: vi.fn().mockResolvedValue({ runId: 7, status: 'success' }),
}));
vi.mock('../services/http-connectors/index.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  connectorIdByName: vi.fn().mockResolvedValue(9),
  fetchHttpConnectorJson: vi.fn().mockResolvedValue([{ filename: 'a.png', id: 1 }]),
  fetchHttpConnectorBytes: vi
    .fn()
    .mockResolvedValue({ bytes: Buffer.from('x'), mimeType: 'image/png' }),
  postHttpConnectorBytes: vi.fn().mockResolvedValue({ filename: 'a.png' }),
}));
vi.mock('../services/records/record-store.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  writeRecord: vi.fn().mockResolvedValue({ recordKey: 'k1', created: true }),
  removeRecord: vi.fn().mockResolvedValue(1),
}));
vi.mock('../services/resource-storage.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  writeResource: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../services/records/record-search.js', () => ({
  searchRecords: vi.fn().mockResolvedValue([]),
}));
vi.mock('../services/records/record-history.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getRecordHistory: vi.fn().mockResolvedValue([]),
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

interface Angebot {
  element_type: string;
  config: Record<string, unknown>;
}

/** The journeyman (level `editor`); page 70 is seen only by masters, 71 by all. The offer sits on `seite`. */
function datenbank(angebot: Angebot, seite: number) {
  queryMock.mockImplementation(
    async (abfrage: string | { text: string }, params: unknown[] = []) => {
      const sql = typeof abfrage === 'string' ? abfrage : (abfrage?.text ?? '');
      if (sql.includes('application_user_role')) {
        return { rows: [{ total: '1', role: 'editor', min_role: null }] };
      }
      // The button's action — “after consent” (it notifies), so that it can be put before someone.
      if (
        /SELECT id, name, description, is_active, config FROM app\.application_action/.test(sql)
      ) {
        return {
          rows: [
            {
              id: 5,
              name: 'Aktion',
              description: null,
              is_active: true,
              config: { steps: [{ type: 'notify', level: 'info', title: 'Storniert' }] },
            },
          ],
        };
      }
      // Proposals of foreign agents (ADR 0422): a waiting proposal for the button's action.
      if (/FROM app\.aktion_vorlage/.test(sql)) {
        return {
          rows: [
            {
              id: 9,
              app_id: 3,
              action_id: 5,
              aktion_name: 'Aktion',
              params: {},
              vorgelegt_von: 'mcp:agent#4',
              stand: 'wartet',
              // For the joint approval (ADR 0569): from the person's assistant, from a run.
              fuer_person: 'geselle',
              core_lauf: 'lauf-0001',
              befleckt: [],
              erstellt_am: new Date(),
              laeuft_ab_am: new Date(Date.now() + 3_600_000),
            },
          ],
        };
      }
      if (sql.includes('app.app_role_member') && sql.includes('r.level')) {
        return { rows: [{ name: 'geselle', level: 'editor' }] };
      }
      if (/SELECT id, parent_id, meta FROM app\.application_page WHERE app_id = \$1/.test(sql)) {
        return {
          rows: [
            { id: GESPERRT, parent_id: null, meta: { roles: ['meister'] } },
            { id: FREI, parent_id: null, meta: {} },
          ],
        };
      }
      if (/FROM app\.application_page_element e/.test(sql) && /e\.is_active = true/.test(sql)) {
        const typen = Array.isArray(params[1]) ? (params[1] as string[]) : null;
        if (typen && !typen.includes(angebot.element_type)) return { rows: [] };
        return {
          rows: [
            {
              id: 5,
              page_id: seite,
              element_type: angebot.element_type,
              ref_name: 'el',
              config: angebot.config,
              data_source: null,
              sort_order: 0,
              slug: seite === GESPERRT ? 'rechnungen' : 'baustelle',
              meta: {},
            },
          ],
        };
      }
      if (/FROM app\.workflow_run r/.test(sql)) {
        return {
          rows: [
            {
              id: 7,
              status: 'waiting',
              workflow_id: 10,
              workflow_name: 'Freigabe',
              resume_state: null,
              // “My tasks” (ADR 0416) reads the waiting point from these columns.
              node_id: 'n1',
              node_type: 'approval',
              config: { nodes: [{ id: 'n1', type: 'approval' }] },
              started_at: new Date(),
              started_by: 'x',
            },
          ],
        };
      }
      if (/SELECT id, name, config FROM app\.workflow WHERE id/.test(sql)) {
        return { rows: [{ id: 10, name: 'Freigabe', config: { nodes: [] } }] };
      }
      return { rows: [], rowCount: 0 };
    }
  );
}

interface Rezept {
  methode: 'get' | 'post' | 'delete';
  pfad: string;
  angebot: Angebot;
  koerper?: Record<string, unknown> | Buffer;
  /** What the rejection by the page permission can be recognized by. */
  abgelehnt: (res: { status: number; body: Record<string, unknown> }) => boolean;
}

const nachricht = (res: { body: Record<string, unknown> }) => String(res.body['message'] ?? '');
const verboten = (teil: string) => (res: { status: number; body: Record<string, unknown> }) =>
  res.status === 403 && nachricht(res).includes(teil);
const workflowFremd = (res: { status: number; body: Record<string, unknown> }) =>
  res.status === 404 && nachricht(res).includes('is not used by this app');
const leer = (res: { status: number; body: Record<string, unknown> }) =>
  res.status === 200 && Array.isArray(res.body['data']) && res.body['data'].length === 0;

const KNOPF: Angebot = { element_type: 'button', config: { actionId: 5 } };
const WORKFLOW: Angebot = { element_type: 'workflow-trigger', config: { workflowId: 10 } };

const REZEPTE: Record<string, Rezept> = {
  // A proposal is seen and decided only by whoever may press the button (ADR 0422, E11).
  'GET /api/apps/:appId/proposals': {
    methode: 'get',
    pfad: '/api/apps/3/proposals',
    angebot: KNOPF,
    abgelehnt: leer,
  },
  'POST /api/apps/:appId/proposals/:id/decide': {
    methode: 'post',
    pfad: '/api/apps/3/proposals/9/decide',
    angebot: KNOPF,
    koerper: { entscheidung: 'ablehnen' },
    abgelehnt: (res) => res.status === 404 && nachricht(res).includes('Draft not found'),
  },
  // ADR 0597: correcting is deciding's boundary — whoever could not press the button finds nothing.
  'POST /api/apps/:appId/proposals/:id/korrigieren': {
    methode: 'post',
    pfad: '/api/apps/3/proposals/9/korrigieren',
    angebot: KNOPF,
    koerper: { params: { re_nr: 'R2' } },
    abgelehnt: (res) => res.status === 404 && nachricht(res).includes('Draft not found'),
  },
  'POST /api/apps/:appId/proposals/:id/decide-lauf': {
    methode: 'post',
    pfad: '/api/apps/3/proposals/9/decide-lauf',
    angebot: KNOPF,
    koerper: { gesehen: [{ id: 9, abdruck: 'a'.repeat(32) }] },
    abgelehnt: (res) => res.status === 404 && nachricht(res).includes('Draft not found'),
  },
  'GET /api/apps/:appId/proposals/:id/preview': {
    methode: 'get',
    pfad: '/api/apps/3/proposals/9/preview',
    angebot: KNOPF,
    abgelehnt: (res) => res.status === 404 && nachricht(res).includes('Draft not found'),
  },
  'POST /api/apps/:appId/actions/:actionId/run': {
    methode: 'post',
    pfad: '/api/apps/3/actions/5/run',
    angebot: KNOPF,
    koerper: { params: {} },
    abgelehnt: verboten('not offered on any page'),
  },
  'POST /api/apps/:appId/workflows/:workflowId/run': {
    methode: 'post',
    pfad: '/api/apps/3/workflows/10/run',
    angebot: WORKFLOW,
    koerper: {},
    abgelehnt: workflowFremd,
  },
  'GET /api/apps/:appId/workflow-runs/:runId': {
    methode: 'get',
    pfad: '/api/apps/3/workflow-runs/7',
    angebot: WORKFLOW,
    abgelehnt: workflowFremd,
  },
  'GET /api/apps/:appId/workflow-status': {
    methode: 'get',
    pfad: '/api/apps/3/workflow-status?workflowId=10',
    angebot: WORKFLOW,
    abgelehnt: workflowFremd,
  },
  'POST /api/apps/:appId/workflow-runs/:runId/resume': {
    methode: 'post',
    pfad: '/api/apps/3/workflow-runs/7/resume',
    angebot: WORKFLOW,
    koerper: { decision: 'approved' },
    abgelehnt: workflowFremd,
  },
  'GET /api/apps/:appId/workflow-runs/:runId/interaction': {
    methode: 'get',
    pfad: '/api/apps/3/workflow-runs/7/interaction',
    angebot: WORKFLOW,
    abgelehnt: workflowFremd,
  },
  'POST /api/apps/:appId/workflow-runs/:runId/interaction': {
    methode: 'post',
    pfad: '/api/apps/3/workflow-runs/7/interaction',
    angebot: WORKFLOW,
    koerper: { rows: [] },
    abgelehnt: workflowFremd,
  },
  // Tasks with a contract (ADR 0415): first the app, then the state of the run.
  'GET /api/apps/:appId/workflow-runs/:runId/task': {
    methode: 'get',
    pfad: '/api/apps/3/workflow-runs/7/task',
    angebot: WORKFLOW,
    abgelehnt: workflowFremd,
  },
  'POST /api/apps/:appId/workflow-runs/:runId/task': {
    methode: 'post',
    pfad: '/api/apps/3/workflow-runs/7/task',
    angebot: WORKFLOW,
    koerper: { values: {} },
    abgelehnt: workflowFremd,
  },
  'POST /api/apps/:appId/workflow-runs/:runId/task/files': {
    methode: 'post',
    pfad: '/api/apps/3/workflow-runs/7/task/files?field=beleg&filename=b.png',
    angebot: WORKFLOW,
    koerper: Buffer.from('PNG'),
    abgelehnt: workflowFremd,
  },
  'GET /api/apps/:appId/workflow-runs/:runId/task/files/:fileId': {
    methode: 'get',
    pfad: '/api/apps/3/workflow-runs/7/task/files/f-1',
    angebot: WORKFLOW,
    abgelehnt: workflowFremd,
  },
  // Taking over a group task (ADR 0417): first the app, then the state.
  'POST /api/apps/:appId/workflow-runs/:runId/task/claim': {
    methode: 'post',
    pfad: '/api/apps/3/workflow-runs/7/task/claim',
    angebot: WORKFLOW,
    abgelehnt: workflowFremd,
  },
  'DELETE /api/apps/:appId/workflow-runs/:runId/task/claim': {
    methode: 'delete',
    pfad: '/api/apps/3/workflow-runs/7/task/claim',
    angebot: WORKFLOW,
    abgelehnt: workflowFremd,
  },
  // “My tasks” and log (ADR 0416).
  'GET /api/apps/:appId/tasks': {
    methode: 'get',
    pfad: '/api/apps/3/tasks',
    angebot: WORKFLOW,
    abgelehnt: leer,
  },
  'GET /api/apps/:appId/workflow-runs/:runId/protocol': {
    methode: 'get',
    pfad: '/api/apps/3/workflow-runs/7/protocol',
    angebot: WORKFLOW,
    abgelehnt: workflowFremd,
  },
  'GET /api/apps/:appId/workflow-runs': {
    methode: 'get',
    pfad: '/api/apps/3/workflow-runs',
    angebot: WORKFLOW,
    abgelehnt: leer,
  },
  'GET /api/apps/:appId/approvals': {
    methode: 'get',
    pfad: '/api/apps/3/approvals',
    angebot: WORKFLOW,
    abgelehnt: leer,
  },
  'POST /api/apps/:appId/reports/:reportId/render': {
    methode: 'post',
    pfad: '/api/apps/3/reports/4/render',
    angebot: { element_type: 'pdf-preview', config: { reportId: 4 } },
    koerper: {},
    abgelehnt: verboten('No page you may see shows this report'),
  },
  'GET /api/apps/:appId/images/:connectorId': {
    methode: 'get',
    pfad: '/api/apps/3/images/9?path=%2Fplakat.png',
    angebot: { element_type: 'image', config: { imageConnectorId: 9 } },
    abgelehnt: verboten('shows images through this connector'),
  },
  'GET /api/apps/:appId/knowledge/notes/:noteId/attachments/:filename': {
    methode: 'get',
    pfad: '/api/apps/3/knowledge/notes/n1/attachments/a.png?connector=core',
    angebot: { element_type: 'note-editor', config: { attachmentConnector: 'core' } },
    abgelehnt: verboten('offers attachments through this connector'),
  },
  'POST /api/apps/:appId/knowledge/notes/:noteId/attachments': {
    methode: 'post',
    pfad: '/api/apps/3/knowledge/notes/n1/attachments?connector=core&filename=a.png',
    angebot: { element_type: 'note-editor', config: { attachmentConnector: 'core' } },
    koerper: Buffer.from('png'),
    abgelehnt: verboten('offers attachments through this connector'),
  },
  'GET /api/apps/:appId/search': {
    methode: 'get',
    pfad: '/api/apps/3/search?q=meier',
    angebot: { element_type: 'search', config: { collections: 'kunden' } },
    abgelehnt: verboten('No search element'),
  },
  'GET /api/apps/:appId/records/:collection/:recordKey/history': {
    methode: 'get',
    pfad: '/api/apps/3/records/kunden/k1/history',
    angebot: { element_type: 'record-history', config: { collection: 'kunden' } },
    abgelehnt: (res) => res.status === 403,
  },
  'GET /api/apps/:appId/knowledge/context': {
    methode: 'get',
    pfad: '/api/apps/3/knowledge/context?collection=kunden',
    angebot: { element_type: 'knowledge-context', config: { collection: 'kunden' } },
    abgelehnt: verboten('No knowledge element'),
  },
  'GET /api/apps/:appId/knowledge/context/notes/:noteId': {
    methode: 'get',
    pfad: '/api/apps/3/knowledge/context/notes/00000000-0000-0000-0000-000000000001?collection=kunden',
    angebot: { element_type: 'knowledge-context', config: { collection: 'kunden' } },
    abgelehnt: verboten('No knowledge element'),
  },
  'POST /api/apps/:appId/knowledge/context/notes': {
    methode: 'post',
    pfad: '/api/apps/3/knowledge/context/notes',
    angebot: { element_type: 'knowledge-context', config: { collection: 'kunden' } },
    koerper: { collection: 'kunden', title: 'Neu' },
    abgelehnt: verboten('No knowledge element'),
  },
  'GET /api/apps/:appId/knowledge/coverage': {
    methode: 'get',
    pfad: '/api/apps/3/knowledge/coverage',
    angebot: { element_type: 'knowledge-coverage', config: {} },
    abgelehnt: verboten('No knowledge coverage element'),
  },
  'GET /api/apps/:appId/records/:collection/options': {
    methode: 'get',
    pfad: '/api/apps/3/records/kunden/options?display=name',
    angebot: {
      element_type: 'record-form',
      config: { fields: [{ name: 'kunde', reference: { collection: 'kunden', display: 'name' } }] },
    },
    abgelehnt: verboten('No reference field'),
  },
  // ── Schreibmaske (ADR 0332) ──
  'GET /api/apps/:appId/records/:collection/schema': {
    methode: 'get',
    pfad: '/api/apps/3/records/zeiten/schema',
    angebot: { element_type: 'record-form', config: { collection: 'zeiten' } },
    abgelehnt: verboten('is not shown by any page'),
  },
  'GET /api/apps/:appId/records/:collection/:recordKey/references': {
    methode: 'get',
    pfad: '/api/apps/3/records/zeiten/k1/references',
    angebot: { element_type: 'record-form', config: { collection: 'zeiten', allowDelete: true } },
    abgelehnt: verboten('Deleting records in'),
  },
  'POST /api/apps/:appId/records/:collection': {
    methode: 'post',
    pfad: '/api/apps/3/records/zeiten',
    angebot: { element_type: 'record-form', config: { collection: 'zeiten' } },
    koerper: { data: { stunden: 8 } },
    abgelehnt: verboten('Creating records in'),
  },
  'DELETE /api/apps/:appId/records/:collection/:recordKey': {
    methode: 'delete',
    pfad: '/api/apps/3/records/zeiten/k1',
    angebot: { element_type: 'record-form', config: { collection: 'zeiten', allowDelete: true } },
    abgelehnt: verboten('Deleting records in'),
  },
  'POST /api/apps/:appId/resources': {
    methode: 'post',
    pfad: '/api/apps/3/resources?filename=a.png',
    angebot: { element_type: 'file-upload', config: {} },
    koerper: Buffer.from('png'),
    abgelehnt: verboten('No page you can see offers uploading'),
  },
};

const GEPRUEFT = Object.entries(ROUTEN_KATEGORIE)
  .filter(([, k]) => ['aktion', 'workflow', 'bericht', 'element-angebot', 'tabelle'].includes(k))
  .map(([route]) => route);

function aufruf(rezept: Rezept) {
  let req = request(app)[rezept.methode](rezept.pfad).set('Authorization', `Bearer ${geselle}`);
  if (Buffer.isBuffer(rezept.koerper)) {
    req = req.set('Content-Type', 'image/png').send(rezept.koerper);
  } else if (rezept.koerper) {
    req = req.send(rezept.koerper);
  }
  return req;
}

beforeEach(() => queryMock.mockReset());

describe('Seitenrecht vererbt sich auf das, was eine Seite anbietet (ADR 0331)', () => {
  it('jede Route dieser Kategorien hat ein Rezept', () => {
    expect(GEPRUEFT.length).toBeGreaterThanOrEqual(21);
    expect(
      GEPRUEFT.filter((r) => !(r in REZEPTE)),
      'Neue Route? Rezept in seitenrecht-vererbung.test.ts ergänzen'
    ).toEqual([]);
  });

  it.each(GEPRUEFT)('%s', async (route) => {
    const rezept = REZEPTE[route]!;
    datenbank(rezept.angebot, GESPERRT);
    const gesperrt = await aufruf(rezept);
    expect(rezept.abgelehnt(gesperrt), JSON.stringify([gesperrt.status, gesperrt.body])).toBe(true);

    datenbank(rezept.angebot, FREI);
    const frei = await aufruf(rezept);
    expect(rezept.abgelehnt(frei), JSON.stringify([frei.status, frei.body])).toBe(false);
  });
});

describe('Anhänge bietet auch das Notizbuch an (ADR 0385)', () => {
  const rezept = REZEPTE['POST /api/apps/:appId/knowledge/notes/:noteId/attachments']!;
  it('ein Notizbuch, das den Connector nennt, öffnet den Weg — eins ohne nicht', async () => {
    datenbank({ element_type: 'notebook', config: { attachmentConnector: 'core' } }, FREI);
    const mit = await aufruf(rezept);
    expect(rezept.abgelehnt(mit), JSON.stringify([mit.status, mit.body])).toBe(false);

    datenbank({ element_type: 'notebook', config: {} }, FREI);
    const ohne = await aufruf(rezept);
    expect(rezept.abgelehnt(ohne), JSON.stringify([ohne.status, ohne.body])).toBe(true);

    datenbank({ element_type: 'notebook', config: { attachmentConnector: 'core' } }, GESPERRT);
    const gesperrt = await aufruf(rezept);
    expect(rezept.abgelehnt(gesperrt), JSON.stringify([gesperrt.status, gesperrt.body])).toBe(true);
  });
});
