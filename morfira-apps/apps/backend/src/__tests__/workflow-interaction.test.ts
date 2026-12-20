import { describe, it, expect } from 'vitest';
import {
  applyInteractionOutput,
  buildInteractionColumns,
  resolveInteractionOutputKey,
} from '../services/workflows/interaction.js';

describe('buildInteractionColumns', () => {
  it('derives read-only columns from the input rows in first-seen order', () => {
    const cols = buildInteractionColumns([{ name: 'A', amount: 1 }, { name: 'B' }], undefined);
    expect(cols.map((c) => c.key)).toEqual(['name', 'amount']);
    expect(cols.every((c) => !c.editable && !c.additional)).toBe(true);
    expect(cols[0]?.label).toBe('name');
  });

  it('applies a config column over its data column (label + editability + type)', () => {
    const cols = buildInteractionColumns([{ name: 'A' }], [
      { key: 'name', label: 'Name', editable: true, inputType: 'textarea' },
    ]);
    expect(cols).toHaveLength(1);
    expect(cols[0]).toMatchObject({ key: 'name', label: 'Name', editable: true, inputType: 'textarea' });
  });

  it('appends predefined additional columns (default editable) not present in the data', () => {
    const cols = buildInteractionColumns([{ name: 'A' }], [
      { key: 'comment', label: 'Kommentar', additional: true },
    ]);
    expect(cols.map((c) => c.key)).toEqual(['name', 'comment']);
    const comment = cols.find((c) => c.key === 'comment')!;
    expect(comment.additional).toBe(true);
    expect(comment.editable).toBe(true);
  });

  it('treats a config-only column (no data) as an additional editable column', () => {
    const cols = buildInteractionColumns([], [{ key: 'note' }]);
    expect(cols).toEqual([
      expect.objectContaining({ key: 'note', additional: true, editable: true, inputType: 'text' }),
    ]);
  });

  it('ignores non-object rows', () => {
    const cols = buildInteractionColumns([null as never, 'x' as never, { a: 1 }], undefined);
    expect(cols.map((c) => c.key)).toEqual(['a']);
  });
});

describe('resolveInteractionOutputKey', () => {
  it('prefers outputKey, then inputKey, then the default', () => {
    expect(resolveInteractionOutputKey({ outputKey: 'o', inputKey: 'i' })).toBe('o');
    expect(resolveInteractionOutputKey({ inputKey: 'i' })).toBe('i');
    expect(resolveInteractionOutputKey({})).toBe('interactionResult');
  });
});

describe('applyInteractionOutput', () => {
  it('writes the output rows array into the resolved vars key', () => {
    const vars: Record<string, unknown> = {};
    applyInteractionOutput(vars, { inputKey: 'rows' }, { rows: [{ a: 1 }] });
    expect(vars['rows']).toEqual([{ a: 1 }]);
  });

  it('falls back to the whole output when there is no rows array', () => {
    const vars: Record<string, unknown> = {};
    applyInteractionOutput(vars, { outputKey: 'res' }, { value: 42 });
    expect(vars['res']).toEqual({ value: 42 });
  });

  it('no-ops when output is undefined (e.g. an approval resume)', () => {
    const vars: Record<string, unknown> = { keep: 1 };
    applyInteractionOutput(vars, { inputKey: 'rows' }, undefined);
    expect(vars).toEqual({ keep: 1 });
  });
});
