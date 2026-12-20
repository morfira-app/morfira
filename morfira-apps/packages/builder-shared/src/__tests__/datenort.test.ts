import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { defaultDataLocation } from '../datenort.js';

/**
 * Guard for ADR 0186: the default classification of an AI connection from its address. In-house are
 * loopback, private networks and the service names of the bundle; everything else leaves it — also a
 * missing address (the driver then talks to its provider) and an unreadable one.
 *
 * The addresses are in `shared/pii/datenort-testfaelle.json`: Core classifies its models by the same
 * rule (Core ADR-050) and runs against the same file.
 */
const SUITE_ROOT = resolve(import.meta.dirname, '../../../../..');
const FAELLE = JSON.parse(
  readFileSync(resolve(SUITE_ROOT, 'shared/pii/datenort-testfaelle.json'), 'utf8')
) as { local: string[]; external: string[] };

describe('defaultDataLocation', () => {
  it.each(FAELLE.local)('%s ist lokal', (url) => {
    expect(defaultDataLocation(url)).toBe('local');
  });

  it.each(FAELLE.external)('%s ist extern', (url) => {
    expect(defaultDataLocation(url)).toBe('external');
  });

  it('ohne Adresse ist die Verbindung extern — der Treiber spricht seinen Anbieter', () => {
    expect(defaultDataLocation(undefined)).toBe('external');
    expect(defaultDataLocation(null)).toBe('external');
  });

  it('ein Treiber mit festem Endpunkt bleibt extern, auch mit eingetragener lokaler Adresse', () => {
    expect(defaultDataLocation('http://localhost:8000', false)).toBe('external');
  });
});
