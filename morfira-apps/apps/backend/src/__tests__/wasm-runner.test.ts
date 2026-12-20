import { describe, it, expect } from 'vitest';
import { runWasmTransform } from '../services/skills/sandbox/wasm-runner.js';

/** Hand-encoded + verified WASM modules (see ABI in wasm-runner.ts). */
const hex = (s: string) =>
  Uint8Array.from(
    s
      .trim()
      .split(/\s+/)
      .map((b) => parseInt(b, 16))
  );

// imports env.memory, exports transform(len)->len  (identity: output = input at offset 0)
const ECHO = hex(`
00 61 73 6d 01 00 00 00
01 06 01 60 01 7f 01 7f
02 0f 01 03 65 6e 76 06 6d 65 6d 6f 72 79 02 00 01
03 02 01 00
07 0d 01 09 74 72 61 6e 73 66 6f 72 6d 00 00
0a 06 01 04 00 20 00 0b`);

// transform infinite-loops → must be killed by the timeout
const LOOP = hex(`
00 61 73 6d 01 00 00 00
01 06 01 60 01 7f 01 7f
02 0f 01 03 65 6e 76 06 6d 65 6d 6f 72 79 02 00 01
03 02 01 00
07 0d 01 09 74 72 61 6e 73 66 6f 72 6d 00 00
0a 0a 01 08 00 03 40 0c 00 0b 00 0b`);

// imports a host FUNCTION (env.log) → must be rejected (no net/fs/time imports allowed)
const IMPORT_FN = hex(`
00 61 73 6d 01 00 00 00 01 04 01 60 00 00
02 0b 01 03 65 6e 76 03 6c 6f 67 00 00`);

// no imports at all (must import env.memory) → rejected
const NO_MEMORY = hex(`
00 61 73 6d 01 00 00 00
01 06 01 60 01 7f 01 7f
03 02 01 00
07 0d 01 09 74 72 61 6e 73 66 6f 72 6d 00 00
0a 06 01 04 00 20 00 0b`);

describe('WASM sandbox runner (Stufe C / AL5)', () => {
  it('round-trips JSON through a pure transform (and is deterministic)', async () => {
    const input = { rows: [{ a: 1 }, { a: 2 }], params: { k: 'v' } };
    const out1 = await runWasmTransform(ECHO, input);
    const out2 = await runWasmTransform(ECHO, input);
    expect(out1).toEqual(input);
    expect(out2).toEqual(out1); // deterministic — no clock/random/IO in the sandbox
  });

  it('kills an infinite loop via the timeout (no event-loop block)', async () => {
    await expect(runWasmTransform(LOOP, { rows: [] }, { timeoutMs: 200 })).rejects.toThrow(
      /timed out/
    );
  });

  it('rejects a module that imports a host function (no net/fs/time)', async () => {
    await expect(runWasmTransform(IMPORT_FN, {})).rejects.toThrow(/disallowed wasm import/);
  });

  it('rejects a module that does not import the host-bounded memory', async () => {
    await expect(runWasmTransform(NO_MEMORY, {})).rejects.toThrow(/must import env\.memory/);
  });

  it('rejects invalid wasm bytes cleanly', async () => {
    await expect(runWasmTransform(new Uint8Array([0, 1, 2, 3]), {})).rejects.toThrow(
      /invalid wasm/
    );
  });

  it('rejects input larger than the sandbox memory', async () => {
    const big = { rows: [{ blob: 'x'.repeat(80_000) }] }; // > 1 page (64 KiB)
    await expect(runWasmTransform(ECHO, big, { maxPages: 1 })).rejects.toThrow(/exceeds sandbox/);
  });
});
