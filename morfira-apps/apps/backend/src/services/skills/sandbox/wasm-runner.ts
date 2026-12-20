import { Worker } from 'node:worker_threads';

import { withSandboxSlot } from './worker-slots.js';

/**
 * WASM sandbox for **pure** transform functions (Agentic Low Code, level C / AL5, ADR 0032).
 * Safely closes the deliberately left-open "no eval" gap: a pure, resource-limited
 * function `(rows, params) → rows` with no access to network, file system, time or process.
 *
 * **Security model:**
 *  - **Empty host-import set:** the only allowed import is a host-provided, **bounded** linear
 *    memory (`env.memory`). Every function import (network/FS/time) is rejected before
 *    execution — the guest cannot call anything.
 *  - **Timeout:** execution runs in a **worker thread**; an endless loop is hard-aborted after
 *    `timeoutMs` by `worker.terminate()` (no blocking of the event loop).
 *  - **Memory cap:** the host memory has a hard `maximum` (pages); a `memory.grow` beyond it
 *    fails in the guest. The input size is additionally capped.
 *  - **Determinism:** no clock/random/IO import ⇒ same input ⇒ same output.
 *
 * **ABI (small, guest-implementable):** the module **imports** `env.memory` and **exports**
 * `transform(inputLen: i32) -> i32`. The host writes the UTF-8 JSON input at offset 0 and calls
 * `transform(len)`; the return value is the output length (≥ 0) or negative on a guest error; the
 * host reads the UTF-8 JSON output from `[0, outLen)`.
 */

export interface WasmRunOptions {
  timeoutMs?: number;
  maxPages?: number;
}

const DEFAULT_TIMEOUT_MS = 1000;
const DEFAULT_MAX_PAGES = 256; // 256 * 64 KiB = 16 MiB hard upper bound
const WASM_PAGE_BYTES = 65536;

/** Worker source (pure JS, eval): instantiates the module with **only** the host memory and calls transform. */
const WORKER_SOURCE = `
const { workerData, parentPort } = require('node:worker_threads');
try {
  const { wasm, inputBytes, maxPages } = workerData;
  const memory = new WebAssembly.Memory({ initial: 1, maximum: maxPages });
  const instance = new WebAssembly.Instance(new WebAssembly.Module(wasm), { env: { memory } });
  const transform = instance.exports.transform;
  if (typeof transform !== 'function') throw new Error('module does not export transform()');
  if (inputBytes.length > memory.buffer.byteLength) {
    throw new Error('input exceeds sandbox memory');
  }
  new Uint8Array(memory.buffer).set(inputBytes, 0);
  const outLen = transform(inputBytes.length);
  if (typeof outLen !== 'number' || outLen < 0) throw new Error('guest signaled an error');
  if (outLen > memory.buffer.byteLength) throw new Error('guest returned an out-of-bounds length');
  const out = Buffer.from(memory.buffer.slice(0, outLen)).toString('utf8');
  parentPort.postMessage({ ok: true, out: out });
} catch (e) {
  parentPort.postMessage({ ok: false, error: String((e && e.message) || e) });
}
`;

/**
 * Allows **only** the import `env.memory` (kind memory). Every function/foreign import
 * (network/FS/time) ⇒ rejection before anything is executed. Also requires that the module imports the
 * host memory (so that the memory cap binds).
 */
// `WebAssembly` is a global value in Node, but in the backend tsconfig `lib` it is only declared as a namespace
// (type). Grab the runtime value via a typed `globalThis` (no DOM lib needed).
interface WasmImportDesc {
  module: string;
  name: string;
  kind: string;
}
const WasmModule = (
  globalThis as unknown as {
    WebAssembly: {
      Module: {
        new (bytes: Uint8Array): object;
        imports(m: object): ReadonlyArray<WasmImportDesc>;
      };
    };
  }
).WebAssembly.Module;

function assertSandboxImports(wasm: Uint8Array): void {
  let module: object;
  try {
    module = new WasmModule(wasm);
  } catch (err) {
    throw new Error(`invalid wasm module: ${err instanceof Error ? err.message : String(err)}`, {
      cause: err,
    });
  }
  const imports = WasmModule.imports(module);
  let hasMemory = false;
  for (const imp of imports) {
    if (imp.module === 'env' && imp.name === 'memory' && imp.kind === 'memory') {
      hasMemory = true;
      continue;
    }
    throw new Error(`disallowed wasm import '${imp.module}.${imp.name}' (${imp.kind})`);
  }
  if (!hasMemory) throw new Error('module must import env.memory (host-bounded memory)');
}

/**
 * Run a pure WASM transform with hard limits. Throws on timeout, disallowed imports, oversized input,
 * a guest error, or invalid JSON output — callers map this to a clean `status:'error'`.
 */
export async function runWasmTransform(
  wasm: Uint8Array,
  input: unknown,
  opts: WasmRunOptions = {}
): Promise<unknown> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxPages = opts.maxPages ?? DEFAULT_MAX_PAGES;

  assertSandboxImports(wasm);

  const inputBytes = Buffer.from(JSON.stringify(input ?? null), 'utf8');
  if (inputBytes.length > maxPages * WASM_PAGE_BYTES) {
    throw new Error('input exceeds sandbox memory');
  }

  // One slot of the process-wide sandbox limit per worker (ADR 0176); on overload
  // `withSandboxSlot` throws — callers turn that into a clean `status: 'error'` anyway.
  return await withSandboxSlot(() => startWorker(wasm, inputBytes, maxPages, timeoutMs));
}

function startWorker(
  wasm: Uint8Array,
  inputBytes: Buffer,
  maxPages: number,
  timeoutMs: number
): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => {
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { wasm, inputBytes, maxPages },
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error(`wasm transform timed out after ${timeoutMs}ms`))),
      timeoutMs
    );
    worker.once('message', (msg: { ok: boolean; out?: string; error?: string }) => {
      finish(() => {
        if (!msg.ok) return reject(new Error(msg.error ?? 'wasm transform failed'));
        try {
          resolve(JSON.parse(msg.out ?? 'null'));
        } catch {
          reject(new Error('wasm transform returned invalid JSON'));
        }
      });
    });
    worker.once('error', (err) => finish(() => reject(err)));
  });
}
