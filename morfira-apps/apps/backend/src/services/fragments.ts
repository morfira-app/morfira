// Parameterized fragments (B8): a fragment is a reusable group of elements that a page
// **references** through a `fragment` element (instead of copying). On page load the server
// expands the reference into the fragment's elements — `${param.KEY}` is replaced by the
// reference parameters. A change to the fragment thus propagates to all usages. Pure, tested functions.
//
// Actions in fragments (follow-up slice): fragment element configs reference actions by **name**
// (`_actionName`/`_submitActionName`/`_saveActionName`) instead of a numeric id. At render time they are
// bound to the materialized `<fragment>::<action>` actions via the optional `actionIdFor` resolver
// — late binding, symmetric to `${param.X}`.

import { elementActionsToIds } from './element-action-refs.js';

export interface FragmentElement {
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown>;
  data_source: Record<string, unknown> | null;
  /** Conditional: `${param.X}` expression — if it is falsy, the element is dropped (+ layout). */
  when?: string;
}
export interface FragmentLayoutItem {
  ref: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Height by content (ADR 0403) — travels onto the page like `x`/`y`/`w`/`h`. */
  fitContent?: boolean;
}
export interface FragmentDef {
  params?: { key: string; default?: string }[];
  elements: FragmentElement[];
  layout?: FragmentLayoutItem[];
}

/** Element as the page load needs it (subset). */
export interface PageElement {
  id: number;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown>;
  data_source: Record<string, unknown> | null;
  sort_order?: number;
  [key: string]: unknown;
}
export interface LayoutItem {
  elementId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fitContent?: boolean;
}

/**
 * Naming convention for the SHARED fragment actions materialized on import: `<fragment>::<action>`
 * (app-scoped, used by all references). One place for import (materialization), export (filter,
 * so they do not travel twice) and render (binding of `_actionName`). `::` in names is forbidden on import.
 */
export function qualifiedFragmentActionName(fragmentName: string, actionName: string): string {
  return `${fragmentName}::${actionName}`;
}

/** Set of all `<fragment>::<action>` names of the fragments (from their `config.actions[]`). */
export function fragmentActionNames(fragments: { name: string; config: unknown }[]): Set<string> {
  const out = new Set<string>();
  for (const f of fragments) {
    const acts = (f.config as { actions?: { name?: string }[] } | null)?.actions;
    if (Array.isArray(acts))
      for (const a of acts) if (a?.name) out.add(qualifiedFragmentActionName(f.name, a.name));
  }
  return out;
}

const PARAM_RE = /\$\{param\.([a-zA-Z0-9_]+)\}/g;
const EXACT_PARAM_RE = /^\$\{param\.([a-zA-Z0-9_]+)\}$/;

/**
 * Replaces `${param.KEY}` in every string leaf of a JSON value with the parameter value.
 * - **Whole value:** if a string is **exactly** `${param.KEY}` and the parameter is structured (array/object/
 *   number/bool), the value is inserted **as is** — so a reference can, for example, pass through a typed
 *   `fields` array (`"${param.fields}"` → the array).
 * - **Interpolation:** inside a larger string, non-string values are stringified via JSON.
 */
export function substituteParams(value: unknown, params: Record<string, unknown>): unknown {
  if (typeof value === 'string') {
    const exact = EXACT_PARAM_RE.exec(value);
    if (exact) {
      const v = params[exact[1]!];
      return v === undefined ? '' : v; // whole-value replacement (structure is preserved)
    }
    return value.replace(PARAM_RE, (_, k: string) => {
      const v = params[k];
      return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => substituteParams(v, params));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = substituteParams(v, params);
    return out;
  }
  return value;
}

/** Truthiness of a `_when`/`when` value (after `${param}` resolution): '', 'false', false, 0 count as falsy. */
export function isWhenTruthy(v: unknown): boolean {
  if (typeof v === 'string') return v !== '' && v !== 'false';
  if (typeof v === 'number') return v !== 0;
  return v === true;
}

/**
 * Removes from arrays the object entries with falsy `_when` (e.g. an optional rowAction) and strips
 * the `_when` key from retained entries. `_when` values are already `${param}`-resolved at this
 * point. Recursive, so that nested `options.rowActions[]._when` also take effect.
 */
function pruneWhenFalsy(value: unknown): unknown {
  if (Array.isArray(value))
    return value
      .filter(
        (v) =>
          !(
            v &&
            typeof v === 'object' &&
            '_when' in v &&
            !isWhenTruthy((v as Record<string, unknown>)['_when'])
          )
      )
      .map(pruneWhenFalsy);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      if (k !== '_when') out[k] = pruneWhenFalsy(v);
    return out;
  }
  return value;
}

