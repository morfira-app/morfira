import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { appBundleSchema } from '@morfira/zod-schemas';

/**
 * Verifies the template bundles seeded in migration 052: each must conform to appBundleSchema
 * (otherwise importApp fails when instantiating). The bundles are extracted directly from the migration
 * SQL — no duplicated JSON, no drift from the file actually applied.
 */
const sql = readFileSync(
  new URL('../../../../db/migrations/052_seed_app_templates.sql', import.meta.url),
  'utf8'
);

function extractBundles(text: string): unknown[] {
  // Each template is on one line as '<json>'::jsonb (greedy up to the last } before '::jsonb).
  const matches = [...text.matchAll(/'(\{.*\})'::jsonb/g)];
  // The seed wrote the marker under the former name; migration 323 renames it in the database.
  return matches.map((m) => {
    const { autarkiExport, ...rest } = JSON.parse(m[1]!) as Record<string, unknown>;
    return { morfiraExport: autarkiExport, ...rest };
  });
}

describe('seeded app templates (Migration 052)', () => {
  const bundles = extractBundles(sql);

  it('seeds three templates', () => {
    expect(bundles).toHaveLength(3);
  });

  it('every seeded bundle is appBundleSchema-conform', () => {
    for (const bundle of bundles) {
      expect(() => appBundleSchema.parse(bundle)).not.toThrow();
    }
  });

  it('every bundle has at least one page with at least one element', () => {
    for (const bundle of bundles) {
      const parsed = appBundleSchema.parse(bundle);
      expect(parsed.pages.length).toBeGreaterThan(0);
      expect(parsed.pages.every((p) => p.elements.length > 0)).toBe(true);
    }
  });
});
