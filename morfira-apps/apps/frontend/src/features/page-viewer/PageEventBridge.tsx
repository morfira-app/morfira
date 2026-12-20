import { useEffect } from 'react';
import type { ElementValue } from '@morfira/types';
import { usePageContext } from '../page-context/use-page-context.js';
import { subscribeSseMessages } from '../notifications/notifications-store.js';
import { useReloadContext } from './reload-context.js';
import { attachBusTrace } from './trace-bridge.js';

/**
 * Bridges the typed event bus to side-effecting page actions. Lives inside the
 * PageContextProvider so it can read the bus, and inside ReloadContext so it can
 * trigger reloads. This is the single place where bus events become page behaviour —
 * future workflow/pipeline integrations subscribe here, not in element components.
 */
/**
 * The ref list from the payload of a `reload` event — or `null` if none is included.
 *
 * The payload also comes from the server (broadcast events, ADR 0057) and is therefore nothing to
 * rely on blindly: it is checked for an array of **non-empty strings**.
 */
export function readReloadRefs(payload: unknown): string[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const refs = (payload as { refs?: unknown }).refs;
  if (!Array.isArray(refs)) return null;
  const clean = refs.filter((r): r is string => typeof r === 'string' && r.trim() !== '');
  return clean.length > 0 ? clean : null;
}

export function PageEventBridge() {
  const ctx = usePageContext();
  const { reloadAll, triggerReloadMany } = useReloadContext();

  // Every bus event into the trace (ADR 0141) — the first listener of the four channels that until then
  // ran into the void. Only writes, does not behave.
  useEffect(() => attachBusTrace(ctx.bus), [ctx.bus]);

  useEffect(() => {
    const off = ctx.bus.on('custom', ({ name, payload, source }) => {
      if (name !== 'reload') return;
      const elements = ctx.getTree().page.elements as Record<string, ElementValue>;
      // With a ref list targeted, without it everything as before (ADR 0114). `triggerReloadMany` includes the
      // named elements **themselves**, not only their dependents — "reload this list"
      // is exactly what the builder means when they write it down.
      const refs = readReloadRefs(payload);
      const grund = { kind: source === 'server' ? ('server' as const) : ('value' as const), detail: name };
      if (refs) triggerReloadMany(refs, elements, grund);
      else reloadAll(elements, grund);
    });
    // Result mappings (run_action): reload only the dependents of the written refs (ADR 0009).
    const offVars = ctx.bus.on('action:vars-applied', ({ refs }) => {
      triggerReloadMany(refs, ctx.getTree().page.elements as Record<string, ElementValue>, {
        kind: 'value',
        detail: `action:vars ${refs.join(', ')}`,
      });
    });
    return () => {
      off();
      offVars();
    };
  }, [ctx, reloadAll, triggerReloadMany]);

  // Server → page bridge (ADR 0057): broadcast-flagged emit_events arrive as `app:event` SSE
  // messages (fanned out to every tab via the notifications store). Filter on this page's app
  // and replay them as `custom` bus events (source 'server') — custom_event rules and the
  // reload handling above consume them like any locally emitted event.
  useEffect(() => {
    const appId = Number(ctx.getTree().app.APP_ID);
    return subscribeSseMessages((msg) => {
      if (msg.event !== 'app:event') return;
      const data = msg.data as { appId?: number; name?: string; payload?: unknown };
      if (Number(data.appId) !== appId || typeof data.name !== 'string') return;
      ctx.bus.emit('custom', {
        name: data.name,
        source: 'server',
        ...(data.payload !== undefined ? { payload: data.payload } : {}),
      });
    });
  }, [ctx]);

  return null;
}
