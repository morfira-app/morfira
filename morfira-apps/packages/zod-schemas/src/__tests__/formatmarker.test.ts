import { describe, it, expect } from 'vitest';
import { appBundleSchema } from '../app-transfer.js';

/** A bundle is recognised by its format marker `morfiraExport`; without it, it is rejected. */
describe('format marker', () => {
  const kern = { application: { slug: 'a', name: 'A' }, pages: [] };

  it('reads a bundle with the marker unchanged', () => {
    expect(appBundleSchema.parse({ morfiraExport: 1, ...kern }).morfiraExport).toBe(1);
  });

  it('rejects a bundle without the marker', () => {
    expect(appBundleSchema.safeParse(kern).success).toBe(false);
  });
});
