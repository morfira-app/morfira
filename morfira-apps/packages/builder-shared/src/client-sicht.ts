import { extractTokenRefs } from '@morfira/token-resolver';
import type { UiRule } from '@morfira/types';

/**
 * **The configuration stays on the server** — the client view of a page (ADR 0175).
 *
 * The page load delivered the stored element configuration raw to every viewer: SQL text,
 * API addresses, header templates, connector identifiers — anonymously on public pages. The browser
 * needed almost none of it: it fetches data via `/resolve`, paging, stream and
 * `field-options`, and the server loads the source there every time itself from the stored
 * configuration (ADR 0097, ADR 0162). Here it is stated **once** what the browser really reads —
 * shared, so that the frontend's tests run against exactly the view that the server delivers
 * (the same pattern as `element-initial-values`, ADR 0161).
 *
 * The allowlist is derived from the read sites of the runtime renderer (the editor loads via
 * `/api/admin/pages/:id` and keeps getting everything):
 *
 * | Field | Reader |
 * |---|---|
 * | `data_source` present at all | `reloadAll`, `shouldPublishRows`, `ElementWrapper` (`element:data-loaded`), `DropdownElement` |
 * | `type` | `hasDataSource`/`EmptyState`, `TableElement` (`sse`, `record`), `TransferListElement` (`sql`), diagnostics (`sourceType`) |
 * | `collection` (only `record`) | `TableElement` — target of the standard actions |
 * | `rootPath` (only `sse`) | `TableElement` → `useSseRows` — the stream delivers raw frames |
 * | Tokens on `page.elements.*`/`params.*` | `collectDataSourceRefs` (dependency graph), `collectDataSourceParams` (ADR 0135) |
 *
 * The dependencies travel as **empty token shells** in `dependsOn` (`${page.elements.suche}`,
 * `${params.film}`): the browser reads them with the same depth-first search with which it
 * previously read the whole source — an admin (full source) and a viewer (client view) run through
 * **one** code path, and the graph is the same for both.
 */

type Json = Record<string, unknown>;

const istObjekt = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** All `${…}` paths that appear anywhere in a JSON value (the same depth-first search as in the viewer). */
function tokenPfade(wert: unknown, out: string[] = []): string[] {
  if (typeof wert === 'string') {
    out.push(...extractTokenRefs(wert));
  } else if (Array.isArray(wert)) {
    for (const v of wert) tokenPfade(v, out);
  } else if (istObjekt(wert)) {
    for (const v of Object.values(wert)) tokenPfade(v, out);
  }
  return out;
}

/**
 * The dependencies of a source as token shells — only the two kinds the browser reacts to:
 * another element (`page.elements.<ref>`, without the field behind it) and a page parameter
 * (`params.<name>`). `app.*`, `user.*`, `${secret:…}` & co. are resolved by the server;
 * their name does not belong in the browser.
 */
export function dataSourceDependencyTokens(source: unknown): string[] {
  const hülsen = new Set<string>();
  for (const pfad of tokenPfade(source)) {
    const teile = pfad.split('.');
    if (pfad.startsWith('page.elements.')) {
      if (teile[2]) hülsen.add(`\${page.elements.${teile[2]}}`);
    } else if (pfad.startsWith('params.')) {
      if (teile[1]) hülsen.add(`\${params.${teile[1]}}`);
    }
  }
  return [...hülsen];
}

/**
 * The client view of a data source: only what the runtime renderer reads (table above).
 * A missing source stays `null`; an existing one stays **present** — even without usable
 * content —, because its mere presence already controls reloading and publishing.
 */
export function clientDataSourceView(source: unknown): Json | null {
  if (source === null || source === undefined || source === false) return null;
  if (!istObjekt(source)) return {};
  const sicht: Json = {};
  const typ = source['type'];
  if (typeof typ === 'string') sicht['type'] = typ;
  if (typ === 'record' && typeof source['collection'] === 'string') {
    sicht['collection'] = source['collection'];
  }
  if (typ === 'sse' && typeof source['rootPath'] === 'string') {
    sicht['rootPath'] = source['rootPath'];
  }
  const abhaengig = dataSourceDependencyTokens(source);
  if (abhaengig.length > 0) sicht['dependsOn'] = abhaengig;
  return sicht;
}

/**
 * The client view of an element configuration. The configuration **is** the UI and therefore stays
 * in place — except at the two spots where it carries a source that only the server executes, and
 * that the browser demonstrably reads only as “exists”:
 *
 * - `contextSources` (`ai-chat`, `ai-summary`): the server loads them via `pageId` + `elementId`
 *   (ADR 0162); the browser only reads **whether** there are any (`.length`). Each source shrinks to
 *   its type.
 * - `optionsSource.source` (select field of a `record-form`): the server executes it via
 *   `field-options`; the browser only reads `Boolean(src.source)`.
 *
 * By key, not by element type: a future element with the same property is protected without an
 * addendum, and no type special case wanders into the page load (rule 15).
 */