/** Effective parameters of the reference: reference values (structure preserved) over the fragment defaults. */
function effectiveParams(
  frag: FragmentDef,
  refParams: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of frag.params ?? []) if (p.default !== undefined) out[p.key] = p.default;
  for (const [k, v] of Object.entries(refParams)) out[k] = v == null ? '' : v;
  return out;
}

/** Pull `reloadRefs` (array or comma string) through the local→namespaced ref map; unknown entries stay. */
function renameReloadRefs(v: unknown, rename: Map<string, string>): unknown {
  const one = (r: unknown) => (typeof r === 'string' ? (rename.get(r) ?? r) : r);
  if (Array.isArray(v)) return v.map(one);
  if (typeof v === 'string')
    return v
      .split(',')
      .map((s) => s.trim())
      .map((r) => rename.get(r) ?? r)
      .join(',');
  return v;
}

/**
 * Pull `resultMappings` (`{ varKey: ref_name }`) through the same map — the **values** are refs,
 * the keys are run variables and stay.
 *
 * Without this branch a fragment that wants to display an action result pointed to the
 * *unnamed* ref: the action ran, and the result arrived nowhere — without an error message,
 * because a mapping to an unknown element is not an error. The same class as the `uploadActionId`
 * that went untranslated for years (ADR 0158): a key the translation did not know.
 */
function renameResultMappings(v: unknown, rename: Map<string, string>): unknown {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, ref] of Object.entries(v as Record<string, unknown>)) {
    out[k] = typeof ref === 'string' ? (rename.get(ref) ?? ref) : ref;
  }
  return out;
}

/** Context for namespacing the internal references of a fragment. */
interface FragRefCtx {
  rename: Map<string, string>; // local ref_name → namespaced ref_name (reloadRefs, ${page.elements})
  toSynthId: Map<string, number>; // local ref_name → synthetic id (children of container/dialog/tabs/steps)
  eventPrefix: string | null; // instance prefix for event names (eventName/openEvent/closeEvent)
}

const FRAGMENT_EVENT_KEYS = new Set(['eventName', 'openEvent', 'closeEvent']);

/**
 * Config keys whose **value is a `ref_name`**: a display element uses them to read the
 * registered value of a sibling (`json.valueRef`, `diff.beforeRef`/`afterRef`,
 * `linkTitlesRef`). They must be namespaced along like `reloadRefs` — otherwise after
 * the expansion the field points to the old name and stays **empty, without an error message**.
 *
 * As a set instead of individual cases: `resultMappings` and `valueRef` were both missing, each
 * found on its own. A new key of the same kind belongs in here — guard:
 * `fragments.test.ts` checks the set against the element interfaces.
 */
export const FRAGMENT_REF_KEYS = new Set([
  'valueRef',
  'beforeRef',
  'afterRef',
  'linkTitlesRef',
  // ADR 0197: Enter target of an input field and payload source of a button.
  'submitRef',
  'payloadRef',
  // ADR 0372: focus target of a button after a successful action.
  'focusRef',
]);

/** Pull `children` (child refs of a container/dialog) from fragment-local ref_names to synthetic ids. */
function remapFragmentChildren(v: unknown, toSynthId: Map<string, number>): unknown {
  if (!Array.isArray(v)) return v;
  return v.map((c) => (typeof c === 'string' ? (toSynthId.get(c) ?? c) : c));
}

/**
 * Namespaced ref references INSIDE an expanded fragment element, otherwise they point into the void:
 * - `reloadRefs` + `${page.elements.<localref>…}` → namespaced `ref_name` (`<instance>__<kind>`).
 * - `children` (container/dialog/tabs[]/steps[]) → synthetic ids of the referenced fragment elements.
 * - Event names (`eventName`/`openEvent`/`closeEvent`) → given the instance prefix, so that several
 *   instances of the same fragment on one page do not collide (a drawer opens only its own).
 */
function namespaceFragmentRefs(value: unknown, ctx: FragRefCtx): unknown {
  if (typeof value === 'string')
    return value.replace(/\$\{page\.elements\.([a-zA-Z0-9_]+)/g, (m, ref: string) => {
      const nr = ctx.rename.get(ref);
      return nr ? `\${page.elements.${nr}` : m;
    });
  if (Array.isArray(value)) return value.map((v) => namespaceFragmentRefs(v, ctx));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      // `clearRefs` (ADR 0197) names ref names like `reloadRefs` and is renamed the same way.
      if (k === 'reloadRefs' || k === 'clearRefs') out[k] = renameReloadRefs(v, ctx.rename);
      else if (k === 'resultMappings') out[k] = renameResultMappings(v, ctx.rename);
      else if (FRAGMENT_REF_KEYS.has(k) && typeof v === 'string') out[k] = ctx.rename.get(v) ?? v;
      else if (k === 'children') out[k] = remapFragmentChildren(v, ctx.toSynthId);
      else if (ctx.eventPrefix && FRAGMENT_EVENT_KEYS.has(k) && typeof v === 'string' && v)
        out[k] = `${ctx.eventPrefix}__${v}`;
      else out[k] = namespaceFragmentRefs(v, ctx);
    }
    return out;
  }
  return value;
}

