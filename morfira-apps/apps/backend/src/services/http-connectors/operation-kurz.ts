/**
 * An operation in short form for the follow-up questions to a human (ADR 0444, correction M1): when
 * activating a connector (`aktivierungsBefund`) and when the assistant changes operations
 * (`set_connector_operations`). Whoever consents should see what a call **sends** — method, path,
 * effect, constant headers, fixed and prefilled values —, not just the key. A “reads” via `POST` is
 * shown explicitly, along with whether a human confirmed it.
 *
 * Values come from the descriptor, not from payload data; an operation carries no secret
 * (ADR 0439). Truncated so that a follow-up question stays readable.
 */

import { ohneSteuerzeichen } from '@morfira/zod-schemas';

interface OperationFuerKurz {
  key?: unknown;
  method?: unknown;
  path?: unknown;
  effect?: unknown;
  readConfirmed?: unknown;
  headers?: unknown;
  params?: unknown;
  query?: unknown;
  pollHint?: unknown;
  pollHintLautDatei?: unknown;
}

const WIRKUNG: Record<string, string> = { read: 'liest', write: 'schreibt', delete: 'löscht' };

function kurz(wert: unknown, max = 40): string {
  // Control and bidi characters never literally (second round, N4): visible as ⟨U+202E⟩.
  const text = ohneSteuerzeichen(typeof wert === 'string' ? wert : (JSON.stringify(wert) ?? ''));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Default headers of the connector for a follow-up question (second round, N2): name **and** value — a
 * `${secret:…}` reference stays a reference (the value of the secret is nowhere in the
 * configuration). Truncated and without control characters.
 */
export function kopfzeilenKurz(headers: unknown): string | null {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return null;
  const paare = Object.entries(headers as Record<string, unknown>);
  if (paare.length === 0) return null;
  return paare.map(([k, v]) => `${kurz(k, 60)}=${kurz(v, 60)}`).join(', ');
}

/** Does the operation read without a follow-up obligation — `GET` with “reads”? Everything else is always listed individually. */
export function istHarmlos(op: { effect?: unknown; method?: unknown }): boolean {
  return op.effect === 'read' && op.method === 'GET';
}

export function wirkungText(effect: unknown): string {
  return WIRKUNG[String(effect)] ?? String(effect);
}

export function operationKurz(op: OperationFuerKurz): string {
  const methode = String(op.method ?? '?');
  const teile: string[] = [];
  let wirkung = wirkungText(op.effect);
  if (op.effect === 'read' && methode === 'POST') {
    wirkung +=
      op.readConfirmed === true
        ? ' — PER POST, von einem Menschen als lesend bestätigt'
        : ' — PER POST, NICHT als lesend bestätigt (keine Datenquelle sendet es)';
  }
  const kopf =
    op.headers && typeof op.headers === 'object'
      ? Object.entries(op.headers as Record<string, unknown>)
      : [];
  if (kopf.length > 0)
    teile.push(`Kopfzeilen: ${kopf.map(([k, v]) => `${k}=${kurz(v)}`).join(', ')}`);
  // Fixed query templates (ADR 0447 K7): the JQL of a search is part of what the call does.
  const query =
    op.query && typeof op.query === 'object' && !Array.isArray(op.query)
      ? Object.entries(op.query as Record<string, unknown>)
      : [];
  if (query.length > 0)
    teile.push(`Query: ${query.map(([k, v]) => `${k}=${kurz(v, 120)}`).join(', ')}`);
  // Recommendation for fetching on a schedule (N3) — from a foreign file explicitly “according to the file”.
  if (op.pollHint && typeof op.pollHint === 'object') {
    const h = op.pollHint as Record<string, unknown>;
    const teil =
      h['kind'] === 'timestamp'
        ? `Zeitstempel ${kurz(h['field'])} → ${kurz(h['param'])}, Kennung ${kurz(h['idField'])}, Überlappung ${kurz(h['overlapSeconds'])} s`
        : h['kind'] === 'delta'
          ? `Folgeadresse ${kurz(h['deltaPath'])}`
          : `Kennungen ${kurz(h['idField'])}`;
    teile.push(`Abruf-Empfehlung${op.pollHintLautDatei === true ? ' (laut Datei)' : ''}: ${teil}`);
  }
  const params = Array.isArray(op.params) ? (op.params as Array<Record<string, unknown>>) : [];
  const fest = params.filter((p) => p['fixed'] === true && p['default'] !== undefined);
  const vorgabe = params.filter((p) => p['fixed'] !== true && p['default'] !== undefined);
  const wert = (p: Record<string, unknown>) =>
    `${String(p['name'] ?? p['key'])}${p['in'] === 'header' ? ' (Kopfzeile)' : ''}=${kurz(p['default'])}`;
  if (fest.length > 0) teile.push(`fest: ${fest.map(wert).join(', ')}`);
  if (vorgabe.length > 0) teile.push(`Vorgabe: ${vorgabe.map(wert).join(', ')}`);
  return `„${kurz(op.key ?? '?', 60)}“ (${kurz(methode, 10)} ${kurz(op.path ?? '?', 200)}, ${wirkung}${
    teile.length > 0 ? `; ${teile.join('; ')}` : ''
  })`;
}