export function clientElementConfig(config: unknown): unknown {
  if (Array.isArray(config)) return config.map(clientElementConfig);
  if (!istObjekt(config)) return config;
  const out: Json = {};
  for (const [schluessel, wert] of Object.entries(config)) {
    if (schluessel === 'contextSources' && Array.isArray(wert)) {
      out[schluessel] = wert.map((q) =>
        istObjekt(q) ? (typeof q['type'] === 'string' ? { type: q['type'] } : {}) : q
      );
    } else if (schluessel === 'optionsSource' && istObjekt(wert) && 'source' in wert) {
      out[schluessel] = Object.fromEntries(
        Object.entries(wert).map(([k, v]) => [
          k,
          k === 'source' ? clientDataSourceView(v) : clientElementConfig(v),
        ])
      );
    } else {
      out[schluessel] = clientElementConfig(wert);
    }
  }
  return out;
}

/** The system keys of the `app` scope — they always belong to the page. */
const APP_SYSTEM_KEYS = new Set(['APP_ID', 'APP_NAME', 'APP_SLUG']);

/** All strings (values **and** keys) of a JSON value. */
function zeichenketten(wert: unknown, out: string[] = []): string[] {
  if (typeof wert === 'string') out.push(wert);
  else if (Array.isArray(wert)) for (const v of wert) zeichenketten(v, out);
  else if (istObjekt(wert)) {
    for (const [k, v] of Object.entries(wert)) {
      out.push(k);
      zeichenketten(v, out);
    }
  }
  return out;
}

const regexEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The `app` scope that the browser needs for **this** page: the system keys and every app
 * variable whose name appears in what the page delivers (client configuration, page meta).
 *
 * Counted deliberately **generously** — as a whole word, not only as `${app.KEY}`: the resolver also
 * resolves `${KEY}` without a scope (search order params → page → user → app), and elements carry
 * token paths also without braces (`pendingParams: ['app.KEY']`). One variable too many is the old
 * state; one too few would be an element that silently loses its value. What appears only in a
 * data source no longer shows up in its client view — the server resolves it itself.
 */
export function clientAppScope<T extends Json>(app: T, delivered: unknown): T {
  const text = zeichenketten(delivered).join('\n');
  const out: Json = {};
  for (const [key, value] of Object.entries(app)) {
    if (APP_SYSTEM_KEYS.has(key)) {
      out[key] = value;
      continue;
    }
    const alsWort = new RegExp(`(?<![A-Za-z0-9_])${regexEscape(key)}(?![A-Za-z0-9_])`);
    if (key !== '' && alsWort.test(text)) out[key] = value;
  }
  return out as T;
}

/**
 * The UI rules of a page as the viewer gets them (ADR 0178) — with the page load, for everyone who
 * may see the page.
 *
 * Before, the viewer fetched them via the admin route `/api/admin/pages/:id/ui-rules`: every other
 * user got 403, anonymous on a public page 401 — and the rules silently dropped out. They carry
 * no server knowledge: every action takes effect in the browser (display, values, navigation,
 * bus event), none names a query, an address or a secret. Nevertheless only the five fields that
 * `UiRulesEngine` reads are delivered — the column is free JSONB, and whatever else might be in it
 * has no business in the browser. A rule without a trigger or without an action list is dropped: the
 * engine reads both unchecked, a broken row would otherwise tear down the whole page.
 *
 * **Convenience, not a security boundary:** what a rule hides or locks remains reachable via the
 * API. What must be forbidden is locked by the server (roles, masks, action permissions).
 */
export function clientUiRules(rules: readonly unknown[]): UiRule[] {
  const out: UiRule[] = [];
  for (const regel of rules) {
    if (!istObjekt(regel)) continue;
    const trigger = regel['trigger'];
    const actions = regel['actions'];
    if (!istObjekt(trigger) || typeof trigger['type'] !== 'string' || !Array.isArray(actions)) {
      continue;
    }
    const conditions = regel['conditions'];
    const logik = regel['conditionLogic'];
    out.push({
      name: typeof regel['name'] === 'string' ? regel['name'] : '',
      trigger: trigger as unknown as UiRule['trigger'],
      conditions: (Array.isArray(conditions) ? conditions : []) as UiRule['conditions'],
      ...(logik === 'AND' || logik === 'OR' ? { conditionLogic: logik } : {}),
      actions: actions as UiRule['actions'],
    });
  }
  return out;
}
