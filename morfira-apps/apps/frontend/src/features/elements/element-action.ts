import i18n from 'i18next';
import { istSchrittFehler, schrittFehlerSatz } from '../shared/schritt-fehler-satz.js';
import type { ElementValue } from '@morfira/types';
import { api, ApiClientError } from '../../lib/api-client.js';
import { noteTrace } from '../../stores/page-trace.js';
import type { PageContextState } from '../page-context/page-context-state.js';
import { fokussiereElement } from '../page-viewer/fokus.js';
import { springeZuAnker } from '../page-viewer/seiten-anker.js';
import { useNotificationsStore } from '../notifications/notifications-store.js';
import { splitRefs } from './split-refs.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

export { splitRefs };

/**
 * Shared client-side action path for interactive elements (T2). ButtonElement and the
 * table's row/header actions execute through this one helper, so every element triggers
 * page behaviour the same way: navigate via the router, reload/emit via the typed event
 * bus (PageEventBridge turns bus events into page behaviour, ADR 0011), and server
 * actions via POST /actions/:id/run (RBAC + audit stay server-side, ADR 0013).
 */
export interface ElementActionDef {
  type: 'navigate' | 'reload_data' | 'emit_event' | 'run_action';
  url?: string;
  eventName?: string;
  actionId?: number;
  /**
   * `reload_data` only: the elements that should be reloaded — ref names, separated by comma
   * (like the collection list of the search element). Empty ⇒ **all** data sources of the page,
   * which until ADR 0114 was the only possibility: On a page with four sources a
   * button press cost four fetches, and whoever only wanted to refresh their hit list had to take the detour via
   * an event and a UI rule.
   */
  targetRefs?: string;
  /**
   * `run_action` only: elements that are reloaded **after a successful run** — ref names as a
   * list or separated by comma. The same meaning as `reloadRefs` on `record-form` and
   * `property-grid` (ADR 0189). Until then 42 buttons and row actions of the shipped
   * bundles carried the specification, and none read it: After deleting, approving or confirming the list
   * stayed as if nothing had happened.
   */
  reloadRefs?: string[] | string;
  /**
   * run_action only: maps result vars onto page elements (`varKey` → element ref).
   * Applied via ctx.register after a successful run; dependents reload granularly
   * through the `action:vars-applied` bus event (PageEventBridge).
   */
  resultMappings?: Record<string, string>;
  /**
   * `run_action` only: input elements that are cleared **after a successful run** — ref names
   * as a list or comma text (ADR 0197). Without it a quick capture stayed filled after “Anhängen” (append)
   * and a second click appended the same text once more.
   */
  clearRefs?: string[] | string;
  /**
   * `run_action` only: element into which the cursor jumps **after a successful run** (ADR 0372) —
   * whoever captures serially then scans the next one right away, instead of first clicking into the first field.
   */
  focusRef?: string;
  /**
   * `run_action` only: target **after a successful run** (ADR 0197). `${result.<var>.<pfad>}` reads
   * from the run's variables (e.g. `?note_id=${result.notiz.id}` after creating), all
   * other tokens from the page; an address that begins with `?` stays on the page.
   * If a `${result.…}` stays unresolved, no navigation happens — half a target is no target.
   */
  successUrl?: string;
}

/**
 * Resolves `${result.<pfad>}` against the variables of a run (pure). Unknown paths stay standing,
 * so that the caller recognizes that the target is incomplete.
 */
export function resolveResultTokens(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\$\{result\.([A-Za-z0-9_.]+)\}/g, (whole, path: string) => {
    let cur: unknown = vars;
    for (const part of path.split('.')) {
      if (cur === null || typeof cur !== 'object' || !(part in (cur as Record<string, unknown>))) {
        return whole;
      }
      cur = (cur as Record<string, unknown>)[part];
    }
    if (cur === null || cur === undefined || typeof cur === 'object') return whole;
    return encodeURIComponent(String(cur));
  });
}

/** A file produced by an export step (Phase 17), delivered base64-encoded for browser download. */
export interface ExportArtifact {
  filename: string;
  mimeType: string;
  base64: string;
}

/** Result envelope of POST /api/apps/:appId/actions/:actionId/run. */
export interface ActionRunResult {
  runId: number;
  status: 'success' | 'error' | 'aborted' | 'rejected';
  /** Final action vars (set via step resultKeys) — feed page elements via resultMappings. */
  vars?: Record<string, unknown>;
  events: Array<{ eventName: string; payload?: unknown }>;
  artifacts?: ExportArtifact[];
  error?: string;
  /** Structured parts of the error (ADR 0440) — from them the sentence in the interface language is made. */
  errorInfo?: unknown;
}

