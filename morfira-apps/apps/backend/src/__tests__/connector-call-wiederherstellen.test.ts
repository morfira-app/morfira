import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * Restoring a version, undoing a build run (Oversight) and factory reset always succeed —
 * even if a `connector_call` points to an instance-wide connector that has since been renamed or
 * the operation is missing (ADR 0440, review H1). Only the real import checks; the gap is shown afterwards by the
 * Problems panel and `check_app`, and the run fails with a clear message.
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
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  grantOwnerRole: vi.fn(),
}));

const { replaceAppFromBundle, importApp } = await import('../services/app-transfer.js');

const db = async (sql: string) => {
  const s = String(sql);
  if (s.includes('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }], rowCount: 1 };
  // The instance-wide connector is now called "Jira Cloud" (renamed after the snapshot).
  if (s.includes('FROM app.application_http_connector WHERE app_id IS NULL'))
    return { rows: [{ id: 30, name: 'Jira Cloud' }], rowCount: 1 };
  if (s.includes('INSERT INTO') && s.includes('RETURNING id'))
    return { rows: [{ id: 9 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
};

beforeEach(() => {
  poolQuery.mockReset().mockImplementation(db);
  clientQuery.mockReset().mockImplementation(db);
});

const stand = (step: Record<string, unknown>) =>
  ({
    morfiraExport: 1,
    application: { slug: 'tickets', name: 'Tickets' },
    actions: [{ name: 'lesen', config: { steps: [{ ...step, _httpConnectorName: 'Jira' }] } }],
    pages: [{ slug: 'start', meta: { title: 'Start' }, elements: [] }],
  }) as unknown as AppBundle;

describe('Wiederherstellen prüft nicht, der Import schon', () => {
  it('http_request auf den umbenannten Connector — das Zurückholen läuft', async () => {
    await expect(
      replaceAppFromBundle(7, stand({ type: 'http_request', method: 'GET', url: '/x' }), 'admin')
    ).resolves.toEqual({
      oauthKeptConnected: [],
      oauthEnded: [],
      deactivated: [],
      // No personal layouts on this app — nothing to rescue (ADR 0451).
      erhalten: { layouts: { erhalten: 0, verloren: 0 } },
    });
  });

  it('connector_call auf den umbenannten Connector — das Zurückholen läuft ebenso', async () => {
    await expect(
      replaceAppFromBundle(
        7,
        stand({
          type: 'connector_call',
          operation: 'vorgang_lesen',
          params: { schluessel: 'A-1' },
        }),
        'admin'
      )
    ).resolves.toEqual({
      oauthKeptConnected: [],
      oauthEnded: [],
      deactivated: [],
      // No personal layouts on this app — nothing to rescue (ADR 0451).
      erhalten: { layouts: { erhalten: 0, verloren: 0 } },
    });
    // The step arrived without a connector — panel and run report it.
    const aktion = clientQuery.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.application_action ')
    );
    const config = JSON.parse(String((aktion?.[1] as unknown[])[3])) as { steps: unknown[] };
    expect(config.steps[0]).not.toHaveProperty('httpConnectorId');
  });

  it('der echte Import mit demselben Stand scheitert mit Fundstelle', async () => {
    await expect(
      importApp(
        stand({
          type: 'connector_call',
          operation: 'vorgang_lesen',
          params: { schluessel: 'A-1' },
        }),
        { username: 'admin' }
      )
    ).rejects.toMatchObject({ code: 'IMPORT_FAILED' });
  });

  it('alle drei Wege — Fassung, Rücknahme (Aufsicht), Werkszustand — gehen über replaceAppFromBundle', () => {
    const quelle = (p: string) =>
      readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
    expect(quelle('services/app-versioning.ts')).toMatch(/await replaceAppFromBundle\(/);
    expect(quelle('services/aufsicht.ts')).toMatch(/await restoreAppVersion\(/);
    expect(quelle('routes/admin/ops.ts')).toMatch(/restored = await restoreAppVersion\(/);
    // And only the import switches the check on.
    const transfer = quelle('services/app-transfer.ts');
    expect(transfer.match(/verweisePruefen: true/g)).toHaveLength(1);
    expect(transfer).toMatch(
      /export async function importApp[\s\S]*verweisePruefen: true[\s\S]*export async function replaceAppFromBundle/
    );
  });
});
