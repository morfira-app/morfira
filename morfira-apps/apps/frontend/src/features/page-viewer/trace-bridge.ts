import type { TypedEventBus, PageEvents } from '../page-context/event-bus.js';
import { noteTrace, wertKurz } from '../../stores/page-trace.js';

/**
 * The bus writes into the trace (ADR 0141).
 *
 * Until then **four** of the ten channels had not a single subscriber: `ui-rule:triggered`,
 * `action:failed`, `element:error`, `page:params-changed`. A bus whose diagnostic events
 * run into the void is the reason nobody knows what happened on the page — the events
 * existed, nobody just listened.
 *
 * This bridge is the first listener of **every** channel. It does not behave: it writes an
 * entry and does nothing else — the behavior bridge remains `PageEventBridge` (ADR 0011).
 * Kept separate so that the mapping channel → entry is testable without React.
 */
export function attachBusTrace(bus: TypedEventBus): () => void {
  const abmelden: Array<() => void> = [];

  abmelden.push(
    bus.on('ui-rule:triggered', ({ ruleName, actions }) =>
      noteTrace({
        kind: 'rule:hit',
        ref: ruleName,
        detail: `${actions.length} Aktion(en): ${actions.map((a) => a.type).join(', ')}`,
      })
    )
  );

  abmelden.push(
    bus.on('action:failed', ({ actionId, error }) =>
      noteTrace({
        kind: 'action:run',
        ref: `action:${actionId}`,
        detail: error.message,
        status: 'error',
      })
    )
  );

  abmelden.push(
    bus.on('action:completed', ({ actionId }) =>
      noteTrace({
        kind: 'action:run',
        ref: `action:${actionId}`,
        detail: 'erfolgreich',
        status: 'ok',
      })
    )
  );

  abmelden.push(
    bus.on('element:error', ({ refName, error }) =>
      noteTrace({
        kind: 'bus',
        ref: refName,
        detail: `element:error — ${error.message}`, // error-text: ok (trace log detail)
        status: 'error',
      })
    )
  );

  abmelden.push(
    bus.on('element:data-loaded', ({ refName, rowCount }) =>
      noteTrace({ kind: 'bus', ref: refName, detail: `element:data-loaded — ${rowCount} Zeilen` })
    )
  );

  abmelden.push(
    bus.on('element:value-changed', ({ refName, value }) =>
      noteTrace({ kind: 'bus', ref: refName, detail: `element:value-changed — ${wertKurz(value)}` })
    )
  );

  abmelden.push(
    bus.on('element:form-submit', ({ refName }) =>
      noteTrace({ kind: 'bus', ref: refName, detail: 'element:form-submit' })
    )
  );

  abmelden.push(
    bus.on('page:params-changed', ({ params }) =>
      noteTrace({
        kind: 'bus',
        detail: `page:params-changed — ${Object.entries(params)
          .map(([k, v]) => `${k}=${wertKurz(v)}`)
          .join(', ')}`,
      })
    )
  );

  abmelden.push(
    bus.on('action:vars-applied', ({ refs, source }) =>
      noteTrace({
        kind: 'bus',
        detail: `action:vars-applied — ${refs.join(', ')}${source ? ` (${source})` : ''}`,
      })
    )
  );

  abmelden.push(
    bus.on('element:submit', ({ refName, source }) =>
      noteTrace({
        kind: 'bus',
        ref: refName,
        detail: `element:submit${source ? ` (${source})` : ''}`,
      })
    )
  );

  abmelden.push(
    bus.on('element:clear', ({ refs, source }) =>
      noteTrace({
        kind: 'bus',
        detail: `element:clear — ${refs.join(', ')}${source ? ` (${source})` : ''}`,
      })
    )
  );

  abmelden.push(
    bus.on('custom', ({ name, source, payload }) =>
      noteTrace({
        kind: 'bus',
        ref: name,
        detail: `custom${source ? ` (${source})` : ''}${payload !== undefined ? ` — ${wertKurz(payload)}` : ''}`,
      })
    )
  );

  return () => abmelden.forEach((off) => off());
}

/**
 * The channels this bridge serves — as a value, so that the "no dead channel" guard can check it against
 * the type declaration instead of scanning source text.
 */
export const VERFOLGTE_KANAELE: Array<keyof PageEvents> = [
  'element:value-changed',
  'element:data-loaded',
  'element:form-submit',
  'element:error',
  'page:params-changed',
  'action:completed',
  'action:failed',
  'action:vars-applied',
  'ui-rule:triggered',
  'element:submit',
  'element:clear',
  'custom',
];