/**
 * Expands `fragment` reference elements of a page into the elements of their fragment. Unknown
 * fragment names are skipped (element + layout entry are dropped). Expanded elements get
 * **negative** synthetic IDs (never collide with real positive IDs), namespaced
 * `ref_name`s (`<instance>__<kind>`) and their layout from the fragment `layout`, offset by the
 * layout slot of the reference. Internal ref references (`reloadRefs`, `resultMappings`, `FRAGMENT_REF_KEYS`, `${page.elements.*}`) are namespaced along.
 * Non-fragment elements stay unchanged.
 */
export function expandFragments(
  elements: PageElement[],
  layoutItems: LayoutItem[],
  fragments: Map<string, FragmentDef>,
  actionIdFor?: (fragmentName: string, localActionName: string) => number | undefined
): { elements: PageElement[]; layoutItems: LayoutItem[] } {
  const layoutByEl = new Map(layoutItems.map((it) => [it.elementId, it]));
  const outElements: PageElement[] = [];
  const outLayout: LayoutItem[] = [];

  for (const el of elements) {
    if (el.element_type !== 'fragment') {
      outElements.push(el);
      const lay = layoutByEl.get(el.id);
      if (lay) outLayout.push(lay);
      continue;
    }
    const cfg = el.config as { fragmentName?: string; params?: Record<string, unknown> };
    const frag = cfg.fragmentName ? fragments.get(cfg.fragmentName) : undefined;
    if (!frag) continue; // unknown fragment → element + layout are dropped

    const params = effectiveParams(frag, cfg.params ?? {});
    // Conditional elements: evaluate `when` against the instance parameters; falsy ⇒ element is dropped entirely
    // (from maps, processing and layout). That way ONE fragment carries optional parts (e.g. edit only on PUT).
    const included = (fe: FragmentElement) =>
      fe.when === undefined || isWhenTruthy(substituteParams(fe.when, params));
    const slot = layoutByEl.get(el.id);
    const offX = slot?.x ?? 0;
    const offY = slot?.y ?? 0;
    // Up front (so references may also point to a sibling defined further down):
    // ref_name → namespaced ref_name (reloadRefs/${page.elements}) and ref_name → synthetic id (children).
    const refToSyntheticId = new Map<string, number>();
    const refRename = new Map<string, string>();
    frag.elements.forEach((fe, i) => {
      if (!fe.ref_name || !included(fe)) return;
      refToSyntheticId.set(fe.ref_name, -(el.id * 100 + i + 1));
      refRename.set(fe.ref_name, el.ref_name ? `${el.ref_name}__${fe.ref_name}` : fe.ref_name);
    });
    const refCtx: FragRefCtx = {
      rename: refRename,
      toSynthId: refToSyntheticId,
      eventPrefix: el.ref_name,
    };

    const fragName = cfg.fragmentName;
    frag.elements.forEach((fe, i) => {
      if (!included(fe)) return;
      const synthId = -(el.id * 100 + i + 1);
      // 1) replace `${param.KEY}` with instance parameters; 2) remove `_when`-falsy array entries (e.g. an
      // optional rowAction); 3) bind action names; 4) namespace internal references.
      let elConfig = substituteParams(fe.config, params) as Record<string, unknown>;
      elConfig = pruneWhenFalsy(elConfig) as Record<string, unknown>;
      if (actionIdFor && fragName) {
        elConfig = elementActionsToIds(elConfig, (local) => actionIdFor(fragName, local));
      }
      elConfig = namespaceFragmentRefs(elConfig, refCtx) as Record<string, unknown>;
      outElements.push({
        id: synthId,
        element_type: fe.element_type,
        ref_name: el.ref_name && fe.ref_name ? `${el.ref_name}__${fe.ref_name}` : fe.ref_name,
        config: elConfig,
        data_source: fe.data_source
          ? (substituteParams(fe.data_source, params) as Record<string, unknown>)
          : null,
        sort_order: (el.sort_order ?? 0) * 100 + i,
      });
    });

    for (const li of frag.layout ?? []) {
      const synthId = refToSyntheticId.get(li.ref);
      if (synthId === undefined) continue;
      // Height by content travels along: without it a list in the fragment would always get its fixed box,
      // even if the page otherwise grows by content (ADR 0454). An explicit `false` likewise — from
      // look generation 2 on it keeps a table at its fixed height (ADR 0476).
      outLayout.push({
        elementId: synthId,
        x: offX + li.x,
        y: offY + li.y,
        w: li.w,
        h: li.h,
        ...(typeof li.fitContent === 'boolean' ? { fitContent: li.fitContent } : {}),
      });
    }
  }

  return { elements: outElements, layoutItems: outLayout };
}
