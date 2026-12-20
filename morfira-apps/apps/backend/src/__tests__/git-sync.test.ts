import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../services/app-transfer.js', () => ({
  exportApp: vi.fn(),
  importApp: vi.fn(),
  buendelFuerAussen: (b: unknown) => b,
}));

import { exportApp } from '../services/app-transfer.js';
import {
  canonicalJson,
  exportAppToDir,
  importAppFromDir,
  gitPushSteps,
} from '../services/git-sync.js';

describe('git-sync (P3.7r)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('canonicalJson is deterministic (sorted keys, 2-space indent, trailing newline)', () => {
    const a = canonicalJson({ b: 1, a: { d: 2, c: 3 }, arr: [{ y: 1, x: 2 }] });
    const b = canonicalJson({ arr: [{ x: 2, y: 1 }], a: { c: 3, d: 2 }, b: 1 });
    expect(a).toBe(b); // key order in the input does not matter
    expect(a.endsWith('\n')).toBe(true);
    expect(a).toContain('  "a": {');
  });

  it('exportAppToDir writes a canonical <slug>.json', async () => {
    const bundle = { morfiraExport: 1, application: { slug: 'shop', name: 'Shop' }, pages: [] };
    (exportApp as unknown as Mock).mockResolvedValue(bundle);
    const dir = await mkdtemp(join(tmpdir(), 'git-sync-'));

    const result = await exportAppToDir(7, dir);
    expect(result.slug).toBe('shop');

    const written = await readFile(join(dir, 'shop.json'), 'utf8');
    expect(written).toBe(canonicalJson(bundle));
  });

  it('importAppFromDir throws 404 for a missing bundle file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'git-sync-'));
    await expect(importAppFromDir(dir, 'nope', { username: 'u' })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('gitPushSteps is add → commit(-m message) → push (message passed as a discrete arg)', () => {
    expect(gitPushSteps('sync $(whoami)')).toEqual([
      ['add', '-A'],
      ['commit', '-m', 'sync $(whoami)'],
      ['push'],
    ]);
  });
});
