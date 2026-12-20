import { Worker } from 'node:worker_threads';

import { SandboxBusyError, withSandboxSlot } from './worker-slots.js';

/**
 * JS sandbox for **pure** computation rules (ADR 0068). Sister of `wasm-runner.ts` and
 * deliberately a **separate** file: its `assertSandboxImports` allows only `env.memory`,
 * while the QuickJS module brings 19 function imports of the Emscripten runtime. Loosening the
 * stricter boundary of the WASM path for that would mean sacrificing a verified guarantee for a case
 * that does not need it — so two runners instead of one watered-down rule.
 *
 * **Security model** (every point proven in the spike of 2026-08-12):
 *
 *  - **No host in the guest.** QuickJS is a standalone JS engine in WASM; `process`,
 *    `require`, `fetch`, `setTimeout`, `WebAssembly` and `Buffer` simply do not exist there.
 *    The classic `this.constructor.constructor('return process')()` breakout ends in a
 *    `ReferenceError`. That is the difference from a blocklist (audit finding S-01, where the
 *    chain `statistics.sys.modules['os']` slipped past an incomplete blocklist):
 *    here there is nothing to block, because there is nothing.
 *  - **Worker thread — mandatory, not a convenience.** After a stack overflow the
 *    QuickJS runtime can no longer be freed cleanly: `dispose()` aborts with
 *    `Aborted(Assertion failed: list_empty(&rt->gc_obj_list))`, and that is **not
 *    catchable** — in the spike exactly this took the test process down. In the worker only the worker dies.
 *  - **Deadline interrupt — also mandatory.** A memory limit does not stop an endless loop:
 *    `while(true){}` allocates nothing and ran unbounded in the spike. The interrupt handler aborts
 *    after `timeoutMs`; the host's `terminate()` timer is the second ripcord in case the
 *    guest never reaches the interrupt (e.g. during module start).
 *  - **Determinism through stubs.** QuickJS ships `Date` and `Math.random`. Both are overwritten before
 *    the guest code — without that, "deterministic determination" is not true, and
 *    that is exactly what this step exists for.
 *
 * Cost according to the spike: ~0.8 ms per fresh runtime. That is why **every call gets its own** —
 * no shared state between runs that a guest could observe or poison.
 */

export interface JsRunOptions {
  /** Hard upper bound of the guest runtime; after that the interrupt takes effect. */
  timeoutMs?: number;
  /** Memory limit of the QuickJS runtime in bytes. */
  memoryLimitBytes?: number;
  /** Upper bound of the returned JSON output (protection against memory bloat in the host). */
  maxOutputBytes?: number;
}

export interface JsRunResult {
  /** `true` = the guest ran through and delivered a JSON-serializable result. */
  ok: boolean;
  value?: unknown;
  /** Error text of the guest (name + message), never a host stack trace. */
  error?: string;
  durationMs: number;
}

const DEFAULT_TIMEOUT_MS = 1000;
const DEFAULT_MEMORY_BYTES = 16 * 1024 * 1024;
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024;
/** Grace period after which the host hard-kills the worker if the interrupt never takes effect. */
const TERMINATE_GRACE_MS = 2000;

/**
 * Worker source. Runs in its own thread; anything that breaks here takes down only this thread.
 * The result is sent **before** `dispose()` — the dispose itself can abort after a
 * stack overflow, and by then the message is already out.
 */
