import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadBuildTimePlugins,
  parsePluginSpecifiers,
  isPluginLoaded,
  getLoadedPlugin,
  listLoadedPlugins,
  __resetLoadedPlugins,
} from '../services/plugins/index.js';
import { getFileParser } from '../services/file-parsers/registry.js';
import type { BuildTimePlugin } from '../services/plugins/types.js';

/**
 * Build-time plugin loader (Agentic Low Code, stage C / AL7, ADR 0003/0032). The dynamic import
 * is injectable, so that the loader can be tested without real module loading.
 */

afterEach(() => {
  __resetLoadedPlugins();
  vi.restoreAllMocks();
});

describe('parsePluginSpecifiers', () => {
  it('splits a comma list, trims, and drops empties', () => {
    expect(parsePluginSpecifiers(' a , b ,,  c ')).toEqual(['a', 'b', 'c']);
    expect(parsePluginSpecifiers('')).toEqual([]);
    expect(parsePluginSpecifiers(undefined)).toEqual([]);
  });
});

describe('loadBuildTimePlugins (AL7)', () => {
  it('imports a plugin, calls register() with the real registry api, and records it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugin: BuildTimePlugin = {
      key: 'tsv-test',
      version: '1.2.3',
      register: (api) => {
        api.registerFileParser({
          format: 'tsv-test',
          label: 'TSV Test',
          parse: () => [{ data: { ok: true } }],
        });
      },
    };
    const loaded = await loadBuildTimePlugins(['x'], async () => ({ default: plugin }));

    expect(loaded).toEqual([{ key: 'tsv-test', version: '1.2.3', source: 'x' }]);
    expect(isPluginLoaded('tsv-test')).toBe(true);
    expect(getLoadedPlugin('tsv-test')?.version).toBe('1.2.3');
    expect(listLoadedPlugins().map((p) => p.key)).toContain('tsv-test');
    // The curated api wires straight into the existing registry (no new seam path):
    expect(getFileParser('tsv-test')?.label).toBe('TSV Test');
  });

  it('accepts a `plugin` named export as well as default', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plugin: BuildTimePlugin = { key: 'named', version: '0.1.0', register: () => {} };
    await loadBuildTimePlugins(['y'], async () => ({ plugin }));
    expect(isPluginLoaded('named')).toBe(true);
  });

  it('rejects a plugin with a non-kebab key (fail-fast)', async () => {
    await expect(
      loadBuildTimePlugins(['z'], async () => ({ default: { key: 'Bad_Key', version: '1.0.0', register: () => {} } }))
    ).rejects.toThrow(/invalid key/);
    expect(isPluginLoaded('Bad_Key')).toBe(false);
  });

  it('rejects a plugin with a non-semver version', async () => {
    await expect(
      loadBuildTimePlugins(['z'], async () => ({ default: { key: 'ok', version: 'v1', register: () => {} } }))
    ).rejects.toThrow(/version/);
  });

  it('rejects a plugin without a register function', async () => {
    await expect(
      loadBuildTimePlugins(['z'], async () => ({ default: { key: 'ok', version: '1.0.0' } }))
    ).rejects.toThrow(/register/);
  });

  it('wraps an import failure with the specifier', async () => {
    await expect(
      loadBuildTimePlugins(['@acme/missing'], async () => {
        throw new Error('module not found');
      })
    ).rejects.toThrow(/failed to import build-time plugin '@acme\/missing'.*module not found/);
  });
});
