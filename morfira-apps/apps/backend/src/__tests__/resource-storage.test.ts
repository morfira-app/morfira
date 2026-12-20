import { describe, it, expect } from 'vitest';
import { isAllowedMime, extForMime, safeStoredName } from '../services/resource-storage.js';
import { resourcePath } from '../services/storage/providers/local.js';

describe('resource-storage pure helpers (R5)', () => {
  it('allows only the image MIME allowlist', () => {
    expect(isAllowedMime('image/png')).toBe(true);
    expect(isAllowedMime('image/svg+xml')).toBe(true);
    expect(isAllowedMime('application/pdf')).toBe(false);
    expect(isAllowedMime('text/html')).toBe(false);
  });

  it('maps MIME to a canonical extension', () => {
    expect(extForMime('image/jpeg')).toBe('.jpg');
    expect(extForMime('image/webp')).toBe('.webp');
    expect(extForMime('application/zip')).toBe('');
  });

  it('safeStoredName uses a uuid + the MIME extension', () => {
    const name = safeStoredName('image/png');
    expect(name).toMatch(/^[0-9a-f-]{36}\.png$/);
  });

  it('resourcePath strips path traversal from the stored name', () => {
    const p = resourcePath(7, '../../etc/passwd');
    // basename() collapses the traversal — the file stays inside the app folder.
    expect(p.endsWith('/7/passwd')).toBe(true);
    expect(p.includes('..')).toBe(false);
  });
});
