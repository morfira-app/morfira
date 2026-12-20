import { describe, it, expect, vi, beforeEach } from 'vitest';
import { appBundleSchema, actionConfigSchema, type AppBundle } from '@morfira/zod-schemas';

/**
 * Transfer of the webhook declaration (ADR 0441): it travels with the action in the bundle — with
 * the **reference** to the secret, never with the value, and without the webhook token (only its
 * hash is in the database, and that does not travel, ADR 0179). The preview before the import says
 * which actions expect a signature — otherwise the importer would not know why every delivery is
 * rejected.
 */

const clientQuery = vi.fn();
const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  ddlPool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  grantOwnerRole: vi.fn(),
}));

const { importApp, exportApp } = await import('../services/app-transfer.js');
const { buildImportPreview } = await import('../services/import-vertrauen.js');

const GLOBAL_KEY = 'HOOK_GLOBAL';
const WEBHOOK = {
  signature: {
    method: 'hmac_sha256',
    header: 'X-Hub-Signature-256',
    secretRef: '${secret:db:GITHUB_HOOK}',
    prefix: 'sha256=',
  },
  handshake: { source: 'query', param: 'validationToken', respond: 'text' },
  forwardHeaders: ['X-GitHub-Event'],
};
const ACTION_CONFIG = actionConfigSchema.parse({
  nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }],
  edges: [],
  webhook: WEBHOOK,
});

let inserts: Array<{ sql: string; values: unknown[] }> = [];

beforeEach(() => {
  inserts = [];
  clientQuery.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
    const s = String(sql);
    if (s.includes('INSERT INTO')) inserts.push({ sql: s, values });
    if (s.includes('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }], rowCount: 1 };
    if (s.includes('INSERT INTO') && s.includes('RETURNING id'))
      return { rows: [{ id: 7 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  poolQuery.mockReset().mockImplementation(async (sql: string) => {
    const s = String(sql);
    if (s.includes('FROM app.application WHERE id')) {
      return { rows: [{ slug: 'hooks', name: 'Hooks', meta: {}, db_schema: 'app_hooks' }] };
    }
    if (s.includes('FROM app.application_action WHERE app_id')) {
      return {
        rows: [{ id: 5, name: 'github-push', description: null, config: ACTION_CONFIG }],
      };
    }
    if (s.includes('FROM app.application_secret WHERE app_id IS NULL')) {
      return { rows: [{ key: GLOBAL_KEY }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
});

describe('Webhook-Deklaration im Bündel', () => {
  it('Export → Datei → Import: die Deklaration kommt unverändert an, ohne Token und Geheimniswert', async () => {
    const datei = JSON.stringify(await exportApp(1));
    expect(datei).toContain('${secret:db:GITHUB_HOOK}');
    expect(datei).not.toMatch(/webhook_token|webhookToken/);

    await importApp(appBundleSchema.parse(JSON.parse(datei)), { username: 'admin' });
    const i = inserts.find((a) => a.sql.includes('INSERT INTO app.application_action'));
    expect(i).toBeDefined();
    expect(i!.sql).not.toContain('webhook_token_hash');
    expect((JSON.parse(String(i!.values[3])) as { webhook: unknown }).webhook).toEqual(WEBHOOK);
  });

  it('die Vorschau nennt jede Aktion mit Signatur samt Verweis', () => {
    const bundle = {
      morfiraExport: 1,
      application: { slug: 'hooks', name: 'Hooks' },
      pages: [],
      actions: [
        { name: 'github-push', config: ACTION_CONFIG },
        {
          name: 'global',
          config: {
            ...ACTION_CONFIG,
            webhook: {
              signature: { ...WEBHOOK.signature, secretRef: `\${secret:db:${GLOBAL_KEY}}` },
            },
          },
        },
        { name: 'ohne', config: { nodes: [], edges: [] } },
      ],
    } as unknown as AppBundle;
    const p = buildImportPreview(bundle, 'file', new Set([GLOBAL_KEY]));
    expect(p.webhookSignatures).toEqual([
      {
        action: 'github-push',
        method: 'hmac_sha256',
        secretRef: '${secret:db:GITHUB_HOOK}',
        usesInstanceSecret: false,
      },
      {
        action: 'global',
        method: 'hmac_sha256',
        secretRef: `\${secret:db:${GLOBAL_KEY}}`,
        usesInstanceSecret: true,
      },
    ]);
    // A signature switches nothing off — the secret only verifies and never leaves the instance.
    expect(p.deactivations).toEqual([]);
  });
});
