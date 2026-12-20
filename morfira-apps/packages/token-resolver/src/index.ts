import type { ContextTree } from '@morfira/types';

export * from './localize.js';

const TOKEN_REGEX = /\$\{([^}]+)\}/g;
// `vars` is appended last: explicit `${vars.KEY}` resolves, while unprefixed lookups keep
// their existing priority (params > page > user > app > flow > sys) unchanged — except for
// identity names (ADR 0173) and app variables (ADR 0179), see `resolvePath`.
const SCOPE_KEYS = ['params', 'page', 'user', 'app', 'flow', 'sys', 'vars'] as const;

/**
 * The names that describe **who** someone is (`UserContext` + the alias `sys.USER`). Written
 * without a scope (`${USERNAME}` instead of `${user.USERNAME}`) they ran through the priority
 * `params > page > …` — and `params` comes from `req.query`/`body.params`, `page.elements` from
 * the request body. `?USERNAME=chef` could thus have replaced the identity of a query (ADR 0173).
 * Without a scope, these names therefore resolve **only** from the scopes the server builds from
 * the login.
 */
const IDENTITY_KEYS: ReadonlySet<string> = new Set([
  'USERNAME',
  'DISPLAY_NAME',
  'USER_ID',
  'DOMAIN',
  'ROLES',
  'IS_ADMIN',
  'IS_SUPERADMIN',
  'USER',
]);
const IDENTITY_SCOPES = ['user', 'sys'] as const;

/**
 * Does this text name the identity of the viewer — `${user.*}`, `${sys.USER}` or an identity name
 * without a scope (`${USERNAME}`)? A data source that does so gives each person only their own
 * rows; anyone who reads the table bypassing it would see more (ADR 0423). Detection works on the
 * path, not on the value — the text is the stored configuration, not resolved content.
 */
export function nenntIdentitaet(text: string): boolean {
  for (const m of text.matchAll(TOKEN_REGEX)) {
    const path = (m[1] ?? '').trim();
    const [scope, name] = path.split('.', 2);
    if (scope === 'user') return true;
    if (scope === 'sys' && name === 'USER') return true;
    if (name === undefined && scope !== undefined && IDENTITY_KEYS.has(scope)) return true;
  }
  return false;
}

/**
 * Is `name` an app variable (own key in the `app` scope, also `APP_ID`/`APP_NAME`/`APP_SLUG`)?
 *
 * An app variable is a constant maintained by the admin (ADR 0001) — but `${TENANT}` without a
 * scope ran through the same priority `params > page > …` as any other name, so it could be
 * replaced via `?TENANT=…` or a page element value of the same name, even in SQL tokens. A name
 * the app keeps as a variable therefore belongs **only** to it when no scope is given (ADR 0179),
 * in the same style as the identity names above. `${params.TENANT}` remains what it is.
 */
function isAppVariable(context: ContextTree, name: string): boolean {
  const app: unknown = context.app;
  return typeof app === 'object' && app !== null && Object.hasOwn(app, name);
}

