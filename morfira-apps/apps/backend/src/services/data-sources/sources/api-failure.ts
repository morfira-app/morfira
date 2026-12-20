/**
 * When is a response an **error** and not a data row?
 *
 * The `api` source never asked this question: it read the response and passed it through `toRows` on
 * to the element — a `401` (key rejected), a `429` (quota exhausted) and a `422` (parameter
 * missing) thereby became a perfectly ordinary row. The user saw a hit list with one entry named
 * `status_message`, and whoever looked for the error looked in the wrong place.
 *
 * Kept pure so that the rule can be checked without a network (ADR 0112).
 */

/** Fields under which the common interfaces store their error message. */
const MESSAGE_FIELDS = ['status_message', 'message', 'Error', 'error', 'detail', 'title'] as const;

/** Descends a dot path (like `pickByPath`, local here so that the module stays pure). */
function atPath(value: unknown, path: string): unknown {
  let cur = value;
  for (const seg of path.split('.')) {
    cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[seg] : undefined;
  }
  return cur;
}

/** The remote system's message from a JSON response — or `undefined` if there is none. */
function messageOf(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  for (const field of MESSAGE_FIELDS) {
    const v = rec[field];
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return undefined;
}

export interface ApiResponseFacts {
  status: number;
  ok: boolean;
  body: unknown;
  /**
   * Dot path to a field whose **presence** makes the response an error — for
   * interfaces that fail with `200`. OMDb is the model case: an unknown title
   * answers the request with status 200 and `{"Response":"False","Error":"Movie not found!"}`.
   * Without this path that is technically indistinguishable from a hit.
   */
  errorPath?: string | undefined;
  /**
   * Scrubs the request's secrets (ADR 0437) — **before** truncating: a cut through the middle of a
   * secret would leave a half that no pattern finds afterwards.
   */
  redact?: ((text: string) => string) | undefined;
}

/**
 * Returns the error message — or `null` if the response is fine.
 *
 * Three cases, in this order:
 *  1. **HTTP status** outside 2xx (the remote system's message travels along if it names one).
 *  2. **Not JSON**: the body came back as a string although JSON was enforced — i.e. an
 *     HTML error page or a login mask. Before, this silently became "no rows".
 *  3. **`errorPath`**: the silent 200 rejection.
 */
export function readApiFailure(facts: ApiResponseFacts): string | null {
  return readApiFailureParts(facts)?.text ?? null;
}

/**
 * The same decision as `readApiFailure`, with separate parts (ADR 0443): `text` is the
 * information for admins (it contains what the remote system said), `neutral` the sentence without a word from the
 * remote system — it goes to everyone else, as with the `connector_call` step (ADR 0440 § 3).
 */
export interface ApiFailureParts {
  text: string;
  neutral: string;
  status: number;
  /** What the remote system said (scrubbed) — missing if it said nothing. */
  gegenstelle?: string;
}

export function readApiFailureParts(facts: ApiResponseFacts): ApiFailureParts | null {
  const tilge = facts.redact ?? ((t: string) => t);
  const status = facts.status;
  if (!facts.ok) {
    const detail = messageOf(facts.body);
    const neutral = `HTTP ${status} from the service`;
    return detail
      ? { text: `HTTP ${status}: ${tilge(detail)}`, neutral, status, gegenstelle: tilge(detail) }
      : { text: `HTTP ${status}`, neutral, status };
  }
  if (typeof facts.body === 'string') {
    const probe = tilge(facts.body.trim()).slice(0, 120);
    return probe === ''
      ? {
          text: 'Die Antwort war leer, erwartet wurde JSON.',
          neutral: 'the service answered with an empty body instead of JSON',
          status,
        }
      : {
          text: `Die Antwort war kein JSON: ${probe}`,
          neutral: 'the service did not answer with JSON',
          status,
          gegenstelle: probe,
        };
  }
  if (facts.errorPath) {
    const marker = atPath(facts.body, facts.errorPath);
    if (marker !== undefined && marker !== null && marker !== false && marker !== '') {
      const neutral = `the service reported an error (${facts.errorPath})`;
      return typeof marker === 'string'
        ? { text: tilge(marker), neutral, status, gegenstelle: tilge(marker) }
        : { text: `Antwort meldet einen Fehler (${facts.errorPath})`, neutral, status };
    }
  }
  return null;
}
