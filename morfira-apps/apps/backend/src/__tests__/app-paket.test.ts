import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Request } from 'express';
import { zipSync, strToU8 } from 'fflate';

/**
 * GUARD for ADR 0241 — app with data as a package. It pins down:
 * - the load order (targets of a reference first, self-reference and cycle do not break),
 * - that only a real package is read (format, version, both header files),
 * - that references to things not yet loaded are first written empty and filled in before the COMMIT,
 * - “all or nothing”: if the data fails, the freshly created app is gone again (400, no 500),
 * - the intake as a stream with a hard limit (413) and without residue.
 * Against real Postgres the whole path is played through (export → import as a copy, md5 equal).
 */

const queries: string[] = [];
const clientQuery = vi.fn(async (sql: string, _params: unknown[] = []) => {
  queries.push(sql);
  if (sql.includes('SELECT db_schema FROM app.application'))
    return { rows: [{ db_schema: 'kino_kopie' }] };
  return { rows: [], rowCount: 0 };
});
const client = { query: clientQuery, release: vi.fn() };
vi.mock('../db/pool.js', () => ({
  pool: { query: clientQuery, connect: vi.fn(async () => client), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/audit-service.js', () => ({ audit: vi.fn() }));
const dropAppSchema = vi.fn(async () => undefined);
vi.mock('../services/app-schema.js', () => ({ dropAppSchema }));
const deleteAppResources = vi.fn(async () => undefined);
vi.mock('../services/resource-storage.js', () => ({ deleteAppResources }));
vi.mock('../services/app-transfer.js', () => ({
  exportApp: vi.fn(),
  importApp: vi.fn(async () => ({ appId: 9, slug: 'kino-kopie', deactivated: [] })),
}));

const schemas: Record<
  string,
  Array<{ name: string; type: string; reference?: { collection: string } }>
> = {
  filme: [
    { name: 'titel', type: 'text' },
    { name: 'vorlage', type: 'reference', reference: { collection: 'filme' } },
  ],
  ausleihen: [{ name: 'film', type: 'reference', reference: { collection: 'filme' } }],
};
vi.mock('../services/records/collection-table.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/records/collection-table.js')>();
  return {
    ...real,
    requireCollectionTable: vi.fn(async (_db: unknown, appId: number, c: string) => ({
      appId,
      collection: c,
      dbSchema: 'kino_kopie',
      ident: `"kino_kopie"."${c}"`,
      schema: { fields: schemas[c] ?? [] },
    })),
  };
});
const writeCollection = vi.fn(
  async (_db: unknown, _appId: number, _c: string, _rows: unknown[], _opts: unknown) => undefined
);
vi.mock('../services/records/record-store.js', () => ({ writeCollection }));

const { loadOrder, readPackageHead, importAppPackage, PACKAGE_FORMAT } =
  await import('../services/app-package.js');
const { receiveToTempFile } = await import('../services/upload-temp.js');
const { RecordRowError } = await import('../services/records/record-schema.js');

const bundle = {
  morfiraExport: 1,
  exportedAt: '2026-10-06T00:00:00.000Z',
  application: { slug: 'kino', name: 'Kino' },
  pages: [],
};
const manifest = {
  format: PACKAGE_FORMAT,
  version: 1,
  exportedAt: '2026-10-06T00:00:00.000Z',
  app: { slug: 'kino', name: 'Kino' },
  tables: [
    { collection: 'filme', rows: 2 },
    { collection: 'ausleihen', rows: 1 },
  ],
};
const jsonl = (rows: unknown[]) => strToU8(rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'app-paket-test-'));
  queries.length = 0;
  clientQuery.mockClear();
  writeCollection.mockClear();
  dropAppSchema.mockClear();
  deleteAppResources.mockClear();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function packageFile(entries: Record<string, Uint8Array>): Promise<string> {
  const file = path.join(dir, 'paket.zip');
  await writeFile(file, zipSync(entries));
  return file;
}

describe('loadOrder', () => {
  it('stellt Ziele eines Verweises vor die Tabellen, die auf sie zeigen', () => {
    const order = loadOrder([
      { collection: 'ausleihen', fields: schemas.ausleihen as never },
      { collection: 'filme', fields: schemas.filme as never },
    ]);
    expect(order).toEqual(['filme', 'ausleihen']);
  });

  it('bricht bei Zyklus und Selbstverweis nicht ab und nennt jede Tabelle genau einmal', () => {
    const ref = (c: string) => ({ name: c, type: 'reference', reference: { collection: c } });
    const order = loadOrder([
      { collection: 'a', fields: [ref('b'), ref('a')] as never },
      { collection: 'b', fields: [ref('a')] as never },
      { collection: 'c', fields: [ref('fremd')] as never },
    ]);
    expect([...order].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('readPackageHead', () => {
  it('liest Manifest und Bündel', async () => {
    const file = await packageFile({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'bundle.json': strToU8(JSON.stringify(bundle)),
    });
    const head = await readPackageHead(file);
    expect(head.manifest.tables).toHaveLength(2);
    expect(head.bundle.application.slug).toBe('kino');
  });

  it.each([
    ['kein ZIP', null],
    ['ohne Bündel', { 'manifest.json': strToU8(JSON.stringify(manifest)) }],
    [
      'fremdes Format',
      {
        'manifest.json': strToU8(JSON.stringify({ ...manifest, format: 'etwas-anderes' })),
        'bundle.json': strToU8(JSON.stringify(bundle)),
      },
    ],
    [
      'neuere Version',
      {
        'manifest.json': strToU8(JSON.stringify({ ...manifest, version: 99 })),
        'bundle.json': strToU8(JSON.stringify(bundle)),
      },
    ],
  ])('weist ab: %s → 400', async (_name, entries) => {
    const file = entries ? await packageFile(entries) : path.join(dir, 'kaputt.zip');
    if (!entries) await writeFile(file, '{"kein":"zip"}');
    await expect(readPackageHead(file)).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('importAppPackage', () => {
  const entries = () => ({
    'manifest.json': strToU8(JSON.stringify(manifest)),
    'bundle.json': strToU8(JSON.stringify(bundle)),
    'data/filme.jsonl': jsonl([
      { recordKey: 'f1', data: { titel: 'A\\b "c"\nd', vorlage: null } },
      { recordKey: 'f2', data: { titel: 'B', vorlage: 'f1' } },
    ]),
    'data/ausleihen.jsonl': jsonl([{ recordKey: 'a1', data: { film: 'f2' } }]),
    'data/../../boese.jsonl': jsonl([{ recordKey: 'x', data: {} }]),
  });

  it('lädt Ziele zuerst, trägt den Selbstverweis nach und schreibt alles in einer Transaktion', async () => {
    const res = await importAppPackage(await packageFile(entries()), {
      username: 'admin',
      origin: 'file',
    });
    expect(res.rows).toEqual([
      { collection: 'filme', rows: 2 },
      { collection: 'ausleihen', rows: 1 },
    ]);
    expect(writeCollection.mock.calls.map((c) => c[2])).toEqual(['filme', 'ausleihen']);
    const filme = writeCollection.mock.calls[0]![3] as Array<{
      recordKey: string;
      data: Record<string, unknown>;
    }>;
    // Self-reference initially empty, the text unchanged (backslash, quotation mark, line break).
    expect(filme[1]!.data.vorlage).toBeNull();
    expect(filme[0]!.data.titel).toBe('A\\b "c"\nd');
    // The loan points to an already loaded table — written at once, not filled in later.
    const ausleihen = writeCollection.mock.calls[1]![3] as Array<{ data: Record<string, unknown> }>;
    expect(ausleihen[0]!.data.film).toBe('f2');
    const update = queries.findIndex((q) =>
      q.startsWith('UPDATE "kino_kopie"."filme" SET "vorlage"')
    );
    const commit = queries.indexOf('COMMIT');
    expect(queries[0]).toBe('BEGIN');
    expect(update).toBeGreaterThan(0);
    expect(commit).toBeGreaterThan(update);
    // No row from an entry outside data/<tabelle>.jsonl.
    expect(writeCollection.mock.calls.flatMap((c) => c[3] as unknown[])).toHaveLength(3);
  });

  it('entfernt die neue App wieder, wenn die Daten scheitern (400 statt 500)', async () => {
    writeCollection.mockRejectedValueOnce(new RecordRowError(1, [], ['titel: required']));
    await expect(
      importAppPackage(await packageFile(entries()), { username: 'admin', origin: 'file' })
    ).rejects.toMatchObject({ statusCode: 400, code: 'RECORD_INVALID' });
    expect(queries).toContain('ROLLBACK');
    expect(queries).not.toContain('COMMIT');
    expect(queries.some((q) => q.startsWith('DELETE FROM app.application WHERE id = $1'))).toBe(
      true
    );
    expect(deleteAppResources).toHaveBeenCalledWith(9);
    expect(dropAppSchema).toHaveBeenCalledWith('kino_kopie');
  });
});

describe('receiveToTempFile', () => {
  const req = (chunks: Buffer[]) => Readable.from(chunks) as unknown as Request;

  it('nimmt den Körper als Datei an und räumt auf', async () => {
    const got = await receiveToTempFile(req([Buffer.alloc(10), Buffer.alloc(5)]), 100);
    expect(got.size).toBe(15);
    expect((await stat(got.file)).size).toBe(15);
    await got.cleanup();
    await expect(stat(got.file)).rejects.toThrow();
  });

  it('bricht über der Grenze mit 413 ab', async () => {
    await expect(
      receiveToTempFile(req([Buffer.alloc(60), Buffer.alloc(60)]), 100)
    ).rejects.toMatchObject({
      statusCode: 413,
    });
  });

  it('weist einen leeren Körper ab', async () => {
    await expect(receiveToTempFile(req([]), 100)).rejects.toMatchObject({ statusCode: 400 });
  });
});