function getNestedValue(obj: unknown, path: string): unknown {
  if (!path) return obj;
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    // Only **own** properties (ADR 0173): `${params.constructor}` or `__proto__` would otherwise
    // read functions and objects of the runtime via the prototype that were never context.
    if (!Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function resolvePath(context: ContextTree, path: string): unknown {
  const dotIndex = path.indexOf('.');
  if (dotIndex !== -1) {
    const scope = path.slice(0, dotIndex);
    const rest = path.slice(dotIndex + 1);
    if ((SCOPE_KEYS as readonly string[]).includes(scope)) {
      return getNestedValue(context[scope as keyof ContextTree], rest);
    }
  }

  const head = dotIndex === -1 ? path : path.slice(0, dotIndex);
  if (IDENTITY_KEYS.has(head)) return firstDefined(context, IDENTITY_SCOPES, path);
  // If an app variable of this name exists, it wins — no fallback to other scopes, even when a
  // nested path in it does not exist (ADR 0179).
  if (isAppVariable(context, head)) return getNestedValue(context.app, path);
  return firstDefined(context, SCOPE_KEYS, path);
}

/**
 * Date arithmetic in the token (demo finding A10, ADR 0393): `${sys.TODAY+14}`, `${row.datum-1}`.
 *
 * Defaults like “Frist = in 14 Tagen” (deadline = in 14 days) used to need an invisible element
 * with a SQL source whose value another element read. Now a `±N` at the end of the path shifts a
 * date by N calendar days — `YYYY-MM-DD` stays `YYYY-MM-DD`, a timestamp keeps its time of day.
 *
 * Applies only when the path itself yields nothing: a ref name like `kpi-1` still resolves as
 * before. If the base value is not a date, the result stays `undefined` — the placeholder or the
 * fallback value (`|…`) appears, not silently a wrong number.
 */
const DATUM_VERSATZ = /^(.+?)\s*([+-])\s*(\d{1,5})$/;
const DATUM = /^(\d{4})-(\d{2})-(\d{2})(.*)$/;

export function verschiebeDatum(wert: unknown, tage: number): string | undefined {
  if (typeof wert !== 'string') return undefined;
  const m = DATUM.exec(wert);
  if (!m) return undefined;
  const rest = m[4] ?? '';
  // Only a date or a date with a time — not text that happens to start with digits.
  if (rest !== '' && !/^[T ]\d{2}:\d{2}/.test(rest)) return undefined;
  const tag = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(tag.getTime()) || tag.getUTCDate() !== Number(m[3])) return undefined;
  tag.setUTCDate(tag.getUTCDate() + tage);
  return tag.toISOString().slice(0, 10) + rest;
}

function resolveExpression(context: ContextTree, path: string): unknown {
  const value = resolvePath(context, path);
  if (value !== undefined) return value;
  const m = DATUM_VERSATZ.exec(path);
  if (!m) return undefined;
  const tage = Number(m[3]) * (m[2] === '-' ? -1 : 1);
  return verschiebeDatum(resolvePath(context, m[1]!), tage);
}

function firstDefined(
  context: ContextTree,
  scopes: readonly (typeof SCOPE_KEYS)[number][],
  path: string
): unknown {
  for (const scope of scopes) {
    const val = getNestedValue(context[scope], path);
    if (val !== undefined) return val;
  }

  return undefined;
}

/**
 * Escapes text for use in HTML (element content **and** quoted attribute value).
 * Meant as `encode` for {@link resolveTokens}: the template's HTML stays, inserted values become
 * text (ADR 0173).
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface ResolveTokensOptions {
  /**
   * Encodes every **inserted** value for the target format (e.g. {@link escapeHtml}). The text of
   * the template, leftover placeholders and the fallback values written by the author (`|…`) stay
   * untouched — they belong to whoever built the template, not to whoever supplies the value.
   */
  encode?: (value: string) => string;
  /**
   * A path under `vars.` whose **variable exists** but whose leaf is missing or `null` becomes
   * empty instead of staying as a placeholder. For steps that **take over** values
   * (`set_variable`, record fields): third-party responses have optional fields — Google Books does
   * not return a publisher for every book, and on 2026-10-30 `${vars.matches.0.volumeInfo.publisher}`
   * ended up as the publisher in a saved book. If the variable itself is missing, the placeholder
   * stays: that is a typo, and it should be visible (rule 15i).
   */
  fehlendesBlattLeer?: boolean;
}

/** Does the run variable that a `vars.<name>.…` path points to exist (leaf does not matter)? */
function variableExistiert(context: ContextTree, path: string): boolean {
  const teile = path.split('.');
  if (teile[0] !== 'vars' || teile.length < 3) return false;
  const vars = (context as { vars?: Record<string, unknown> }).vars;
  return vars !== undefined && vars !== null && vars[teile[1]!] !== undefined;
}

export function extractTokenRefs(template: string): string[] {
  const refs: string[] = [];
  let match: RegExpExecArray | null;
  const regex = new RegExp(TOKEN_REGEX.source, 'g');
  while ((match = regex.exec(template)) !== null) {
    const expression = match[1];
    if (expression !== undefined) {
      const [path] = expression.split('|');
      if (path !== undefined) refs.push(path.trim());
    }
  }
  return refs;
}

/**
 * Blocks the **raw replacement value** of a token (`${path||SQL}`) for non-admins — it is written
 * into the query unbound. Only the inside of the tokens is checked: until ADR 0270 a `||`
 * anywhere in the template was enough, including PostgreSQL's concatenation operator
 * (`a.nr || ' · ' || k.name`) or a Markdown table. Every such source failed for every non-admin and
 * for the user assistant, while admins — and the build assistant, which checks as admin — saw it
 * working.
 */
