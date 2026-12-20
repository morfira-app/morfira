/**
 * **A built URL never leaves the fetch path with a secret in it** (ADR 0437).
 *
 * An HTTP connector with `auth.kind = 'query'` writes its key into the URL
 * (`?api_key=…`), and a `${secret:…}` in the base URL, path or `queryParams` does the same. Only the
 * dispatch needs the finished URL. Everything else — debug output, test run, error message, run log,
 * log, tool result for the language model — gets the **display version**.
 *
 * Whoever builds the URL knows what is secret about it and stores it here:
 *  - **parameter names** whose value is always masked (the auth as a query parameter);
 *  - **resolved values** — the credentials of the auth and every `${secret:…}` that the build
 *    resolved (`track`).
 *
 * `displayUrl` masks within a URL, `redact` in free text (an error message in which a remote side
 * quotes the URL), `redactError` in an exception including stack and cause. Masking yields `***` — the
 * remaining parts of the URL stay readable, so that the debug output stays usable for an admin.
 */

/** The placeholder of a masked value — the same in URL and text. */
export const SECRET_MASK = '***';

/**
 * From this length on, a value is also searched **within** a text. Shorter values are masked only
 * by the exact match (a query value that is entirely the secret) and by the parameter name —
 * otherwise a secret like `42` would erase every number of an error message.
 */
const MIN_SUBSTRING_LENGTH = 4;

/**
 * From this length on, a secret is also erased from the **data** of the remote side (response body,
 * rows, response headers; ADR 0437, decision 7). Not below: a short password like
 * `2024` would otherwise hit legitimate data.
 */
export const MIN_DATA_SECRET_LENGTH = 8;

const SECRET_REF_RE = /\$\{secret:[^}]+\}/g;

