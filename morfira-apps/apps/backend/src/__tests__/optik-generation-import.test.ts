import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPTIK_GENERATION_GRUND, optikGeneration } from '@morfira/builder-shared';
import { appBundleSchema, type AppBundle } from '@morfira/zod-schemas';

/**
 * GUARD for ADR 0474, case (b): an import carries the appearance generation its bundle says —
 * and **without** a value the app stays at 1. A bundle from before ADR 0474 is a finished
 * app; if it silently got the highest generation on import, its look would change without
 * a choice (E2). The same path carries templates (`scaffold_from_template`), packages and the sync of
 * the built-in parts (`importApp`).
 */

const clientQuery = vi.fn();
const poolQuery = vi.fn();
const ddlQuery = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  ddlPool: {
    query: ddlQuery,
    connect: vi.fn(async () => ({ query: ddlQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

vi.mock('../middleware/rbac.js', () => ({ grantOwnerRole: vi.fn() }));

const { importApp, exportApp } = await import('../services/app-transfer.js');

function bundle(meta?: Record<string, unknown>): AppBundle {
  return {
    morfiraExport: 1,
    application: { slug: 'arch', name: 'Architekturbüro', ...(meta ? { meta } : {}) },
    pages: [],
  } as unknown as AppBundle;
}

/** The `meta` with which the import creates the app. */
function importierteMeta(): Record<string, unknown> {
  const c = clientQuery.mock.calls.find((x) =>
    String(x[0]).includes('INSERT INTO app.application (')
  );
  expect(c, 'keine App angelegt').toBeDefined();
  return JSON.parse((c![1] as unknown[])[2] as string) as Record<string, unknown>;
}

beforeEach(() => {
  clientQuery.mockReset().mockImplementation(async (sql: string) => {
    if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
    return { rows: [], rowCount: 0 };
  });
  poolQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  ddlQuery
    .mockReset()
    .mockImplementation(async (sql: string) =>
      String(sql).includes('SELECT db_schema FROM app.application')
        ? { rows: [{ db_schema: 'arch' }] }
        : { rows: [], rowCount: 0 }
    );
});

describe('Import ohne Optik-Generation bleibt bei 1', () => {
  it('ein Bündel ohne Theme', async () => {
    await importApp(bundle(), { username: 'admin' });
    const meta = importierteMeta();
    expect(meta).not.toHaveProperty('theme.generation');
    expect(optikGeneration(meta['theme'] as object | undefined)).toBe(OPTIK_GENERATION_GRUND);
  });

  it('ein Bündel mit Theme, aber ohne das Feld', async () => {
    await importApp(bundle({ theme: { preset: 'warm-amber' } }), { username: 'admin' });
    const theme = importierteMeta()['theme'] as Record<string, unknown>;
    expect(theme).toEqual({ preset: 'warm-amber' });
    expect(optikGeneration(theme)).toBe(OPTIK_GENERATION_GRUND);
  });
});

describe('die Generation reist mit dem Bündel', () => {
  it('der Import übernimmt eine mitgebrachte Generation', async () => {
    await importApp(bundle({ theme: { generation: 2, accent: '#0d9488' } }), {
      username: 'admin',
    });
    expect(importierteMeta()['theme']).toEqual({ generation: 2, accent: '#0d9488' });
  });

  it('das Bündel-Schema streicht das Feld nicht', () => {
    const parsed = appBundleSchema.parse(bundle({ theme: { generation: 2 } }));
    expect(parsed.application.meta).toEqual({ theme: { generation: 2 } });
  });

  it('der Export schreibt meta samt Generation ins Bündel', async () => {
    poolQuery.mockImplementation(async (sql: string) =>
      /SELECT slug, name, meta, db_schema FROM app\.application/.test(String(sql))
        ? {
            rows: [
              { slug: 'arch', name: 'Arch', meta: { theme: { generation: 2 } }, db_schema: 'arch' },
            ],
          }
        : { rows: [], rowCount: 0 }
    );
    const exportiert = await exportApp(1);
    expect(exportiert.application.meta).toEqual({ theme: { generation: 2 } });
  });
});

/**
 * ADR 0488: the style travels like the generation as part of `meta.theme` — without a value it is left out
 * (default “sachlich” (plain)), with a value it arrives.
 */
describe('der Stil reist mit dem Bündel (ADR 0488)', () => {
  it('Import ohne Stil bleibt ohne Stil', async () => {
    await importApp(bundle({ theme: { generation: 2 } }), { username: 'admin' });
    expect(importierteMeta()['theme']).toEqual({ generation: 2 });
  });

  it('Import mit Stil übernimmt ihn; das Bündel-Schema streicht ihn nicht', async () => {
    await importApp(bundle({ theme: { generation: 2, stil: 'weich' } }), { username: 'admin' });
    expect(importierteMeta()['theme']).toEqual({ generation: 2, stil: 'weich' });
    const parsed = appBundleSchema.parse(bundle({ theme: { stil: 'weich' } }));
    expect(parsed.application.meta).toEqual({ theme: { stil: 'weich' } });
  });

  it('der Export schreibt den Stil ins Bündel', async () => {
    poolQuery.mockImplementation(async (sql: string) =>
      /SELECT slug, name, meta, db_schema FROM app\.application/.test(String(sql))
        ? {
            rows: [
              {
                slug: 'arch',
                name: 'Arch',
                meta: { theme: { generation: 2, stil: 'weich' } },
                db_schema: 'arch',
              },
            ],
          }
        : { rows: [], rowCount: 0 }
    );
    const exportiert = await exportApp(1);
    expect(exportiert.application.meta).toEqual({ theme: { generation: 2, stil: 'weich' } });
  });
});