/**
 * Pure resolution of result mappings against the run's vars: only mappings whose
 * varKey exists in the vars produce an entry; empty keys/refs are skipped.
 *
 * The key may be a **path** (`buch.body.items.0.volumeInfo.title`): A fetch stores its
 * response as an envelope (`{ status, ok, body }`), and without a path every field of a screen would need its
 * own `set_variable` step, just to bring a value up one level. A key that
 * exists literally wins; a path that runs into nothing writes nothing.
 */
export function mapResultVars(
  vars: Record<string, unknown>,
  mappings: Record<string, string>
): Array<{ targetRef: string; value: unknown }> {
  const out: Array<{ targetRef: string; value: unknown }> = [];
  for (const [varKey, targetRef] of Object.entries(mappings)) {
    if (!varKey || !targetRef) continue;
    if (varKey in vars) {
      out.push({ targetRef, value: vars[varKey] });
      continue;
    }
    const gefunden = leseVarPfad(vars, varKey);
    if (gefunden.ok) out.push({ targetRef, value: gefunden.value });
  }
  return out;
}

/** Follows a dot path through objects and lists (`items.0.title`) — `ok: false` if it breaks off. */
function leseVarPfad(
  vars: Record<string, unknown>,
  pfad: string
): { ok: true; value: unknown } | { ok: false } {
  if (!pfad.includes('.')) return { ok: false };
  let cur: unknown = vars;
  for (const teil of pfad.split('.')) {
    if (cur === null || typeof cur !== 'object' || !(teil in (cur as Record<string, unknown>))) {
      return { ok: false };
    }
    cur = (cur as Record<string, unknown>)[teil];
  }
  return { ok: true, value: cur };
}

