import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Setup status. The statements the operator relies on:
 *
 * - A missing language model, a missing backup target and a missing alert address are
 *   **open** items — whether the instance is fit for production depends on them.
 * - An active dev login is a **warning**, not an open item: in an evaluation environment
 *   it is a deliberate choice, and the assistant must not nag permanently there. That also holds
 *   **alongside** local accounts (`local,konten`) — until ADR 0376 it said “ok”.
 * - The alert recipient is `ok` only when address, delivery path and a test mail to exactly this
 *   address are right (ADR 0377) — the same assessment as in the operations check.
 * - `openCount` counts exactly the `todo` steps — whether the start screen shows a
 *   banner at all depends on it.
 * - If the AI runs via Morfira Core, two steps are added: a
 *   key without `act_as` is **open** (without it every user is anonymous), a test embedder only
 *   a **warning**. Without Core both are dropped, instead of showing an answer without meaning.
 * - No built-in part of Morfira counts as the “first app” (ADR 0452, 0453). If Knowledge is shared with no one besides
 *   the instance admins, the `wissen` step **warns** with a jump to its roles —
 *   no open item, no sharing with everyone (E3).
 */

const poolQuery = vi.fn();
const listLlmConnections = vi.fn();
const getBackupStatus = vi.fn();
const getInstanceSetting = vi.fn();
const getActiveAuthProviders = vi.fn();
const fetchCoreSetupStatus = vi.fn();
let smtp = true;

vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/llm-connections.js', () => ({ listLlmConnections }));
vi.mock('../services/backup/service.js', () => ({ getBackupStatus }));
vi.mock('../services/instance-settings.js', () => ({ getInstanceSetting }));
vi.mock('../services/auth/registry.js', () => ({ getActiveAuthProviders }));
vi.mock('../services/ai/core-status.js', () => ({ fetchCoreSetupStatus }));
vi.mock('../services/email.js', () => ({ isEmailConfigured: () => smtp, sendEmail: vi.fn() }));

import type { CoreCollectionStatus } from '../services/ai/core-status.js';

const { getSetupStatus } = await import('../services/setup-status.js');

/** The row of Knowledge (`slug`, people with a role excluding admin accounts) — `null`: Knowledge is missing. */
let wissenZeile: { slug: string; personen: string[] } | null = null;

/** A fully set-up instance as the starting point; each test flips exactly one thing. */
function healthy() {
  wissenZeile = { slug: 'wissen', personen: ['buero', 'geselle'] };
  zaehlung({ rows: [{ count: '3' }] });
  listLlmConnections.mockResolvedValue([{ name: 'Ollama lokal' }]);
  getBackupStatus.mockResolvedValue({ configured: true, lastSuccessAt: '2026-08-11T02:00:00Z' });
  smtp = true;
  settings({
    'ops.alertEmail': 'betrieb@example.org',
    'ops.alertEmailTest': JSON.stringify({
      email: 'betrieb@example.org',
      at: '2026-11-02T08:00:00Z',
    }),
  });
  getActiveAuthProviders.mockReturnValue([{ type: 'oidc' }]);
  fetchCoreSetupStatus.mockResolvedValue(coreAnswer());
}

/** The count of apps answers `antwort`, the query for Knowledge the Knowledge row. */
function zaehlung(antwort: { rows: Array<{ count: string }> }) {
  poolQuery.mockImplementation(async (sql: string) =>
    String(sql).includes('application_user_role')
      ? { rows: wissenZeile ? [wissenZeile] : [] }
      : antwort
  );
}

function settings(werte: Record<string, string>) {
  getInstanceSetting.mockImplementation(async (key: string) => werte[key] ?? null);
}

function coreAnswer({ actAs = true, collections = [SEMANTIC] } = {}) {
  return {
    kind: 'ok',
    connection: 'Umgebung (.env)',
    status: {
      identity: { subject: 'morfira-apps', scopes: actAs ? ['api', 'act_as'] : ['api'], actAs },
      collections,
    },
  };
}

const SEMANTIC: CoreCollectionStatus = {
  name: 'wissen',
  embedderPlugin: 'litellm_embeddings',
  embeddingDim: 1024,
  semantic: true,
  chunks: 120,
  migrationRunning: false,
};

const step = (status: Awaited<ReturnType<typeof getSetupStatus>>, key: string) =>
  status.steps.find((s) => s.key === key)!;

beforeEach(() => {
  vi.clearAllMocks();
  healthy();
});

