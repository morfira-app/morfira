import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import { describe, it, expect, vi } from 'vitest';

// The storage is a stand-in: what is checked is the row, not the disk.
const provider = {
  put: vi.fn().mockResolvedValue(undefined),
  get: vi.fn().mockResolvedValue(Buffer.from('<Invoice/>')),
  delete: vi.fn().mockResolvedValue(undefined),
  deleteApp: vi.fn().mockResolvedValue(undefined),
};
vi.mock('../services/storage/registry.js', () => ({
  getActiveStorageProvider: () => provider,
  registerStorageProvider: vi.fn(),
}));

const { storeGeneratedResource, loadResourceBytes, resourceSha256 } =
  await import('../services/resource-storage.js');

/**
 * ADR 0319 (migration 210) — every stored file carries its checksum. An original, such as an
 * incoming e-invoice, should later be provable as unchanged.
 *
 * The guard below reads the source text: **every** place that creates a row in `application_resource`
 * writes `sha256` along with it. A new storage location without a checksum would otherwise only be noticed when someone
 * needs a file as an original.
 */

const SRC = new URL('..', import.meta.url).pathname;
const tsFiles = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) return f === '__tests__' ? [] : tsFiles(p);
    return p.endsWith('.ts') ? [p] : [];
  });

describe('Prüfsumme gespeicherter Dateien', () => {
  it('resourceSha256 ist SHA-256 hex', () => {
    const bytes = Buffer.from('%PDF-1.7 x');
    expect(resourceSha256(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
  });

  it('jede INSERT INTO app.application_resource schreibt sha256 mit', () => {
    const sites: string[] = [];
    for (const f of tsFiles(SRC)) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/INSERT INTO app\.application_resource\s*\(([^)]*)\)/g)) {
        sites.push(`${f.slice(SRC.length)}: ${m[1]!.includes('sha256') ? 'ok' : 'OHNE sha256'}`);
      }
    }
    expect(sites.length).toBeGreaterThanOrEqual(4);
    expect(sites.filter((s) => !s.endsWith('ok'))).toEqual([]);
  });

  it('storeGeneratedResource legt die Prüfsumme der Bytes ab', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 7 }] });
    const bytes = Buffer.from('<Invoice/>');
    await storeGeneratedResource({ query } as unknown as PoolClient, {
      appId: 999_001,
      filename: 'r.xml',
      mimeType: 'application/xml',
      bytes,
      createdBy: 'test',
    });
    const params = query.mock.calls[0]![1] as unknown[];
    expect(params[6]).toBe(resourceSha256(bytes));
  });

  it('loadResourceBytes liefert die gespeicherte Prüfsumme mit (NULL bei alten Dateien)', async () => {
    for (const sha256 of ['c'.repeat(64), null]) {
      const query = vi.fn().mockResolvedValue({
        rows: [{ stored_name: 'x.xml', mime_type: 'application/xml', filename: 'r.xml', sha256 }],
      });
      const r = await loadResourceBytes({ query } as unknown as PoolClient, 999_001, 1);
      expect(r.sha256).toBe(sha256);
    }
  });

  it('die Migration erzwingt das Format', () => {
    const sql = readFileSync(
      new URL('../../../../db/migrations/210_resource_pruefsumme.sql', import.meta.url),
      'utf8'
    );
    expect(sql).toContain("CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$')");
  });
});