/** Trigger a browser download from a base64 export artifact (no server round-trip). */
export function downloadArtifact(a: ExportArtifact): void {
  const bytes = Uint8Array.from(atob(a.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: a.mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = a.filename;
  link.click();
  URL.revokeObjectURL(url);
}

export interface ElementActionDeps {
  ctx: PageContextState;
  /**
   * Router navigation. `search` sets page parameters without knowing the path (ADR 0132) — the
   * form that the router demands for query changes.
   */
  navigate: (opts: {
    to: string;
    search?: (prev: Record<string, unknown>) => Record<string, unknown>;
    resetScroll?: boolean;
  }) => unknown;
  /** Emitting element's ref_name, carried on bus events as `source`. */
  source?: string;
  /** Extra params merged over the page params for run_action (e.g. resolved row values). */
  extraParams?: Record<string, string>;
  /** Payload attached to emitted custom events (e.g. the clicked row). */
  payload?: unknown;
  /**
   * run_action without live messages for progress and success (ADR 0227) — for runs whose
   * result the element displays itself. A failure still reports.
   */
  quiet?: boolean;
  /**
   * The element shows a failure itself — under the cell, in the form, in its status line. Without it
   * the page does (ADR 0641): the default is the visible one, so that a new caller cannot forget it.
   */
  showsFailure?: boolean;
}

/** Navigates to an already resolved address — path or pure parameters (`?x=1`, ADR 0132). */
async function navigateTo(url: string, deps: ElementActionDeps): Promise<void> {
  /**
   * A target that consists **only of an anchor** (`#reiter=maengel`) means a place on this page
   * (ADR 0483) — e.g. a tab with `urlKey`. The anchor reaches neither router nor server; the page
   * is not fetched again.
   */
  if (url.startsWith('#')) {
    springeZuAnker(url);
    return;
  }
  /**
   * An address that consists **only of parameters** (`?film=42`) means the current page —
   * not a page named “?film=42” (ADR 0132).
   *
   * The router accepts query values exclusively via `search`; a `to` that begins with `?`
   * is no path for it, and it simply did **nothing**. This became visible on
   * a row button “Details” that was supposed to open a dialog via `openIfParam`: It could
   * be pressed without anything happening — no error, no message.
   *
   * Without this branch a dialog with `openIfParam` is **not reachable at all** from a table:
   * A row action would have to know the complete page path, which differs per app
   * and page and becomes wrong when a page is copied.
   *
   * `resetScroll: false`, because the page stays — only a dialog opens; jumping to the
   * top would be a side effect without reason. The admin tabs use the same pattern
   * (ADR 0098).
   */
  if (url.startsWith('?')) {
    /**
     * Via the **path**, not via `search` (ADR 0136).
     *
     * The router serializes search values as JSON: `film=42` became `film=%2242%22`, and the
     * data source then filtered for the string `"42"` **with quotation marks** — it found
     * nothing, the dialog showed “Keine Daten” (no data). An address that a human reads or a
     * data source substitutes must carry the value raw.
     *
     * The path stays the same, only the query changes — no rebuild of the page. What has to
     * follow does so via the context (ADR 0134) and the reload (ADR 0135).
     */
    const bestehend = new URLSearchParams(window.location.search);
    // An empty value removes the parameter (`?version=` closes a dialog that hangs on
    // `version` — ADR 0225). For data sources “empty” is the same as “missing” anyway.
    for (const [k, v] of new URLSearchParams(url.slice(1))) {
      if (v === '') bestehend.delete(k);
      else bestehend.set(k, v);
    }
    const query = bestehend.toString();
    await deps.navigate({
      to: `${window.location.pathname}${query ? `?${query}` : ''}`,
      resetScroll: false,
    });
    return;
  }
  await deps.navigate({ to: url });
}

export async function executeElementAction(
  action: ElementActionDef,
  deps: ElementActionDeps
): Promise<void> {
  const { ctx } = deps;
  const source = deps.source ? { source: deps.source } : {};

  switch (action.type) {
    case 'navigate':
      await navigateTo(ctx.resolve(action.url ?? '/'), deps);
      break;
    case 'reload_data': {
      // The bus remains the one way (ADR 0011): The ref list travels along as payload, and
      // `PageEventBridge` decides centrally whether everything or specific ones are reloaded.
      const refs = splitRefs(action.targetRefs);
      ctx.bus.emit('custom', {
        name: 'reload',
        ...(refs.length > 0 ? { payload: { refs } } : {}),
        ...source,
      });
      break;
    }
    case 'emit_event':
      if (action.eventName) {
        ctx.bus.emit('custom', {
          name: action.eventName,
          ...(deps.payload !== undefined ? { payload: deps.payload } : {}),
          ...source,
        });
      }
      break;
    case 'run_action': {
      const outcome = await runElementServerActionDetailed(
        action.actionId,
        deps,
        action.resultMappings
      );
      if (!outcome.ok) break;
      const refs = splitRefs(action.reloadRefs);
      // Targeted via the same path as `reload_data` (ADR 0114) — never “everything”: Without a specification nothing
      // reloads, as before.
      if (refs.length > 0) ctx.bus.emit('custom', { name: 'reload', payload: { refs }, ...source });
      const leeren = splitRefs(action.clearRefs);
      if (leeren.length > 0) ctx.bus.emit('element:clear', { refs: leeren, ...source });
      // On the next tick: first clear and redraw, then set the cursor (ADR 0372).
      const fokus = action.focusRef?.trim();
      if (fokus) window.setTimeout(() => fokussiereElement(fokus), 0);
      if (action.successUrl) {
        const ziel = ctx.resolve(resolveResultTokens(action.successUrl, outcome.vars ?? {}));
        if (!ziel.includes('${')) await navigateTo(ziel, deps);
      }
      break;
    }
  }
}

// Runs a server-side action, then bridges its result onto the page event bus:
// emitted events are replayed as `custom` events and the typed action lifecycle
// events fire — the existing reactivity (dependency-graph reload) takes it from there.
// Returns whether the run succeeded (used by inline editing for error display).
export async function runElementServerAction(
  actionId: number | undefined,
  deps: ElementActionDeps,
  resultMappings?: Record<string, string>
): Promise<boolean> {
  return (await runElementServerActionDetailed(actionId, deps, resultMappings)).ok;
}

/** Outcome of a server run, as an element needs it that must know more than “worked”. */
export interface ServerActionOutcome {
  ok: boolean;
  /** Variables of the run — e.g. the response of an `http_request` under its `resultKey`. */
  vars?: Record<string, unknown>;
  /** Error text of the run or the request — carries e.g. the 409 of a remote system. */
  error?: string;
}

/**
 * Like `runElementServerAction`, but returns variables and error text as well.
 *
 * Needed by the note editor: It must know the **new** version number after saving, otherwise
 * the next automatic save collides with its own previous one. And a step error is
 * HTTP 200 (B8) — without the error text a conflict would be indistinguishable from any other error.
 */
export async function runElementServerActionDetailed(
  actionId: number | undefined,
  deps: ElementActionDeps,
  resultMappings?: Record<string, string>
): Promise<ServerActionOutcome> {
  if (!actionId) return { ok: false };
  const { ctx } = deps;
  const source = deps.source ? { source: deps.source } : {};

  const tree = ctx.getTree();
  // A page that is read-only (ADR 0335) starts no server action — the server would reject it anyway;
  // the elements already come without action IDs, this is the net underneath.
  if (tree.page.NUR_LESEN) {
    noteTrace({
      kind: 'action:run',
      ref: String(actionId),
      detail: 'Seite nur zum Lesen — keine Aktion gestartet',
      status: 'error',
    });
    return { ok: false };
  }
  const appId = tree.app.APP_ID;
  const actionRef = String(actionId);
  const begonnen = performance.now();

  try {
    const { data } = await api.post<{ data: ActionRunResult }>(
      `/api/apps/${appId}/actions/${actionId}/run`,
      {
        pageId: tree.page.PAGE_ID,
        elements: tree.page.elements as Record<string, ElementValue>,
        params: { ...tree.params, ...(deps.extraParams ?? {}) },
        flow: tree.flow,
        ...(deps.quiet ? { quiet: true } : {}),
      }
    );

    /**
     * **A step error is HTTP 200** (B8): `runAction` resolves with `status: 'error'`, the
     * endpoint answers 200 — the API client sees no error, and without this entry
     * a failed run would leave no trace on the page. The run number travels along; it
     * is the jump into the monitoring drilldown.
     */
    if (data.status !== 'success') {
      // A step error with parts is translated (ADR 0440); otherwise the server's text stays.
      if (data.error && istSchrittFehler(data.errorInfo)) {
        data.error = schrittFehlerSatz(data.error, data.errorInfo, i18n.t);
      }
      noteTrace({
        kind: 'action:run',
        ref: actionRef,
        detail: `Lauf ${data.runId}: ${data.status}${data.error ? ` — ${data.error}` : ''}`,
        durationMs: Math.round(performance.now() - begonnen),
        status: 'error',
        runId: data.runId,
      });
      ctx.bus.emit('action:failed', {
        actionId: actionRef,
        error: new Error(data.error ?? 'Action failed'),
      });
      return { ok: false, ...(data.error ? { error: data.error } : {}) };
    }

    noteTrace({
      kind: 'action:run',
      ref: actionRef,
      detail: `Lauf ${data.runId}: erfolgreich`,
      durationMs: Math.round(performance.now() - begonnen),
      status: 'ok',
      runId: data.runId,
    });

    for (const artifact of data.artifacts ?? []) {
      downloadArtifact(artifact);
    }

    // Result mappings before the event replay, so subscribers/rules see the new values.
    const applied = mapResultVars(data.vars ?? {}, resultMappings ?? {});
    for (const { targetRef, value } of applied) {
      ctx.register(targetRef, { value, _type: 'set_by_action' });
    }
    if (applied.length > 0) {
      ctx.bus.emit('action:vars-applied', {
        refs: applied.map((a) => a.targetRef),
        ...source,
      });
    }

    for (const evt of data.events) {
      ctx.bus.emit('custom', { name: evt.eventName, payload: evt.payload, ...source });
    }
    ctx.bus.emit('action:completed', { actionId: actionRef, result: data });
    return { ok: true, ...(data.vars ? { vars: data.vars } : {}) };
  } catch (err) {
    const error = err instanceof Error ? err : new Error('Action request failed');
    ctx.bus.emit('action:failed', { actionId: actionRef, error });
    if (!deps.showsFailure) reportRequestFailure(err);
    return { ok: false, error: apiErrorLine(err, i18n.t.bind(i18n)) };
  }
}

/**
 * Says that a click had no effect (ADR 0641). A run that fails reports itself over the event stream; a
 * request the server refuses **before** the run — missing right, missing value, too many calls — has no
 * run, and until then nobody told the person.
 *
 * Only a refusal is certain. Without an answer, or with a server error, the action may well have run:
 * then the message says so, because repeating it could book something twice.
 */
function reportRequestFailure(err: unknown): void {
  const status = err instanceof ApiClientError ? err.status : 0;
  if (status === 401) return; // The session is over — the login page follows.
  const refused = status >= 400 && status < 500;
  useNotificationsStore.getState().reportFailure({
    title: i18n.t(refused ? 'notifications.actionRefused' : 'notifications.actionUnclear'),
    detail: refused
      ? apiErrorLine(err, i18n.t.bind(i18n))
      : i18n.t('notifications.actionUnclearHint'),
  });
}