const WORKER_SOURCE = `
const { workerData, parentPort } = require('node:worker_threads');

(async () => {
  const { getQuickJS } = await import('quickjs-emscripten');
  const QuickJS = await getQuickJS();

  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(workerData.memoryLimitBytes);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + workerData.timeoutMs;
  runtime.setInterruptHandler(() => Date.now() > deadline);

  const ctx = runtime.newContext();
  let message;
  try {
    // Determinismus: Zeit und Zufall aus dem Gast nehmen, BEVOR sein Code läuft.
    const stubs = ctx.evalCode(
      'Date.now = function () { return 0 };' +
      'Math.random = function () { return 0.5 };' +
      'globalThis.__input = ' + JSON.stringify(workerData.input) + ';'
    );
    if (stubs.error) { stubs.error.dispose(); throw new Error('sandbox bootstrap failed'); }
    stubs.value.dispose();

    // Der Gast-Code ist eine Funktionsdefinition; wir rufen sie mit dem Input auf und
    // serialisieren das Ergebnis IM Gast — so überquert nur ein String die Grenze.
    const res = ctx.evalCode(
      '(function () {\\n' + workerData.code + '\\n' +
      'if (typeof transform !== "function") throw new TypeError("code must define function transform(input)");' +
      'return JSON.stringify(transform(globalThis.__input));' +
      '})()'
    );
    if (res.error) {
      const dumped = ctx.dump(res.error);
      res.error.dispose();
      const name = dumped && dumped.name ? dumped.name : 'Error';
      const msg = dumped && dumped.message ? dumped.message : String(dumped);
      message = { ok: false, error: name + ': ' + msg };
    } else {
      const out = ctx.dump(res.value);
      res.value.dispose();
      if (typeof out !== 'string') {
        message = { ok: false, error: 'TypeError: transform() must return a JSON-serialisable value' };
      } else if (out.length > workerData.maxOutputBytes) {
        message = { ok: false, error: 'RangeError: result exceeds ' + workerData.maxOutputBytes + ' bytes' };
      } else {
        message = { ok: true, json: out };
      }
    }
  } catch (e) {
    message = { ok: false, error: String((e && e.message) || e) };
  }

  parentPort.postMessage(message);
  // Nach einem Stack-Overflow bricht dispose() unfangbar ab — das Ergebnis ist da, der Worker
  // endet ohnehin gleich, und der Speicher geht mit dem Thread.
  try { ctx.dispose(); runtime.dispose(); } catch {}
})().catch((e) => {
  parentPort.postMessage({ ok: false, error: String((e && e.message) || e) });
});
`;

/**
 * Runs a stored computation rule on `input`. The code must define a function
 * `transform(input)`; its return value is serialized in the guest.
 *
 * **Never** throws because of guest errors — they come back as `{ ok: false, error }`, so that the step
 * can deliver a status instead of tipping over the action.
 */
export async function runJsTransform(
  code: string,
  input: unknown,
  opts: JsRunOptions = {}
): Promise<JsRunResult> {
  // Every worker occupies one of the process-wide sandbox slots (ADR 0176). Overload comes back like a
  // guest error as `{ ok: false }` — the contract "never throws because of the guest" still holds,
  // and a function column stays empty then, instead of tipping over the page.
  try {
    return await withSandboxSlot(() => runInWorker(code, input, opts));
  } catch (err) {
    if (err instanceof SandboxBusyError) return { ok: false, error: err.message, durationMs: 0 };
    throw err;
  }
}

async function runInWorker(code: string, input: unknown, opts: JsRunOptions): Promise<JsRunResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const memoryLimitBytes = opts.memoryLimitBytes ?? DEFAULT_MEMORY_BYTES;
  const maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const started = Date.now();

  return new Promise<JsRunResult>((resolve) => {
    let settled = false;
    const finish = (r: Omit<JsRunResult, 'durationMs'>) => {
      if (settled) return;
      settled = true;
      clearTimeout(killer);
      void worker.terminate();
      resolve({ ...r, durationMs: Date.now() - started });
    };

    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { code, input, timeoutMs, memoryLimitBytes, maxOutputBytes },
      // The guest inherits neither environment variables nor argv — secrets live there.
      env: {},
      argv: [],
      resourceLimits: { maxOldGenerationSizeMb: Math.ceil(memoryLimitBytes / (1024 * 1024)) + 64 },
    });

    // Second ripcord: takes effect if the interrupt is never reached (e.g. hang in module start).
    const killer = setTimeout(() => {
      finish({ ok: false, error: 'timeout: sandbox did not finish in time' });
    }, timeoutMs + TERMINATE_GRACE_MS);

    worker.on('message', (m: { ok: boolean; json?: string; error?: string }) => {
      if (!m.ok) return finish({ ok: false, ...(m.error ? { error: m.error } : {}) });
      try {
        finish({ ok: true, value: JSON.parse(m.json ?? 'null') });
      } catch {
        finish({ ok: false, error: 'SyntaxError: guest returned invalid JSON' });
      }
    });
    // A crashed worker is a guest error, not a server error.
    worker.on('error', (e) => finish({ ok: false, error: `sandbox crashed: ${e.message}` }));
    worker.on('exit', (code) =>
      finish({ ok: false, error: `sandbox exited unexpectedly (code ${code})` })
    );
  });
}