export function validateTokenSafety(template: string, isAdmin: boolean): void {
  if (isAdmin) return;
  for (const expression of extractTokenExpressions(template)) {
    if (expression.includes('||')) {
      throw new Error('Raw-SQL token injection (||) is only allowed for admin users');
    }
  }
}

function extractTokenExpressions(template: string): string[] {
  return [...template.matchAll(new RegExp(TOKEN_REGEX.source, 'g'))].map((m) => m[1] ?? '');
}

export interface ParameterizedSql {
  text: string;
  values: unknown[];
  /**
   * Paths of the tokens that stayed unresolved in the text without a replacement value (ADR 0498).
   * The text does not run like this — whoever executes it decides whether that is an error (typo)
   * or an input that is still missing (`wartetAufEingabe`).
   */
  offen?: string[];
}

/**
 * Paths that refer to an input of the page that may still arrive: the value or selection of an
 * element (`page.elements.<ref>.…`) and a parameter of the address (`params.<NAME>`). If such a
 * token stays unresolved, the source is not broken, just not due yet (ADR 0498) — unlike `app.`,
 * `user.` or `sys.`, which are fixed at load time: there an unresolved token is a typo and should
 * stay visible as an error.
 */
export function istEingabePfad(pfad: string): boolean {
  return /^page\.elements\.[^.\s]+/.test(pfad) || /^params\.[^.\s]+/.test(pfad);
}

/**
 * Is this resolved query waiting for an input? Yes, if tokens stayed open and **each** of them
 * refers to an input (`istEingabePfad`). If another one stays open alongside, the query runs as
 * before and fails visibly — a typo does not hide behind an empty selection.
 */
export function wartetAufEingabe(sql: Pick<ParameterizedSql, 'offen'>): boolean {
  const offen = sql.offen ?? [];
  return offen.length > 0 && offen.every(istEingabePfad);
}

/**
 * Resolves a SQL template into a *parameterized* query: every normal token becomes a
 * bound `$n` placeholder (never string-concatenated into the SQL), which closes the
 * injection surface opened by client-supplied element values. A token wrapped in single
 * quotes (`'${x}'`) consumes the quotes and binds the bare value, so existing
 * admin-authored queries keep working. Admin-only raw double-pipe (`||`) still inlines.
 */
export function resolveSqlTokens(
  template: string,
  context: ContextTree,
  isAdmin = false,
  opts: {
    /**
     * Paths whose missing value is bound as `NULL` instead of staying as a token — the parameters
     * that an action declares in its contract (ADR 0565). Without this option an open token stays
     * in place, so that a data source can wait for its input (ADR 0498).
     */
    nullBinden?: (path: string) => boolean;
  } = {}
): ParameterizedSql {
  validateTokenSafety(template, isAdmin);

  const regex = new RegExp(TOKEN_REGEX.source, 'g');
  const values: unknown[] = [];
  const offen: string[] = [];
  let text = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(template)) !== null) {
    const expression = match[1] ?? '';
    const start = match.index;
    const end = start + match[0].length;
    let before = template.slice(lastIndex, start);

    const pipeIndex = expression.indexOf('|');
    const path = (pipeIndex === -1 ? expression : expression.slice(0, pipeIndex)).trim();
    const fallbackRaw = pipeIndex === -1 ? undefined : expression.slice(pipeIndex + 1);
    const resolved = resolveExpression(context, path);

    // Admin raw SQL (double-pipe) is inlined verbatim, like resolveTokens.
    if (resolved === undefined || resolved === null) {
      if (fallbackRaw?.startsWith('|')) {
        text += before + fallbackRaw.slice(1);
        lastIndex = end;
        continue;
      }
      if (fallbackRaw === undefined && opts.nullBinden?.(path)) {
        // A declared but not passed parameter is “no value” (ADR 0565).
        let skipNull = 0;
        if (before.endsWith("'") && template[end] === "'") {
          before = before.slice(0, -1);
          skipNull = 1;
        }
        values.push(null);
        text += `${before}$${values.length}`;
        lastIndex = end + skipNull;
        continue;
      }
      if (fallbackRaw === undefined) {
        // Unresolved with no fallback: leave the literal token (errors like before) — and
        // record it, so that a data source can wait for a missing input (ADR 0498).
        text += before + match[0];
        offen.push(path);
        lastIndex = end;
        continue;
      }
    }

    const boundValue = resolved !== undefined && resolved !== null ? resolved : fallbackRaw;

    // Consume single quotes wrapping the token so we bind a value, not the string "$n".
    let skip = 0;
    if (before.endsWith("'") && template[end] === "'") {
      before = before.slice(0, -1);
      skip = 1;
    }

    values.push(boundValue);
    text += `${before}$${values.length}`;
    lastIndex = end + skip;
  }

  text += template.slice(lastIndex);
  return offen.length > 0 ? { text, values, offen } : { text, values };
}

