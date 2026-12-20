import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { appBundleSchema } from '@morfira/zod-schemas';

/**
 * Verifies the template bundles added in migration 072 (P1.3): each must conform to appBundleSchema
 * (otherwise importApp fails when instantiating). Like the 052 test, extracted directly from the migration
 * SQL — no duplicated JSON, no drift from the file actually applied.
 */
const sql = readFileSync(
  new URL('../../../../db/migrations/072_seed_more_app_templates.sql', import.meta.url),
  'utf8'
);

function extractBundles(text: string): unknown[] {
  const matches = [...text.matchAll(/'(\{.*\})'::jsonb/g)];
  // The seed wrote the marker under the former name; migration 323 renames it in the database.
  return matches.map((m) => {
    const { autarkiExport, ...rest } = JSON.parse(m[1]!) as Record<string, unknown>;
    return { morfiraExport: autarkiExport, ...rest };
  });
}

describe('seeded app templates (Migration 072)', () => {
  const bundles = extractBundles(sql);

  it('seeds two additional templates', () => {
    expect(bundles).toHaveLength(2);
  });

  it('every seeded bundle is appBundleSchema-conform with non-empty pages/elements', () => {
    for (const bundle of bundles) {
      const parsed = appBundleSchema.parse(bundle);
      expect(parsed.pages.length).toBeGreaterThan(0);
      expect(parsed.pages.every((p) => p.elements.length > 0)).toBe(true);
    }
  });

  it('showcases the new first-class knowledge element (P2.5)', () => {
    expect(sql).toContain('"element_type":"knowledge"');
  });
});