/** How deep `redactData` descends into a response — deeper is no JSON that we expect. */
const MAX_DATA_DEPTH = 200;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A path segment, decoded (`+` stays a plus in the path). */
function decodePath(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Reads a property without ever throwing (getters that fail on foreign objects). */
function lies(obj: object, key: string): unknown {
  try {
    return (obj as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function istSchlichtesObjekt(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * The notations of a value in which it can appear in a text: raw, URL-encoded,
 * form-encoded, JSON-encoded, the way `URL` serializes it in path or query
 * (`ab|cd ef` → `ab|cd%20ef`), and the URL encoding of these forms (a URL in a URL,
 * `%252B`).
 */
function schreibweisen(v: string): string[] {
  const out = new Set<string>([v]);
  const kodiert = encodeURIComponent(v);
  const formular = new URLSearchParams({ v }).toString().slice(2);
  out.add(kodiert);
  out.add(formular);
  out.add(JSON.stringify(v).slice(1, -1));
  for (const [vorne, rest] of [
    ['http://h/', v],
    ['http://h/?', v],
  ] as const) {
    try {
      out.add(new URL(vorne + rest).href.slice(vorne.length));
    } catch {
      /* not representable as a URL — the other forms suffice */
    }
  }
  out.add(encodeURIComponent(kodiert));
  out.add(encodeURIComponent(formular));
  out.delete('');
  return [...out];
}

/** A pattern over all notations of the values — longest first, case-insensitive. */
function muster(werte: Iterable<string>, minLaenge: number): RegExp | null {
  const formen = new Set<string>();
  for (const v of werte) {
    if (v.length < minLaenge) continue;
    for (const f of schreibweisen(v)) formen.add(f);
  }
  if (formen.size === 0) return null;
  const sortiert = [...formen].sort((a, b) => b.length - a.length).map(escapeRegExp);
  return new RegExp(sortiert.join('|'), 'gi');
}

export class RequestSecrets {
  private readonly params = new Set<string>();
  private readonly values = new Set<string>();
  /**
   * Connected collectors (`absorb`): their secrets count here too — also those that are added only
   * **later** (an OAuth2 token after a renewal).
   */
  private readonly linked: RequestSecrets[] = [];

  /** A query parameter whose value never appears readable (the auth `auth.kind = 'query'`). */
  addParam(name: string): void {
    if (name) this.params.add(name.toLowerCase());
  }

  /**
   * A resolved secret value. Only empty ones are discarded — a value that happens to contain `${`
   * is a secret all the same. An **unresolved** reference is recognized by `track`.
   */
  addValue(value: string | undefined): void {
    if (value === undefined) return;
    const v = value.trim();
    if (v !== '') this.values.add(v);
  }

  /**
   * Connects another collector (connector build + step headers): what it knows or will come to
   * know counts here too.
   */
  absorb(other: RequestSecrets | undefined): void {
    if (other && other !== this && !this.linked.includes(other)) this.linked.push(other);
  }

  private sammle(seen = new Set<RequestSecrets>()): { params: Set<string>; values: Set<string> } {
    const params = new Set(this.params);
    const values = new Set(this.values);
    seen.add(this);
    for (const l of this.linked) {
      if (seen.has(l)) continue;
      const sub = l.sammle(seen);
      for (const p of sub.params) params.add(p);
      for (const v of sub.values) values.add(v);
    }
    return { params, values };
  }

  get isEmpty(): boolean {
    const { params, values } = this.sammle();
    return params.size === 0 && values.size === 0;
  }

  /**
   * A resolver that records on the side what each `${secret:…}` of the template was resolved to.
   * If the template consists only of the reference (the normal case of the auth), the result itself is
   * the value; otherwise each reference is resolved individually via the same resolver. A resolver that
   * resolves nothing (`passThrough`) returns the reference — that is no secret.
   */
  track(resolve: (raw: string) => Promise<string>): (raw: string) => Promise<string> {
    return async (raw: string) => {
      const out = await resolve(raw);
      const refs = raw.match(SECRET_REF_RE);
      if (!refs) return out;
      if (refs.length === 1 && raw.trim() === refs[0]) {
        if (out !== refs[0]) this.addValue(out);
        return out;
      }
      for (const ref of refs) {
        const wert = await resolve(ref);
        if (wert !== ref) this.addValue(wert);
      }
      return out;
    };
  }

  private static isSecretIn(text: string, values: Set<string>): boolean {
    if (text === '') return false;
    const lower = text.toLowerCase();
    for (const v of values) {
      const vl = v.toLowerCase();
      if (lower === vl) return true;
      if (v.length >= MIN_SUBSTRING_LENGTH && lower.includes(vl)) return true;
    }
    return false;
  }

  /**
   * A part of the URL (decoded) with masked secrets — or `null` if it carries none. A long secret is
   * replaced within the part (`bot***`), a short one takes the whole part.
   */
  private maskPart(decoded: string, values: Set<string>): string | null {
    if (!RequestSecrets.isSecretIn(decoded, values)) return null;
    const masked = this.redact(decoded);
    return masked !== decoded ? masked : SECRET_MASK;
  }

  /**
   * The display version of a URL: method and origin, path and remaining query stay readable,
   * the value of every secret parameter becomes `***`, as does a path segment or a credentials part
   * (`user:pass@`) that contains a secret. A URL in which nothing is secret comes back
   * unchanged.
   */
  displayUrl(url: string): string {
    const { params, values } = this.sammle();
    if (params.size === 0 && values.size === 0) return url;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return this.redact(url);
    }
    let changed = false;

    if (u.password) {
      u.password = SECRET_MASK;
      changed = true;
    }
    if (u.username && RequestSecrets.isSecretIn(decodePath(u.username), values)) {
      u.username = SECRET_MASK;
      changed = true;
    }

    const segments = u.pathname.split('/');
    const masked = segments.map((seg) => {
      const teil = this.maskPart(decodePath(seg), values);
      return teil === null ? seg : encodeURIComponent(teil);
    });
    if (masked.some((seg, i) => seg !== segments[i])) {
      u.pathname = masked.join('/');
      changed = true;
    }

    if (u.search) {
      const out = new URLSearchParams();
      let queryChanged = false;
      for (const [name, value] of u.searchParams) {
        const teil = params.has(name.toLowerCase()) ? SECRET_MASK : this.maskPart(value, values);
        out.append(name, teil ?? value);
        if (teil !== null) queryChanged = true;
      }
      if (queryChanged) {
        u.search = out.toString();
        changed = true;
      }
    }

    if (u.hash && RequestSecrets.isSecretIn(decodePath(u.hash.slice(1)), values)) {
      u.hash = SECRET_MASK;
      changed = true;
    }

    // What is structurally not graspable (a secret in the host) is caught by the text pass.
    return this.redact(changed ? u.toString() : url);
  }

  /**
   * Erases every known secret from free text — in all notations (`schreibweisen`), case-insensitively —,
   * plus the value of every secret parameter in a quoted URL (`?api_key=…`). Whoever truncates text
   * truncates **afterwards**: a cut through the middle of a secret would leave a half that no pattern
   * finds anymore.
   */
  redact(text: string): string {
    if (!text) return text;
    const { params, values } = this.sammle();
    if (params.size === 0 && values.size === 0) return text;
    if (values.has(text.trim())) return SECRET_MASK;
    let out = text;
    for (const name of params) {
      // The name also encoded (`api+key`, `api%20key`) — the way a quoted URL writes it.
      const namen = new Set([
        name,
        encodeURIComponent(name),
        new URLSearchParams({ [name]: '' }).toString().slice(0, -1),
      ]);
      const alt = [...namen].map(escapeRegExp).join('|');
      out = out.replace(
        new RegExp(`([?&;](?:${alt})=)[^&#\\s"'<>\\\\]*`, 'gi'),
        `$1${SECRET_MASK}`
      );
    }
    const re = muster(values, MIN_SUBSTRING_LENGTH);
    return re ? out.replace(re, SECRET_MASK) : out;
  }

  /**
   * Erases secrets of the request from the **data of the remote side** (ADR 0437, decision 7): every
   * string in arrays and plain objects that contains a secret of at least
   * `MIN_DATA_SECRET_LENGTH` characters — for example a follow-up URL that the remote side built from the
   * incoming query. A secret of the request is never legitimate payload. Copies only what changes;
   * without a matching secret the value comes back unchanged (same reference).
   */
  redactData<T>(value: T): T {
    const { values } = this.sammle();
    const re = muster(values, MIN_DATA_SECRET_LENGTH);
    if (!re) return value;
    const probe = new RegExp(re.source, 'i');
    const walk = (v: unknown, depth: number): unknown => {
      if (typeof v === 'string') return probe.test(v) ? v.replace(re, SECRET_MASK) : v;
      if (depth > MAX_DATA_DEPTH || v === null || typeof v !== 'object') return v;
      if (Array.isArray(v)) {
        let copy: unknown[] | null = null;
        for (let i = 0; i < v.length; i++) {
          const n = walk(v[i], depth + 1);
          if (n !== v[i]) {
            copy ??= v.slice();
            copy[i] = n;
          }
        }
        return copy ?? v;
      }
      if (!istSchlichtesObjekt(v)) return v;
      let copy: Record<string, unknown> | null = null;
      for (const [k, item] of Object.entries(v)) {
        const n = walk(item, depth + 1);
        if (n !== item) {
          copy ??= { ...v };
          copy[k] = n;
        }
      }
      return copy ?? v;
    };
    return walk(value, 0) as T;
  }

  /**
   * Erases the secrets from an exception before it leaves the fetch path — message, stack
   * (pino writes it to the log), own properties (`url`, `input`, `details` …) and the chain
   * of causes (also `AggregateError.errors`). Type, status and code stay, so that callers can keep
   * telling the exception apart.
   *
   * **Never throws** — the helper stands on the error path. Only what changes is written, and
   * via `Object.defineProperty` (a `DOMException` has only a getter for `message`); if an object
   * cannot be cleaned (frozen), a cleaned replacement with the same prototype comes back. The return
   * value is therefore the exception that is passed on — not always `err`.
   */
  redactError<T>(err: T): T {
    try {
      if (this.isEmpty) return err;
      return this.bereinige(err, 0, new Set()) as T;
    } catch {
      // Last line of defense: better an exception without details than the original with a secret.
      return new Error(
        'request failed — details withheld because they could not be cleaned of secrets'
      ) as unknown as T;
    }
  }

  /** Strings, arrays and plain objects in properties of an exception (text rules). */
  private redactStruktur(v: unknown, depth: number, seen: Set<unknown>): unknown {
    if (typeof v === 'string') return this.redact(v);
    if (v instanceof Error) return this.bereinige(v, depth + 1, seen);
    if (depth > 5 || v === null || typeof v !== 'object' || seen.has(v)) return v;
    seen.add(v);
    if (Array.isArray(v)) {
      const n = v.map((x) => this.redactStruktur(x, depth + 1, seen));
      return n.some((x, i) => x !== v[i]) ? n : v;
    }
    if (!istSchlichtesObjekt(v)) return v;
    let copy: Record<string, unknown> | null = null;
    for (const [k, item] of Object.entries(v)) {
      const n = this.redactStruktur(item, depth + 1, seen);
      if (n !== item) {
        copy ??= { ...v };
        copy[k] = n;
      }
    }
    return copy ?? v;
  }

  private bereinige(e: unknown, depth: number, seen: Set<unknown>): unknown {
    if (typeof e === 'string') return this.redact(e);
    // A thrown plain object (`throw { message }`) is cleaned like data.
    if (istSchlichtesObjekt(e)) return this.redactStruktur(e, depth, seen);
    if (!(e instanceof Error) || depth > 5 || seen.has(e)) return e;
    seen.add(e);

    const aenderungen = new Map<string, unknown>();
    for (const key of ['message', 'stack']) {
      const alt = lies(e, key);
      if (typeof alt !== 'string') continue;
      const neu = this.redact(alt);
      if (neu !== alt) aenderungen.set(key, neu);
    }
    for (const key of Object.getOwnPropertyNames(e)) {
      if (key === 'message' || key === 'stack') continue;
      const desc = Object.getOwnPropertyDescriptor(e, key);
      if (!desc || !('value' in desc)) continue;
      const neu = this.redactStruktur(desc.value, depth, seen);
      if (neu !== desc.value) aenderungen.set(key, neu);
    }
    if (aenderungen.size === 0) return e;

    try {
      for (const [key, value] of aenderungen) {
        const desc = Object.getOwnPropertyDescriptor(e, key);
        Object.defineProperty(e, key, {
          value,
          writable: true,
          configurable: true,
          enumerable: desc?.enumerable ?? false,
        });
      }
      return e;
    } catch {
      return RequestSecrets.ersatz(e, aenderungen);
    }
  }

  /**
   * A cleaned replacement for an exception that cannot be changed: the same prototype (so
   * `instanceof`, `AppError` with status and code), own properties with the cleaned values.
   */
  private static ersatz(e: Error, aenderungen: Map<string, unknown>): Error {
    try {
      const neu = Object.create(Object.getPrototypeOf(e) as object) as Error;
      for (const key of Object.getOwnPropertyNames(e)) {
        const desc = Object.getOwnPropertyDescriptor(e, key);
        if (!desc || !('value' in desc)) continue;
        Object.defineProperty(neu, key, {
          value: aenderungen.has(key) ? aenderungen.get(key) : desc.value,
          writable: true,
          configurable: true,
          enumerable: desc.enumerable ?? false,
        });
      }
      for (const key of ['name', 'message', 'stack']) {
        if (Object.prototype.hasOwnProperty.call(neu, key)) continue;
        const wert = aenderungen.has(key) ? aenderungen.get(key) : lies(e, key);
        if (typeof wert === 'string') {
          Object.defineProperty(neu, key, { value: wert, writable: true, configurable: true });
        }
      }
      return neu;
    } catch {
      const meldung = aenderungen.get('message');
      const neu = new Error(typeof meldung === 'string' ? meldung : 'request failed');
      const name = lies(e, 'name');
      if (typeof name === 'string') neu.name = name;
      return neu;
    }
  }
}
