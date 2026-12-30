// ── Action references in element configs (bundle transport) ────────────────────
// Elements reference actions by DB id (button `action.actionId`, page header `primaryAction.actionId`,
// table `options.rowActions[]`/`headerActions[].actionId`, `record-form.submitActionId`,
// `spreadsheet`/`property-grid.saveActionId`).
// Those ids are reassigned on import, so — like connectors — the references travel as the action's
// natural **name** (`_actionName` / `_submitActionName` / `_saveActionName`) and are remapped back to
// fresh ids on import.
//
// Pure + id-map driven (no DB imports) — reused verbatim by the fragment render-time action resolution
// (services/fragments.ts, B8 Actions-in-Fragmenten): a fragment element carries `_actionName` and is
// bound to the materialised `<fragment>::<action>` id when the page is loaded.

/** Map one `action`-shaped object's `actionId` ↔ `_actionName` (button/rowAction/headerAction). */
function actionRefToName(a: unknown, idToName: (id: number) => string | undefined): unknown {
  if (!a || typeof a !== 'object') return a;
  const obj = a as Record<string, unknown>;
  if (typeof obj['actionId'] !== 'number') return a;
  const name = idToName(obj['actionId'] as number);
  const rest = { ...obj };
  delete rest['actionId'];
  return name ? { ...rest, _actionName: name } : rest;
}
function actionRefToId(a: unknown, nameToId: (name: string) => number | undefined): unknown {
  if (!a || typeof a !== 'object') return a;
  const obj = a as Record<string, unknown>;
  if (typeof obj['_actionName'] !== 'string') return a;
  const id = nameToId(obj['_actionName'] as string);
  const rest = { ...obj };
  delete rest['_actionName'];
  return id !== undefined ? { ...rest, actionId: id } : rest;
}

/**
 * `options` is an object for tables (`rowActions`, `editing` …). An array under the same
 * key was also copied here until 2026-09-17 — by spread, and `{ ...[a, b] }` is
 * `{ "0": a, "1": b }`. Every export, import, version restore and bundle update thus silently
 * turned a list into an object with digit keys (found on the select fields
 * of the Core Console and the Knowledge app). Only real objects are therefore touched.
 */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function mapActionArray(arr: unknown, fn: (a: unknown) => unknown): unknown[] | undefined {
  return Array.isArray(arr) ? arr.map(fn) : undefined;
}

/**
 * Fields that hold an action **object** (`{ type, actionId, params, … }`): the button and both buttons of the
 * page header. A table for the same reason as `AKTIONS_FELDER` below: the page header came later (ADR 0482)
 * and was forgotten here — after every import, template and version restore its button still carried the
 * identifier of the source app (“Action 7247 not found”, ADR 0639).
 */
export const ACTION_OBJECTS: readonly string[] = ['action', 'primaryAction', 'secondaryAction'];

/**
 * Fields of an element configuration that carry an action **identifier**, together with their name in the
 * transfer. As a table and not as handwork per field: a field that is only translated in one
 * direction points to some foreign action after the import — exactly the error that
 * `httpConnectorId` once had (ADR 0156).
 */
export const AKTIONS_FELDER: ReadonlyArray<readonly [id: string, name: string]> = [
  ['submitActionId', '_submitActionName'],
  ['saveActionId', '_saveActionName'],
  // Both knowledge elements (ADR 0158): ingest a file and harvest an answer.
  ['uploadActionId', '_uploadActionName'],
  ['harvestActionId', '_harvestActionName'],
  // Knowledge question (ADR 0341): rate the answer, 👎 with a correction becomes a suggestion.
  ['feedbackActionId', '_feedbackActionName'],
  // Note editor (ADR 0351): "Vervollständigen" (complete) submits a suggestion.
  ['proposeActionId', '_proposeActionName'],
];

/** Element `config` → transfer form: every embedded action id becomes `_actionName`. Pure, id-map driven. */
export function elementActionsToNames(
  config: Record<string, unknown>,
  idToName: (id: number) => string | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  for (const field of ACTION_OBJECTS) {
    if (out[field]) out[field] = actionRefToName(out[field], idToName);
  }
  for (const [idFeld, nameFeld] of AKTIONS_FELDER) {
    if (typeof out[idFeld] !== 'number') continue;
    const name = idToName(out[idFeld] as number);
    delete out[idFeld];
    if (name) out[nameFeld] = name;
  }
  const opts = out['options'];
  if (isPlainObject(opts)) {
    const o = { ...opts };
    const ra = mapActionArray(o['rowActions'], (a) => actionRefToName(a, idToName));
    const ha = mapActionArray(o['headerActions'], (a) => actionRefToName(a, idToName));
    if (ra) o['rowActions'] = ra;
    if (ha) o['headerActions'] = ha;
    const ed = o['editing'];
    if (ed && typeof ed === 'object') {
      const e = { ...(ed as Record<string, unknown>) };
      if (typeof e['saveActionId'] === 'number') {
        const name = idToName(e['saveActionId'] as number);
        delete e['saveActionId'];
        if (name) e['_saveActionName'] = name;
      }
      if (e['addRow']) e['addRow'] = actionRefToName(e['addRow'], idToName); // addRow.actionId
      o['editing'] = e;
    }
    out['options'] = o;
  }
  return out;
}

/** Reverse: `_actionName` → fresh action id, in all embedded sites. */
export function elementActionsToIds(
  config: Record<string, unknown>,
  nameToId: (name: string) => number | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  for (const field of ACTION_OBJECTS) {
    if (out[field]) out[field] = actionRefToId(out[field], nameToId);
  }
  for (const [idFeld, nameFeld] of AKTIONS_FELDER) {
    if (typeof out[nameFeld] !== 'string') continue;
    const id = nameToId(out[nameFeld] as string);
    delete out[nameFeld];
    if (id !== undefined) out[idFeld] = id;
  }
  const opts = out['options'];
  if (isPlainObject(opts)) {
    const o = { ...opts };
    const ra = mapActionArray(o['rowActions'], (a) => actionRefToId(a, nameToId));
    const ha = mapActionArray(o['headerActions'], (a) => actionRefToId(a, nameToId));
    if (ra) o['rowActions'] = ra;
    if (ha) o['headerActions'] = ha;
    const ed = o['editing'];
    if (ed && typeof ed === 'object') {
      const e = { ...(ed as Record<string, unknown>) };
      if (typeof e['_saveActionName'] === 'string') {
        const id = nameToId(e['_saveActionName'] as string);
        delete e['_saveActionName'];
        if (id !== undefined) e['saveActionId'] = id;
      }
      if (e['addRow']) e['addRow'] = actionRefToId(e['addRow'], nameToId);
      o['editing'] = e;
    }
    out['options'] = o;
  }
  return out;
}
