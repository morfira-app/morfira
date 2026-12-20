import { describe, it, expect } from 'vitest';

import { parseJsonReply } from '../services/ai/data-enrich.js';
import type { LlmChatResult } from '../services/ai/providers/types.js';

const reply = (text: string): LlmChatResult => ({ text }) as LlmChatResult;

describe('parseJsonReply (pure — KI-Datenanreicherung)', () => {
  it('parses plain JSON', () => {
    expect(parseJsonReply(reply('[{"index":0,"category":"Bug"}]'))).toEqual([
      { index: 0, category: 'Bug' },
    ]);
  });

  it('strips ```json fences', () => {
    expect(parseJsonReply(reply('```json\n{"a":1}\n```'))).toEqual({ a: 1 });
  });

  it('falls back to the first {...}/[...] block in surrounding prose', () => {
    expect(parseJsonReply(reply('Hier das Ergebnis: [{"index":1}] — fertig.'))).toEqual([
      { index: 1 },
    ]);
  });

  it('returns null when nothing parseable is found', () => {
    expect(parseJsonReply(reply('keine daten'))).toBeNull();
  });
});
