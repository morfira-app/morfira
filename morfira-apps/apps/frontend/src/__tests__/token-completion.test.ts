// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { completeTokenAt } from '../features/page-editor/token-completion.js';

describe('completeTokenAt', () => {
  it('returns null when the cursor is not inside a token', () => {
    expect(completeTokenAt('SELECT * FROM t', [])).toBeNull();
    expect(completeTokenAt('', [])).toBeNull();
  });

  it('returns null when the nearest token is already closed', () => {
    expect(completeTokenAt('WHERE id = ${params.x}', [])).toBeNull();
  });

  it('offers scopes and page element refs inside an open token', () => {
    const res = completeTokenAt('WHERE id = ${pa', ['sel', 'date']);
    expect(res).not.toBeNull();
    expect(res!.from).toBe('WHERE id = ${'.length);
    expect(res!.options).toContain('params.');
    expect(res!.options).toContain('page.elements.sel.value');
    expect(res!.options).toContain('page.elements.date.value');
  });

  it('uses the last open token when several exist', () => {
    const res = completeTokenAt("a = ${params.a} AND b = ${pag", []);
    expect(res!.from).toBe("a = ${params.a} AND b = ${".length);
    expect(res!.options).toContain('page.');
  });
});
