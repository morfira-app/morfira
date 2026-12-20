import { once } from 'node:events';
import { nachweisSetzen } from './records/daten-lauf.js';
import { createReadStream } from 'node:fs';
import type { Writable } from 'node:stream';
import { Unzip, UnzipInflate, Zip, ZipDeflate, strFromU8, strToU8 } from 'fflate';
import { appBundleSchema, type AppBundle, type RecordField } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { entferneUnfertigeApp } from './app-aufraeumen.js';
import { AppError } from '../middleware/error-handler.js';
import { audit } from './audit-service.js';
import {
  buendelFuerAussen,
  exportApp,
  importApp,
  type ImportPathRewrite,
  type ImportSchemaRewrite,
} from './app-transfer.js';
import type { ImportDeactivation, ImportOrigin } from './import-vertrauen.js';
import {
  COLLECTION_NAME_PATTERN,
  FIXED_COLUMNS,
  columnIdent,
  listCollectionTables,
  requireCollectionTable,
  type CollectionTable,
} from './records/collection-table.js';
import { RecordRowError, RecordValidationError } from './records/record-schema.js';
import { writeCollection, type SeedRecord } from './records/record-store.js';

/**
 * App **with data** as a package (ADR 0241).
 *
 * A ZIP with `manifest.json` (format, tables, row counts), `bundle.json` (the known
 * app bundle without secrets) and per table `data/<table>.jsonl` — one line per record
 * `{ recordKey, data }`. JSON Lines instead of one large array, so that both sides stream: the
 * export reads via cursor in a REPEATABLE READ snapshot (numbers in the manifest and data
 * match), the import reads the ZIP stream from a temporary file — past the global
 * JSON limit of 1 MB, without holding the body in memory.
 *
 * **References:** the foreign keys check immediately (not deferrable). The export orders the tables
 * so that targets come before their references; what still points to a table not yet loaded
 * (cycle, self-reference) is first written empty and filled in at the end.
 *
 * **All or nothing:** the data run in one transaction. If it fails, the freshly
 * created app is removed again — a half import is worse than none.
 */

export const PACKAGE_FORMAT = 'morfira-app-package';
const PACKAGE_VERSION = 1;
const EXPORT_BATCH = 2000;
const IMPORT_BATCH = 1000;
/** At most this many unpacked bytes — against ZIP bombs. */
const MAX_UNPACKED_BYTES = 4 * 1024 ** 3;

export interface PackageManifest {
  format: typeof PACKAGE_FORMAT;
  version: number;
  exportedAt: string;
  app: { slug: string; name: string };
  tables: Array<{ collection: string; rows: number }>;
}

const DATA_FILE = /^data\/([a-z][a-z0-9_]{0,62})\.jsonl$/;

/** Order: targets of a reference before the tables that point to them (cycles stay in place). */
export function loadOrder(tables: Array<{ collection: string; fields: RecordField[] }>): string[] {
  const names = new Set(tables.map((t) => t.collection));
  const deps = new Map(
    tables.map((t) => [
      t.collection,
      new Set(
        t.fields
          .filter((f) => f.type === 'reference' && f.reference && names.has(f.reference.collection))
          .map((f) => f.reference!.collection)
          .filter((c) => c !== t.collection)
      ),
    ])
  );
  const out: string[] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (c: string) => {
    if (done.has(c) || visiting.has(c)) return; // cycle: filled in during import
    visiting.add(c);
    for (const d of [...(deps.get(c) ?? [])].sort()) visit(d);
    visiting.delete(c);
    done.add(c);
    out.push(c);
  };
  for (const c of [...names].sort()) visit(c);
  return out;
}

async function write(out: Writable, chunk: Uint8Array): Promise<void> {
  if (!out.write(chunk)) await once(out, 'drain');
}

