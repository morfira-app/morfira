// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { parseAiFillReply, buildAiFillUserPrompt, AI_FILL_MAX_ROWS } from '../ai-fill.js';
import { setComment, buildSheet } from '../spreadsheet-model.js';

describe('parseAiFillReply (ADR 0053)', () => {
  it('parses a bare JSON array and coerces entries to strings', () => {
    expect(parseAiFillReply('["a", 2, null]', 3)).toEqual(['a', '2', '']);
  });

  it('tolerates markdown fences and surrounding prose', () => {
    const reply = 'Gerne!\n```json\n["privat","geschäftlich"]\n```\nFertig.';
    expect(parseAiFillReply(reply, 2)).toEqual(['privat', 'geschäftlich']);
  });

  it('caps to the expected length and rejects non-arrays', () => {
    expect(parseAiFillReply('["a","b","c"]', 2)).toEqual(['a', 'b']);
    expect(parseAiFillReply('{"a":1}', 1)).toBeNull();
    expect(parseAiFillReply('kein json', 1)).toBeNull();
    expect(parseAiFillReply('[kaputt', 1)).toBeNull();
  });
});

describe('ai fill prompts', () => {
  it('embeds instruction, row count and data', () => {
    const prompt = buildAiFillUserPrompt('Kategorisiere', [{ a: 1 }, { a: 2 }]);
    expect(prompt).toContain('Kategorisiere');
    expect(prompt).toContain('(2)');
    expect(prompt).toContain('[{"a":1},{"a":2}]');
    expect(AI_FILL_MAX_ROWS).toBe(200);
  });
});

describe('setComment (ADR 0053)', () => {
  it('sets, overwrites and removes comments immutably', () => {
    const sheet = buildSheet({ name: 'S', blankRows: 2, blankCols: 2 });
    const withComment = setComment(sheet, 0, 1, 'prüfen!', 'erika');
    expect(withComment.comments?.['0:1']?.text).toBe('prüfen!');
    expect(withComment.comments?.['0:1']?.author).toBe('erika');
    expect(sheet.comments).toBeUndefined();

    const removed = setComment(withComment, 0, 1, '  ', 'erika');
    expect(removed.comments).toBeUndefined();
  });
});
