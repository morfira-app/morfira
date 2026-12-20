import { describe, it, expect } from 'vitest';
import { appBundleSchema } from '../app-transfer.js';

/**
 * A bundle must carry the **stored calculation rules** (ADR 0068) along. Without them the
 * import does create every action, but one with `js_transform` fails on its first run on a
 * function that never existed in the target instance — so the error appears only in operation, not
 * at import.
 */

const minimal = {
  morfiraExport: 1 as const,
  application: { slug: 'demo', name: 'Demo' },
  pages: [],
};

describe('appBundleSchema — jsFunctions', () => {
  it('nimmt eine Funktion mit Code und Beschreibung an', () => {
    const r = appBundleSchema.safeParse({
      ...minimal,
      jsFunctions: [
        {
          name: 'council_config',
          description: 'Baut die Council-Config',
          code: 'function transform(i){ return i }',
          inputExample: { a: 1 },
          timeoutMs: 1000,
          isActive: true,
        },
      ],
    });
    expect(r.success).toBe(true);
  });

  it('bleibt ohne das Feld gültig — alte Bündel importieren weiter', () => {
    expect(appBundleSchema.safeParse(minimal).success).toBe(true);
  });

  it('verlangt Name und Code — eine Funktion ohne Code wäre eine leere Zusage', () => {
    const ohneCode = appBundleSchema.safeParse({
      ...minimal,
      jsFunctions: [{ name: 'f', code: '' }],
    });
    expect(ohneCode.success).toBe(false);
    const ohneName = appBundleSchema.safeParse({
      ...minimal,
      jsFunctions: [{ name: '', code: 'function transform(i){return i}' }],
    });
    expect(ohneName.success).toBe(false);
  });
});
