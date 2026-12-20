import { noteTrace, kurzform } from '../stores/page-trace.js';
import { meldeClientFehler } from './error-reporter.js';

/**
 * Errors that nobody caught (ADR 0141).
 *
 * The client had **one** error boundary per element and nothing else: no app-wide boundary, no
 * `window.onerror`, and the only `unhandledrejection` listener was the chunk guard, which ignores
 * everything that does not look like a stale chunk. A script error outside an element —
 * in the shell, in a dialog, in a timer — therefore left no trace anywhere: not in the
 * browser (the console is closed, and on the next navigation it is empty), not on the server.
 *
 * **The chunk guard runs first.** It is installed first in `main.tsx`; its rejections
 * are not an application error but a deployment event, and it calls `preventDefault()` —
 * a listener registered afterwards still sees the event, but the order makes the
 * intent visible.
 */

/** The head of a stack — enough to recognize the place, too little to be a log. */
export function stackKopf(stack: string | undefined, zeilen = 3): string {
  if (!stack) return '';
  return kurzform(
    stack
      .split('\n')
      .slice(1, 1 + zeilen)
      .join(' | '),
    300
  );
}

/** Write a caught error into the trace — the one place where the format is created. */
export function noteError(err: unknown, quelle: string, ref?: string): void {
  const message = err instanceof Error ? err.message : String(err); // error-text: ok (diagnostic trace and client-error report, not shown)
  const kopf = err instanceof Error ? stackKopf(err.stack) : '';
  noteTrace({
    kind: 'error',
    ...(ref ? { ref } : {}),
    detail: `${quelle}: ${message}${kopf ? ` @ ${kopf}` : ''}`,
    status: 'error',
  });
  // And to the server (ADR 0144, E2): without it “a yellow box shows up for me” would stay
  // out of reach of admin and assistant. The report is deliberately casual — it
  // must neither block nor itself produce an error.
  meldeClientFehler({ message: `${quelle}: ${message}`, ...(kopf ? { stackHead: kopf } : {}) });
}

let installiert = false;

/**
 * Attach the global listeners. Idempotent: a second call (hot reload, test) must not produce
 * duplicate entries.
 */
export function installGlobalErrorTrace(): void {
  if (installiert || typeof window === 'undefined') return;
  installiert = true;

  window.addEventListener(
    'error',
    (event) => {
      // Resource errors (`<img>`, `<script>`) have no `error` object — they are still a
      // finding: an image that does not load is the most common “something is missing for me” report.
      const ziel = event.target as { tagName?: string; src?: string } | null;
      if (!event.error && ziel?.tagName) {
        noteTrace({
          kind: 'error',
          ref: ziel.tagName.toLowerCase(),
          detail: `Ressource nicht geladen: ${kurzform(String(ziel.src ?? ''), 120)}`,
          status: 'error',
        });
        return;
      }
      noteError(event.error ?? event.message, 'window.onerror');
      // In the **capture** phase: resource errors (`<img>`, `<script>`) do not bubble, a
      // listener without capture would never see them — and they are exactly what produces the report “the image is missing for me”.
    },
    true
  );

  window.addEventListener('unhandledrejection', (event) => {
    noteError(event.reason, 'unhandledrejection');
  });
}

/** For tests only: reset the installation. */
export function resetGlobalErrorTraceForTests(): void {
  installiert = false;
}
