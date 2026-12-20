import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Guard for the product name (ADR 0365).
 *
 * Since 2026-10-31 the product is called “Morfira”. The brand spelling `autarKI` may no longer appear in any text
 * that users, admins or language models read. Technical identifiers are written in lowercase
 * (`@morfira/…`, `autarkiExport`) and therefore do not fall under the search.
 *
 * What is checked are the sources of visible texts, not the whole tree: ADRs, old migrations and
 * audit reports describe what applied at their time, and stay unchanged.
 */

// Repo root of the apps: apps/backend/src/__tests__ → four levels up.
const APPS = resolve(import.meta.dirname, '..', '..', '..', '..');

const QUELLEN = [
  'apps/frontend/src',
  'apps/frontend/index.html',
  'apps/frontend/public/manifest.webmanifest',
  'apps/backend/src',
  'bundles/wissen',
  'bundles/core-console',
  'db/help-content',
  'db/templates',
  'docs/help',
];

function dateien(pfad: string): string[] {
  const voll = join(APPS, pfad);
  if (!statSync(voll).isDirectory()) return [voll];
  return readdirSync(voll, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

describe('Produktname', () => {
  it('kein sichtbarer Text nennt noch „autarKI“', () => {
    const treffer = QUELLEN.flatMap(dateien)
      .filter((f) => !f.endsWith('produktname-morfira.test.ts'))
      .filter((f) => readFileSync(f, 'utf8').includes('autarKI'))
      .map((f) => relative(APPS, f));
    expect(treffer).toEqual([]);
  });
});
