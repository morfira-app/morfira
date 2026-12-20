// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildConfigPatch, getConfigValue } from '../features/page-editor/config-path.js';

describe('getConfigValue', () => {
  const config = { columns: [1, 2], options: { pagination: false, pageSize: 50 } };

  it('reads flat and nested paths', () => {
    expect(getConfigValue(config, 'columns')).toEqual([1, 2]);
    expect(getConfigValue(config, 'options.pageSize')).toBe(50);
    expect(getConfigValue(config, 'options.pagination')).toBe(false);
  });

  it('returns undefined for missing paths', () => {
    expect(getConfigValue(config, 'options.missing')).toBeUndefined();
    expect(getConfigValue(config, 'nope.deep')).toBeUndefined();
    expect(getConfigValue({}, 'options.x')).toBeUndefined();
  });
});

describe('buildConfigPatch', () => {
  it('keeps flat keys flat', () => {
    expect(buildConfigPatch({}, 'columns', [1])).toEqual({ columns: [1] });
  });

  it('nests a dotted key under its parent', () => {
    expect(buildConfigPatch({}, 'options.pagination', false)).toEqual({
      options: { pagination: false },
    });
  });

  it('preserves sibling keys under the same parent', () => {
    const config = { options: { pageSize: 50, striped: true } };
    expect(buildConfigPatch(config, 'options.pagination', false)).toEqual({
      options: { pageSize: 50, striped: true, pagination: false },
    });
  });

  it('replaces a stale flat dotted key by writing the nested shape', () => {
    // A config left over from the old flat-write bug still produces correct nesting.
    const config = { 'options.pagination': true } as Record<string, unknown>;
    expect(buildConfigPatch(config, 'options.pageSize', 25)).toEqual({
      options: { pageSize: 25 },
    });
  });

  it('handles deeper paths', () => {
    const config = { options: { editing: { saveActionId: 1 } } };
    expect(buildConfigPatch(config, 'options.editing.addRow', { actionId: 2 })).toEqual({
      options: { editing: { saveActionId: 1, addRow: { actionId: 2 } } },
    });
  });
});
