import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

/**
 * A shipped bundle carries no identifiers of an instance.
 *
 * Identifiers (`httpConnectorId`, `actionId`, `connectionId` …) apply only in the database from which
 * it was exported. The transfer translates them into names — where it did not, the number stayed
 * and pointed into nothing on every other instance. That is how `httpConnectorId: 50` lay for months in the
 * Core console fragment, and five pages loaded nothing. Exempt is `elementId` in the
 * layouts: that is the element's index in the bundle, not a database identifier.
 */

const bundlesDir = fileURLToPath(new URL('../../../../bundles/', import.meta.url));
// A folder with `_` at the start is not a delivery (that is how the archive `_archiv` lay there until 2026-12).
const bundles = readdirSync(bundlesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => `${bundlesDir}${d.name}/${d.name}.json`)
  .filter((f) => existsSync(f));

function numericIds(node: unknown, path: string, out: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((v, i) => numericIds(v, `${path}[${i}]`, out));
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (/Id$/.test(key) && key !== 'elementId' && typeof value === 'number') {
      out.push(`${path}.${key} = ${value}`);
    }
    numericIds(value, `${path}.${key}`, out);
  }
}

describe('Ausgelieferte Bündel sind instanzfrei', () => {
  it('findet die Bündel überhaupt', () => {
    expect(bundles.length).toBeGreaterThanOrEqual(2);
  });

  it.each(bundles.map((f) => [f.slice(bundlesDir.length), f]))(
    '%s enthält keine numerische Instanz-Kennung',
    (_name, file) => {
      const funde: string[] = [];
      numericIds(JSON.parse(readFileSync(file, 'utf8')), '', funde);
      expect(funde).toEqual([]);
    }
  );
});
