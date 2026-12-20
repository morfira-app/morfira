import { describe, it, expect } from 'vitest';
import { maskSecretPaths } from '../geheime-pfade.js';
import { redact } from '../redact.js';

/**
 * Guard for ADR 0184: addresses whose path is itself the secret are masked to their route pattern —
 * in one place for server loggers, error buffers and the browser's redaction.
 */

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718';
const ABLAGENAME = '3f0c9a2e-7d41-4b8e-9c55-1a2b3c4d5e6f.png';

describe('maskSecretPaths', () => {
  it('maskiert den Webhook-Token zum Muster', () => {
    expect(maskSecretPaths(`/api/hooks/${TOKEN}`)).toBe('/api/hooks/:token');
  });

  it('maskiert den Ablagenamen der Capability-Adresse, die App-Kennung bleibt', () => {
    expect(maskSecretPaths(`/api/resources/12/by-name/${ABLAGENAME}`)).toBe(
      '/api/resources/12/by-name/:storedName'
    );
  });

  it('findet die Adresse auch mitten im Text, mit Ursprung und Query', () => {
    expect(maskSecretPaths(`POST https://host.invalid/api/hooks/${TOKEN}?x=1 schlug fehl`)).toBe(
      'POST https://host.invalid/api/hooks/:token?x=1 schlug fehl'
    );
    expect(maskSecretPaths(`"/api/hooks/${TOKEN}" und "/api/hooks/${TOKEN}"`)).toBe(
      '"/api/hooks/:token" und "/api/hooks/:token"'
    );
  });

  it('lässt gewöhnliche Pfade unverändert — auch die abzählbare Ressourcen-Adresse', () => {
    for (const pfad of [
      '/api/apps/3/pages/kunden',
      '/api/resources/12/34',
      '/api/hooks',
      '/api/apps/:appId/pages/:slug',
      '/apps/3/kunden',
    ]) {
      expect(maskSecretPaths(pfad)).toBe(pfad);
    }
  });
});

describe('redact maskiert Geheimnis-Pfade mit', () => {
  it('ein Hex-Token fiel vorher durch jedes Muster', () => {
    expect(redact(`Abruf von /api/hooks/${TOKEN} fehlgeschlagen`)).toBe(
      'Abruf von /api/hooks/:token fehlgeschlagen'
    );
  });
});