/** Exports the app with all records as a ZIP stream into `out` (e.g. the HTTP response). */
export async function exportAppPackage(
  appId: number,
  out: Writable,
  username: string
): Promise<{ manifest: PackageManifest }> {
  const bundle = buendelFuerAussen(await exportApp(appId));
  const client = await pool.connect();
  const pending: Uint8Array[] = [];
  let failed: Error | null = null;
  const zip = new Zip((err, data) => {
    if (err) failed = err;
    else pending.push(data);
  });
  const drain = async () => {
    while (pending.length > 0) await write(out, pending.shift()!);
    if (failed) throw failed;
  };
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tables = await listCollectionTables(client, appId);
    const byName = new Map(tables.map((t) => [t.collection, t]));
    const order = loadOrder(
      tables.map((t) => ({ collection: t.collection, fields: t.schema.fields }))
    );
    const counts: PackageManifest['tables'] = [];
    for (const c of order) {
      const n = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM ${byName.get(c)!.ident}`
      );
      counts.push({ collection: c, rows: Number(n.rows[0]?.n ?? 0) });
    }
    const manifest: PackageManifest = {
      format: PACKAGE_FORMAT,
      version: PACKAGE_VERSION,
      exportedAt: new Date().toISOString(),
      app: { slug: bundle.application.slug, name: bundle.application.name },
      tables: counts,
    };
    for (const [name, json] of [
      ['manifest.json', manifest],
      ['bundle.json', bundle],
    ] as const) {
      const f = new ZipDeflate(name, { level: 6 });
      zip.add(f);
      f.push(strToU8(JSON.stringify(json, null, 2)), true);
      await drain();
    }
    const fixed = FIXED_COLUMNS.filter((c) => c !== 'record_key');
    for (const c of order) {
      const table = byName.get(c)!;
      const f = new ZipDeflate(`data/${c}.jsonl`, { level: 6 });
      zip.add(f);
      await client.query(
        `DECLARE paket CURSOR FOR
           SELECT record_key, to_jsonb(t) - 'record_key' - $1::text[] AS data
             FROM ${table.ident} t ORDER BY record_key`,
        [fixed]
      );
      for (;;) {
        const batch = await client.query<{ record_key: string; data: Record<string, unknown> }>(
          `FETCH ${EXPORT_BATCH} FROM paket`
        );
        const text = batch.rows
          .map((r) => JSON.stringify({ recordKey: r.record_key, data: r.data }) + '\n')
          .join('');
        const last = batch.rows.length < EXPORT_BATCH;
        f.push(strToU8(text), last);
        await drain();
        if (last) break;
      }
      await client.query('CLOSE paket');
    }
    zip.end();
    await drain();
    await client.query('COMMIT');
    out.end();
    await audit({
      appId,
      username,
      action: 'export',
      objectType: 'application',
      objectId: bundle.application.slug,
      after: { withData: true, tables: counts },
    });
    return { manifest };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

interface ReadState {
  manifest: PackageManifest | null;
  bundle: AppBundle | null;
}

/**
 * Reads the header files (`manifest.json`, `bundle.json`) — they are at the front, reading goes only up
 * to there. For the preview and as the first step of the import.
 */
export async function readPackageHead(
  file: string
): Promise<{ manifest: PackageManifest; bundle: AppBundle }> {
  const state: ReadState = { manifest: null, bundle: null };
  const stream = createReadStream(file);
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  let unpacked = 0;
  unzip.onfile = (entry) => {
    if (entry.name !== 'manifest.json' && entry.name !== 'bundle.json') return;
    const parts: Uint8Array[] = [];
    entry.ondata = (err, data, final) => {
      if (err) throw err;
      unpacked += data.length;
      if (unpacked > MAX_UNPACKED_BYTES) throw new AppError(400, 'TOO_LARGE', 'Package too large');
      parts.push(data);
      if (!final) return;
      const text = strFromU8(Buffer.concat(parts));
      if (entry.name === 'manifest.json') state.manifest = JSON.parse(text) as PackageManifest;
      else state.bundle = appBundleSchema.parse(JSON.parse(text)) as AppBundle;
    };
    entry.start();
  };
  try {
    for await (const chunk of stream) {
      unzip.push(chunk as Uint8Array);
      if (state.manifest && state.bundle) break;
    }
  } catch (err) {
    stream.destroy();
    if (err instanceof AppError) throw err;
    throw new AppError(
      400,
      'IMPORT_FAILED',
      `The package cannot be read: ${(err as Error).message}`
    );
  }
  stream.destroy();
  const format = state.manifest?.format;
  if (!state.manifest || format !== PACKAGE_FORMAT || !state.bundle) {
    throw new AppError(
      400,
      'IMPORT_FAILED',
      'Not a Morfira app package (manifest.json and bundle.json expected)'
    );
  }
  if (state.manifest.version > PACKAGE_VERSION) {
    throw new AppError(
      400,
      'IMPORT_FAILED',
      'The package was made by a newer version — update first'
    );
  }
  return { manifest: state.manifest, bundle: state.bundle };
}

interface Deferred {
  collection: string;
  recordKey: string;
  field: string;
  value: unknown;
}

/**
 * Imports a package as a **new** app: first the bundle (like the JSON import, with a bolt for
 * code and external effect, ADR 0174), then the data in one transaction. If the data fail, the
 * app is removed again.
 */
export async function importAppPackage(
  file: string,
  opts: { slug?: string; username: string; origin: ImportOrigin }
): Promise<{
  appId: number;
  slug: string;
  deactivated: ImportDeactivation[];
  schemaRewrite?: ImportSchemaRewrite;
  pathRewrite?: ImportPathRewrite;
  rows: Array<{ collection: string; rows: number }>;
}> {
  const { manifest, bundle } = await readPackageHead(file);
  const created = await importApp(bundle, {
    ...(opts.slug ? { slug: opts.slug } : {}),
    username: opts.username,
    origin: opts.origin,
  });
  const appId = created.appId;
  try {
    const rows = await loadPackageData(file, appId, manifest, opts.username);
    await audit({
      appId,
      username: opts.username,
      action: 'import',
      objectType: 'application',
      objectId: created.slug,
      after: {
        withData: true,
        origin: opts.origin,
        tables: rows,
        deactivated: created.deactivated,
        ...(created.schemaRewrite ? { schemaRewrite: created.schemaRewrite } : {}),
        ...(created.pathRewrite ? { pathRewrite: created.pathRewrite } : {}),
      },
    });
    return { ...created, rows };
  } catch (err) {
    // All or nothing: the just-created app goes away again (like "Delete app", without a follow-up question —
    // nobody has used it so far). First the schema, then the row (ADR 0497, D3).
    const schema = await pool
      .query<{
        db_schema: string | null;
      }>('SELECT db_schema FROM app.application WHERE id = $1', [appId])
      .catch((e: unknown) => {
        logger.error({ err: e, appId }, 'Cleanup after failed import: schema unknown');
        return { rows: [] as Array<{ db_schema: string | null }> };
      });
    await entferneUnfertigeApp(appId, schema.rows[0]?.db_schema ?? null);
    // Like the file import (RECORD_INVALID with findings) — the interface translates them.
    if (err instanceof RecordRowError) {
      throw new AppError(400, 'RECORD_INVALID', `Data not imported — ${err.message}`, {
        record: { number: err.record, issues: err.issues },
      });
    }
    if (err instanceof RecordValidationError) {
      throw new AppError(400, 'RECORD_INVALID', `Data not imported — ${err.message}`, {
        record: { issues: err.issues },
      });
    }
    throw err;
  }
}

async function loadPackageData(
  file: string,
  appId: number,
  manifest: PackageManifest,
  username: string
): Promise<Array<{ collection: string; rows: number }>> {
  const known = new Set(manifest.tables.map((t) => t.collection));
  const client = await pool.connect();
  const loaded = new Set<string>();
  const deferred: Deferred[] = [];
  const counts = new Map<string, number>();
  const tables = new Map<string, CollectionTable>();
  let pending: Array<{ collection: string; line: string }> = [];
  let carry = '';
  let current: string | null = null;
  let unpacked = 0;
  let error: unknown = null;

  const tableOf = async (c: string) => {
    let t = tables.get(c);
    if (!t) {
      t = await requireCollectionTable(client, appId, c);
      tables.set(c, t);
    }
    return t;
  };

  /** Writes the collected rows — references to what is not yet loaded first empty. */
  const flush = async () => {
    const rows = pending;
    pending = [];
    let i = 0;
    while (i < rows.length) {
      const c = rows[i]!.collection;
      const group: SeedRecord[] = [];
      const table = await tableOf(c);
      const later = table.schema.fields.filter(
        (f) =>
          f.type === 'reference' &&
          f.reference &&
          (f.reference.collection === c || !loaded.has(f.reference.collection))
      );
      while (i < rows.length && rows[i]!.collection === c) {
        const parsed = JSON.parse(rows[i]!.line) as {
          recordKey?: string;
          data?: Record<string, unknown>;
        };
        const data = { ...(parsed.data ?? {}) };
        for (const f of later) {
          const v = data[f.name];
          if (v !== undefined && v !== null && v !== '') {
            deferred.push({
              collection: c,
              recordKey: String(parsed.recordKey),
              field: f.name,
              value: v,
            });
            data[f.name] = null;
          }
        }
        group.push({ ...(parsed.recordKey ? { recordKey: parsed.recordKey } : {}), data });
        i += 1;
      }
      await writeCollection(client, appId, c, group, {
        mode: 'upsert',
        onInvalid: 'abort',
        changedBy: username,
      });
      counts.set(c, (counts.get(c) ?? 0) + group.length);
    }
  };

  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (entry) => {
    const m = DATA_FILE.exec(entry.name);
    if (!m || !known.has(m[1]!) || !COLLECTION_NAME_PATTERN.test(m[1]!)) return;
    const collection = m[1]!;
    entry.ondata = (err, data, final) => {
      if (err) {
        error = err;
        return;
      }
      unpacked += data.length;
      if (unpacked > MAX_UNPACKED_BYTES) {
        error = new AppError(400, 'TOO_LARGE', 'Package too large');
        return;
      }
      if (current !== collection) {
        carry = '';
        current = collection;
      }
      const text = carry + strFromU8(data);
      const lines = text.split('\n');
      carry = final ? '' : (lines.pop() ?? '');
      for (const line of lines) if (line.trim()) pending.push({ collection, line });
      if (final) {
        if (carry.trim()) pending.push({ collection, line: carry });
        pending.push({ collection: `\u0000done:${collection}`, line: '' });
      }
    };
    entry.start();
  };

  /** Processes what was unpacked — table ends mark "loaded". */
  const processPending = async () => {
    const batch = pending;
    pending = [];
    let start = 0;
    for (let k = 0; k <= batch.length; k++) {
      const end = k === batch.length || batch[k]!.collection.startsWith('\u0000done:');
      if (!end) continue;
      pending = batch.slice(start, k);
      await flush();
      if (k < batch.length) loaded.add(batch[k]!.collection.slice('\u0000done:'.length));
      start = k + 1;
    }
  };

  try {
    await client.query('BEGIN');
    await nachweisSetzen(client, { username });
    const stream = createReadStream(file);
    for await (const chunk of stream) {
      unzip.push(chunk as Uint8Array);
      if (error) throw error;
      if (pending.length >= IMPORT_BATCH) await processPending();
    }
    await processPending();
    // Fill in what pointed to a not-yet-loaded table on the first pass.
    for (const d of deferred) {
      const table = await tableOf(d.collection);
      await client.query(
        `UPDATE ${table.ident} SET ${columnIdent(d.field)} = $2 WHERE record_key = $1`,
        [d.recordKey, d.value]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return manifest.tables.map((t) => ({
    collection: t.collection,
    rows: counts.get(t.collection) ?? 0,
  }));
}