describe('getSetupStatus', () => {
  it('reports a fully configured instance as complete', async () => {
    const status = await getSetupStatus();
    expect(status.complete).toBe(true);
    expect(status.openCount).toBe(0);
    expect(status.steps.map((s) => s.key)).toEqual([
      'llm',
      'identity',
      'embedder',
      'auth',
      'backup',
      'alerts',
      'firstApp',
      'wissen',
    ]);
    expect(status.steps.every((s) => s.status === 'ok')).toBe(true);
  });

  it('flags a missing language model as open', async () => {
    listLlmConnections.mockResolvedValue([]);
    const status = await getSetupStatus();
    expect(step(status, 'llm').status).toBe('todo');
    // It is created under “KI & Wissen › KI-Modelle” (AI and Knowledge › AI models), first tab “Verbindungen” (connections) (ADR 0462) —
    // no longer under the instance's “Verbindungen”, whose first tab is the data sources.
    expect(step(status, 'llm').href).toBe('/admin-global/ai-models');
    expect(status.openCount).toBe(1);
    expect(status.complete).toBe(false);
  });

  it('names the configured connections so the operator sees which one counts', async () => {
    listLlmConnections.mockResolvedValue([{ name: 'Ollama lokal' }, { name: 'OpenAI' }]);
    expect(step(await getSetupStatus(), 'llm').detail).toBe('Ollama lokal, OpenAI');
  });

  it('warns — but does not block — when only the dev login is active', async () => {
    getActiveAuthProviders.mockReturnValue([{ type: 'local' }]);
    const status = await getSetupStatus();
    expect(step(status, 'auth').status).toBe('warn');
    expect(status.openCount).toBe(0);
    expect(status.complete).toBe(true);
  });

  it('warns about the dev login next to personal accounts — everyone still gets in with it', async () => {
    getActiveAuthProviders.mockReturnValue([{ type: 'local' }, { type: 'konten' }]);
    expect(step(await getSetupStatus(), 'auth').status).toBe('warn');
  });

  it('accepts a provider list without the dev login as configured', async () => {
    getActiveAuthProviders.mockReturnValue([{ type: 'konten' }, { type: 'oidc' }]);
    expect(step(await getSetupStatus(), 'auth').status).toBe('ok');
  });

  it('flags a missing backup target as open', async () => {
    getBackupStatus.mockResolvedValue({ configured: false, lastSuccessAt: null });
    const status = await getSetupStatus();
    expect(step(status, 'backup').status).toBe('todo');
  });

  it('warns when the backup is configured but never succeeded', async () => {
    getBackupStatus.mockResolvedValue({ configured: true, lastSuccessAt: null });
    const status = await getSetupStatus();
    expect(step(status, 'backup').status).toBe('warn');
    expect(status.openCount).toBe(0);
  });

  it('flags a missing alert address as open (nothing would ever be reported)', async () => {
    settings({});
    expect(step(await getSetupStatus(), 'alerts').status).toBe('todo');
  });

  it('flags an alert address without mail delivery as open — no mail can leave the house', async () => {
    smtp = false;
    expect(step(await getSetupStatus(), 'alerts').status).toBe('todo');
  });

  it('warns while no test mail reached the current address', async () => {
    settings({
      'ops.alertEmail': 'neu@example.org',
      'ops.alertEmailTest': JSON.stringify({
        email: 'alt@example.org',
        at: '2026-11-01T08:00:00Z',
      }),
    });
    expect(step(await getSetupStatus(), 'alerts').status).toBe('warn');
  });

  it('counts no part of Morfira as the first app — Core-Verwaltung and Wissen come with the software (ADR 0452, 0453)', async () => {
    zaehlung({ rows: [{ count: '0' }] });
    await getSetupStatus();
    const aufruf = poolQuery.mock.calls.find((c) =>
      String(c[0]).includes('SELECT COUNT(*) AS count FROM app.application')
    );
    expect(String(aufruf?.[0])).toContain('system_key <> ALL($1::text[])');
    expect(aufruf?.[1]).toEqual([['core-verwaltung', 'wissen']]);
  });

  it('flags an instance without any app as open and points at the templates', async () => {
    zaehlung({ rows: [{ count: '0' }] });
    const first = step(await getSetupStatus(), 'firstApp');
    expect(first.status).toBe('todo');
    expect(first.href).toBe('/templates');
  });

  it('leaves out the Core steps when the AI does not run through Morfira Core', async () => {
    fetchCoreSetupStatus.mockResolvedValue({ kind: 'no-core' });
    const status = await getSetupStatus();
    expect(status.steps.map((s) => s.key)).not.toContain('identity');
    expect(status.steps.map((s) => s.key)).not.toContain('embedder');
    expect(status.complete).toBe(true);
  });

  it('flags a Core key without act_as as open — every user would be anonymous', async () => {
    fetchCoreSetupStatus.mockResolvedValue(coreAnswer({ actAs: false }));
    const status = await getSetupStatus();
    const identity = step(status, 'identity');
    expect(identity.status).toBe('todo');
    expect(identity.detail).toBe('morfira-apps');
    // The key hangs on the connection to the Core — “KI & Wissen › KI-Modelle” (ADR 0462).
    expect(identity.href).toBe('/admin-global/ai-models');
    expect(status.openCount).toBe(1);
  });

  it('warns about a knowledge base on the test embedder without counting it as open', async () => {
    fetchCoreSetupStatus.mockResolvedValue(
      coreAnswer({
        collections: [
          SEMANTIC,
          { ...SEMANTIC, name: 'demo', embedderPlugin: 'hash_embedder', semantic: false },
          { ...SEMANTIC, name: 'weg', embedderPlugin: 'entfernt', semantic: null },
        ],
      })
    );
    const status = await getSetupStatus();
    const embedder = step(status, 'embedder');
    expect(embedder.status).toBe('warn');
    expect(embedder.detail).toBe('demo (hash_embedder), weg (entfernt)');
    // The “Collections” tab of the knowledge base in administration (ADR 0452), not the former app.
    expect(embedder.href).toBe('/admin-global/ai-knowledge?tab=collections');
    expect(status.openCount).toBe(0);
  });

  it('warns when there is no knowledge base at all', async () => {
    fetchCoreSetupStatus.mockResolvedValue(coreAnswer({ collections: [] }));
    const embedder = step(await getSetupStatus(), 'embedder');
    expect(embedder.status).toBe('warn');
    expect(embedder.detail).toBeUndefined();
  });

  it('warns on both Core steps when Core does not answer — and still reports the rest', async () => {
    fetchCoreSetupStatus.mockResolvedValue({
      kind: 'unreachable',
      connection: 'Umgebung (.env)',
      reason: 'timeout',
    });
    const status = await getSetupStatus();
    expect(step(status, 'identity')).toMatchObject({
      status: 'warn',
      detail: 'Umgebung (.env): timeout',
    });
    expect(step(status, 'embedder').status).toBe('warn');
    expect(step(status, 'backup').status).toBe('ok');
  });

  it('survives a status query that throws', async () => {
    fetchCoreSetupStatus.mockRejectedValue(new Error('pool closed'));
    const status = await getSetupStatus();
    expect(step(status, 'identity')).toMatchObject({
      status: 'warn',
      detail: 'Morfira Core: pool closed',
    });
  });

  it('counts several open steps at once', async () => {
    listLlmConnections.mockResolvedValue([]);
    getInstanceSetting.mockResolvedValue(null);
    zaehlung({ rows: [{ count: '0' }] });
    const status = await getSetupStatus();
    expect(status.openCount).toBe(3);
  });

  describe('Wissen freigeben (ADR 0453)', () => {
    it('warns — not open — while nobody but instance admins has a role, and points at its roles', async () => {
      wissenZeile = { slug: 'wissen', personen: [] };
      const status = await getSetupStatus();
      const wissen = step(status, 'wissen');
      expect(wissen.status).toBe('warn');
      expect(wissen.href).toBe('/wissen/admin/access?tab=roles');
      // A hint, not a must: no open item, no banner on the start screen.
      expect(status.openCount).toBe(0);
      expect(status.complete).toBe(true);
    });

    it('is ok once a person has a role, and says how many', async () => {
      const wissen = step(await getSetupStatus(), 'wissen');
      expect(wissen.status).toBe('ok');
      expect(wissen.detail).toBe('2');
    });

    it('the dev-login `admin` is an instance admin too — a role of his alone shares nothing', async () => {
      wissenZeile = { slug: 'wissen', personen: ['admin'] };
      const lokal = {
        currentPrivileges: ({ username }: { username: string }) => ({
          isAdmin: username === 'admin',
          isSuperAdmin: username === 'admin',
        }),
      };
      getActiveAuthProviders.mockReturnValue([{ type: 'local', provider: lokal }]);
      expect(step(await getSetupStatus(), 'wissen').status).toBe('warn');
      wissenZeile = { slug: 'wissen', personen: ['admin', 'buero'] };
      expect(step(await getSetupStatus(), 'wissen')).toMatchObject({ status: 'ok', detail: '1' });
    });

    it('counts people with a role on Wissen, without local admin accounts', async () => {
      await getSetupStatus();
      const aufruf = poolQuery.mock.calls.find((c) =>
        String(c[0]).includes('application_user_role')
      );
      const sql = String(aufruf?.[0]);
      expect(sql).toContain('app.user_account');
      expect(sql).toContain('k.is_admin');
      expect(sql).toContain('a.system_key = $1');
      expect(aufruf?.[1]).toEqual(['wissen']);
    });

    it('der fragende Admin zählt nicht als Person — auch nur über eine Gruppe Admin (ADR 0455)', async () => {
      // `chefin` is admin only via an OIDC group: neither a local admin account nor a provider admin.
      wissenZeile = { slug: 'wissen', personen: ['chefin'] };
      expect(step(await getSetupStatus(), 'wissen')).toMatchObject({ status: 'ok', detail: '1' });
      expect(
        step(await getSetupStatus({ username: 'Chefin', isAdmin: true }), 'wissen').status
      ).toBe('warn');
      // Only an admin excludes themselves — whoever is not admin keeps counting.
      expect(
        step(await getSetupStatus({ username: 'chefin', isAdmin: false }), 'wissen')
      ).toMatchObject({ status: 'ok', detail: '1' });
      // Other people stay counted.
      wissenZeile = { slug: 'wissen', personen: ['buero', 'chefin'] };
      expect(
        step(await getSetupStatus({ username: 'chefin', isAdmin: true }), 'wissen')
      ).toMatchObject({ status: 'ok', detail: '1' });
    });

    it('drops the step when Wissen is missing — the operations check names that', async () => {
      wissenZeile = null;
      expect((await getSetupStatus()).steps.map((s) => s.key)).not.toContain('wissen');
    });
  });
});
