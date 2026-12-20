import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/steps-wasm.js'); // registers `wasm_transform`
const { getStepHandler } = await import('../services/actions/registry.js');

const hex = (s: string) =>
  Uint8Array.from(
    s
      .trim()
      .split(/\s+/)
      .map((b) => parseInt(b, 16))
  );
// imports env.memory, writes "[]" at offset 0 and returns 2 → a (constant) rows transform
const CONST = hex(`
00 61 73 6d 01 00 00 00
01 06 01 60 01 7f 01 7f
02 0f 01 03 65 6e 76 06 6d 65 6d 6f 72 79 02 00 01
03 02 01 00
07 0d 01 09 74 72 61 6e 73 66 6f 72 6d 00 00
0a 16 01 14 00 41 00 41 db 00 3a 00 00 41 01 41 dd 00 3a 00 00 41 02 0b`);
const CONST_B64 = Buffer.from(CONST).toString('base64');

const clientQuery = vi.fn();
function makeCtx(rows: unknown) {
  const vars: Record<string, unknown> = { rows };
  return {
    context: { params: {}, page: { elements: {} }, vars } as unknown as ContextTree,
    vars,
    isAdmin: false,
    dryRun: false,
    signal: new AbortController().signal,
    client: { query: clientQuery },
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

beforeEach(() => clientQuery.mockReset());

const STEP = {
  type: 'wasm_transform',
  fn: 'demo',
  sourceKey: 'rows',
  resultKey: 'out',
  onError: 'abort',
};

describe('wasm_transform step (Stufe C / AL5)', () => {
  it('loads the module only when the skill is active AND holds compute:wasm, then runs it', async () => {
    clientQuery.mockResolvedValueOnce({ rows: [{ wasm: CONST_B64 }], rowCount: 1 });
    const ctx = makeCtx([{ a: 1 }]);
    const result = await getStepHandler('wasm_transform')!(STEP as never, ctx as never);
    expect(result.output).toEqual([]); // CONST guest returns []
    // the lookup join gates on status='active' AND a compute:wasm grant
    const sql = clientQuery.mock.calls[0]![0] as string;
    expect(sql).toContain("g.capability = 'compute:wasm'");
    expect(sql).toContain("s.status = 'active'");
  });

  it('fails deterministically when no granted/active module matches (no bypass)', async () => {
    clientQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(
      getStepHandler('wasm_transform')!(STEP as never, makeCtx([{ a: 1 }]) as never)
    ).rejects.toThrow(/not found.*compute:wasm grant|compute:wasm/);
  });

  it('rejects a non-array source', async () => {
    await expect(
      getStepHandler('wasm_transform')!(STEP as never, makeCtx('not-an-array') as never)
    ).rejects.toThrow(/not an array/);
  });
});