/**
 * The value of a template that is **exactly one** token without a fallback value (`${vars.labels}`),
 * with its type — list, number, boolean, object (ADR 0440, connectors spike Ä7). `resolveTokens`
 * turns it into text (`String(value)`): a list would become “a,b”, an object “[object Object]”.
 *
 * `undefined` if the template is more than one token, carries a fallback value (`${x|…}`) or the
 * path yields nothing — then `resolveTokens` applies. Same rules as there: only own properties,
 * identity and app names without a scope only from their scopes (ADR 0173/0179).
 */
export function resolveSingleTokenValue(
  template: string,
  context: ContextTree,
  isAdmin = false
): unknown {
  const m = /^\$\{([^}|]+)\}$/.exec(template);
  if (!m) return undefined;
  validateTokenSafety(template, isAdmin);
  const value = resolveExpression(context, (m[1] ?? '').trim());
  return value === null ? undefined : value;
}

/**
 * A template that is **exactly one** token whose value is a list or a plain object: that value, as
 * a copy (ADR 0620). For everything else `undefined` — then `resolveTokens` applies, as before.
 *
 * This is how a whole record or a list is passed on: `set_variable zeile = ${vars.treffer.0}` used
 * to store the text “[object Object]”, a list became “a,b”. Deliberately **only** lists and plain
 * objects: a number or a boolean keeps arriving as text where a step always wrote text
 * (`set_variable`, record fields) — otherwise stored values would change their type with an
 * update. A date object and the like are no data structure in this sense and stay text too.
 *
 * A copy, not the same object: two variables must not change together when a later step
 * rewrites one of them. The value is **not** resolved a second time — a string inside it that
 * looks like a placeholder is foreign text (ADR 0173).
 */
export function resolveStructuredTokenValue(
  template: string,
  context: ContextTree,
  isAdmin = false
): unknown[] | Record<string, unknown> | undefined {
  const value = resolveSingleTokenValue(template.trim(), context, isAdmin);
  if (value === null || typeof value !== 'object') return undefined;
  if (!Array.isArray(value)) {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return undefined;
  }
  try {
    return copyData(value) as unknown[] | Record<string, unknown>;
  } catch {
    // Nested too deeply to copy (a cycle) — no data in this sense, so the text path.
    return undefined;
  }
}

/**
 * Copies lists and plain objects, level by level; everything else (text, numbers, a date object)
 * is taken over as it is. Own keys are defined, not assigned: a key `__proto__` from parsed JSON
 * stays a key and does not become the prototype of the copy.
 */
function copyData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyData);
  if (value === null || typeof value !== 'object') return value;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    Object.defineProperty(out, key, {
      value: copyData(inner),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

export function resolveTokens(
  template: string,
  context: ContextTree,
  isAdmin = false,
  options: ResolveTokensOptions = {}
): string {
  validateTokenSafety(template, isAdmin);
  const encode = options.encode ?? ((value: string) => value);

  return template.replace(TOKEN_REGEX, (_match, expression: string) => {
    const pipeIndex = expression.indexOf('|');

    if (pipeIndex === -1) {
      const pfad = expression.trim();
      const value = resolveExpression(context, pfad);
      if (value !== undefined && value !== null) return encode(String(value));
      return options.fehlendesBlattLeer && variableExistiert(context, pfad) ? '' : _match;
    }

    const path = expression.slice(0, pipeIndex).trim();
    const fallbackRaw = expression.slice(pipeIndex + 1);

    const value = resolveExpression(context, path);
    if (value !== undefined && value !== null) {
      return encode(String(value));
    }

    // Double-pipe: raw SQL — admin only (already validated above)
    if (fallbackRaw.startsWith('|')) {
      return fallbackRaw.slice(1);
    }

    return fallbackRaw;
  });
}
