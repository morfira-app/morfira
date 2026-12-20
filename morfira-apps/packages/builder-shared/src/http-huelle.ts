/**
 * The response of an `http_request` sits in an **envelope**: `${vars.<resultKey>}` is
 * `{ status, ok, headers, body }` (when paging additionally `pages`, in a test run
 * `{ would, method, url }`). What the other side sent is under `.body`.
 *
 * A path that names another field directly after the key — `${vars.lookup.totalItems}` — can
 * therefore **never** find anything. It resolves empty, and a condition on it is silently false.
 * That is how the page "Bücher" (app "Listen", 2026-10-30) never searched successfully on Google
 * Books: Google delivered hits, the action asked for `lookup.totalItems` instead of
 * `lookup.body.totalItems`. The assistant's tool description had taught it exactly that ("the parsed
 * response is stored in ${vars.resp}").
 *
 * The intent is unambiguous — the field in the body is meant. Hence: the assistant gets the path
 * corrected and is told what was corrected (tolerance where there is nothing to guess, ADR 0124); the
 * editor reports it as an error. Both read this one detection. Pure.
 */

/** Fields of the envelope — anything else directly after the key is a path into nothing. */
export const HTTP_HUELLE_FELDER: ReadonlySet<string> = new Set([
  'status',
  'ok',
  'headers',
  'body',
  'pages',
  'would',
  'method',
  'url',
]);

export interface HuellenFund {
  nodeId: string;
  /** The start of the path as it stood — `vars.lookup.totalItems` or `lookup.items`. */
  vorher: string;
  /** The same start of the path with `.body` in between. */
  nachher: string;
}

interface FlowNode {
  id: string;
  type: string;
}

/**
 * The keys that unambiguously carry an HTTP envelope: `resultKey` of an `http_request` that no
 * other step also writes (then it would be open which value is meant).
 */
function huellenSchluessel(nodes: readonly FlowNode[]): Set<string> {
  const http = new Set<string>();
  const andere = new Set<string>();
  for (const node of nodes) {
    const key = (node as { resultKey?: unknown }).resultKey;
    if (typeof key !== 'string' || key === '') continue;
    (node.type === 'http_request' ? http : andere).add(key);
  }
  for (const key of andere) http.delete(key);
  return http;
}

const VARS_PFAD = /\$\{vars\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g;
const NICHT_DURCHSUCHT = new Set(['id', 'type', 'position', 'resultKey']);

/**
 * Finds and corrects paths that read past the envelope. Returns the nodes with corrected strings
 * (unchanged nodes stay the same objects) and one finding per location.
 */
export function huellenPfadeKorrigieren<T extends FlowNode>(
  nodes: readonly T[]
): { nodes: T[]; funde: HuellenFund[] } {
  const schluessel = huellenSchluessel(nodes);
  const funde: HuellenFund[] = [];
  if (schluessel.size === 0) return { nodes: [...nodes], funde };

  const daneben = (key: string, feld: string) =>
    schluessel.has(key) && !HTTP_HUELLE_FELDER.has(feld);

  const text = (nodeId: string, wert: string, alsSchluessel: boolean): string => {
    // `${vars.lookup.totalItems}` in templates …
    let neu = wert.replace(VARS_PFAD, (ganz, key: string, feld: string) => {
      if (!daneben(key, feld)) return ganz;
      funde.push({ nodeId, vorher: `vars.${key}.${feld}`, nachher: `vars.${key}.body.${feld}` });
      return `\${vars.${key}.body.${feld}`;
    });
    // … and `lookup.items` in fields that name a variable path (`sourceKey`, `itemsKey` …).
    if (alsSchluessel) {
      const m = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)(.*)$/.exec(neu);
      if (m && daneben(m[1]!, m[2]!)) {
        funde.push({ nodeId, vorher: `${m[1]}.${m[2]}`, nachher: `${m[1]}.body.${m[2]}` });
        neu = `${m[1]}.body.${m[2]}${m[3]}`;
      }
    }
    return neu;
  };

  const wert = (nodeId: string, v: unknown, feldName: string): unknown => {
    if (typeof v === 'string') {
      return text(nodeId, v, feldName !== 'resultKey' && /Key$/.test(feldName));
    }
    if (Array.isArray(v)) {
      let geaendert = false;
      const neu = v.map((x) => {
        const y = wert(nodeId, x, '');
        if (y !== x) geaendert = true;
        return y;
      });
      return geaendert ? neu : v;
    }
    if (v && typeof v === 'object') {
      let geaendert = false;
      const neu: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const y = wert(nodeId, x, k);
        if (y !== x) geaendert = true;
        neu[k] = y;
      }
      return geaendert ? neu : v;
    }
    return v;
  };

  const ergebnis = nodes.map((node) => {
    let geaendert = false;
    const neu: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const y = NICHT_DURCHSUCHT.has(k) ? v : wert(node.id, v, k);
      if (y !== v) geaendert = true;
      neu[k] = y;
    }
    return geaendert ? (neu as T) : node;
  });
  return { nodes: ergebnis, funde };
}
