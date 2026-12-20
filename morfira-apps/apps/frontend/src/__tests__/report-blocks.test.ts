// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { reportBlockSchema } from '@morfira/zod-schemas';

import { BLOCK_TYPES, moveBlock, newBlock } from '../features/admin/report-blocks.js';

describe('newBlock', () => {
  it('creates a valid, schema-conformant block for every palette type', () => {
    for (const type of BLOCK_TYPES) {
      const block = newBlock(type);
      expect(block.type).toBe(type);
      expect(block.id).toBeTruthy();
      // The created defaults must pass the backend schema.
      expect(reportBlockSchema.safeParse(block).success).toBe(true);
    }
  });

  it('assigns unique ids', () => {
    const ids = new Set(BLOCK_TYPES.map((t) => newBlock(t).id));
    expect(ids.size).toBe(BLOCK_TYPES.length);
  });
});

describe('moveBlock', () => {
  const blocks = [newBlock('text'), newBlock('table'), newBlock('image')];

  it('moves a block down by one', () => {
    const out = moveBlock(blocks, 0, 1);
    expect(out.map((b) => b.id)).toEqual([blocks[1]!.id, blocks[0]!.id, blocks[2]!.id]);
  });

  it('clamps out-of-range moves to a no-op', () => {
    expect(moveBlock(blocks, 0, -1)).toBe(blocks);
    expect(moveBlock(blocks, 2, 1)).toBe(blocks);
  });
});
