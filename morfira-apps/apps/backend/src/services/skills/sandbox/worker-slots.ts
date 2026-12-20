import { config } from '../../../config.js';

/**
 * Process-wide upper bound of concurrent sandbox workers (ADR 0176).
 *
 * Every sandbox run — JS function, function column of a table, WASM transform — starts its
 * own worker thread with its own QuickJS or WASM runtime (ADR 0068: fresh runtime per
 * call, no shared state). That is right for isolation, but costs one thread per worker and up to
 * 16 MB of guest memory plus V8 heap. The limits used to apply only **per call**
 * (at most five function columns per element): a page with several tables, opened by many
 * viewers at the same time, started arbitrarily many workers — and the one Node process
 * that all users share ran into memory and thread shortage.
 *
 * Hence a semaphore before **every** worker start: at most `SANDBOX_MAX_WORKERS` (default 4)
 * run at the same time, others wait in turn. The queue is itself bounded, and
 * whoever waits too long gets a refusal instead of a hanging request: under overload an
 * empty column is better than a server that stands still for everyone.
 */

/** How many calls at most wait for a free slot; beyond that they are refused immediately. */
export const SANDBOX_MAX_WAITING = 100;
/** How long a call waits at most for a free slot. */
export const SANDBOX_MAX_WAIT_MS = 10_000;

/** The sandbox is at capacity — not a guest error, but overload of the server. */
export class SandboxBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SandboxBusyError';
  }
}

interface Wartender {
  weiter: () => void;
  timer: ReturnType<typeof setTimeout>;
}

let grenze = config.sandboxMaxWorkers;
let aktiv = 0;
const warteschlange: Wartender[] = [];

function belegen(): Promise<void> {
  if (aktiv < grenze) {
    aktiv += 1;
    return Promise.resolve();
  }
  if (warteschlange.length >= SANDBOX_MAX_WAITING) {
    return Promise.reject(
      new SandboxBusyError('sandbox busy: too many functions are waiting to run')
    );
  }
  return new Promise<void>((resolve, reject) => {
    const eintrag: Wartender = {
      weiter: resolve,
      timer: setTimeout(() => {
        const i = warteschlange.indexOf(eintrag);
        if (i !== -1) warteschlange.splice(i, 1);
        reject(new SandboxBusyError('sandbox busy: no free slot within the waiting time'));
      }, SANDBOX_MAX_WAIT_MS),
    };
    warteschlange.push(eintrag);
  });
}

function freigeben(): void {
  const naechster = warteschlange.shift();
  if (naechster) {
    // The slot passes straight on — `aktiv` stays the same, nobody can jump the queue.
    clearTimeout(naechster.timer);
    naechster.weiter();
    return;
  }
  aktiv = Math.max(0, aktiv - 1);
}

/**
 * Runs `lauf` as soon as a sandbox slot is free, and releases it afterwards in every case.
 * Throws `SandboxBusyError` if no slot can be obtained.
 */
export async function withSandboxSlot<T>(lauf: () => Promise<T>): Promise<T> {
  await belegen();
  try {
    return await lauf();
  } finally {
    freigeben();
  }
}

/** Utilization for diagnosis and tests. */
export function sandboxSlotStats(): { active: number; waiting: number; limit: number } {
  return { active: aktiv, waiting: warteschlange.length, limit: grenze };
}

/** For tests only: set the limit (the default comes from `SANDBOX_MAX_WORKERS`). */
export function setSandboxWorkerLimitForTests(limit: number): void {
  grenze = limit;
}
