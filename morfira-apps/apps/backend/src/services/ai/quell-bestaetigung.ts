import { findApiSources, isFreeApiSource } from '@morfira/builder-shared';
import { ohneSteuerzeichen } from '@morfira/zod-schemas';

import type { AgentToolContext } from './tools.js';
import { anfrageSprache, verlangeBestaetigung } from './bestaetigung.js';
import { text } from '../texte/index.js';

/**
 * Free `api` sources with a method other than `GET` (ADR 0443 § 3, second round N4): they send on
 * **every** page view without anyone clicking — and unlike an operation, no person has confirmed
 * here that the call only reads. The assistant therefore sets such a source only with the
 * follow-up question with code; a person in the editor can still do it (with a note at the field).
 */
function sendendeFreieQuellen(wert: unknown): Record<string, unknown>[] {
  return findApiSources(wert).filter(
    (ds) => isFreeApiSource(ds) && typeof ds['method'] === 'string' && ds['method'] !== 'GET'
  );
}

/** JSON with sorted keys — the same source should look the same, regardless of the order. */
function stabil(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stabil).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stabil((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/**
 * Asks back when this call sets a **new or changed** free source that does not read via `GET`.
 * One saved unchanged stays editable without a follow-up question. `null` = continue.
 */
export function verlangeFreiePostBestaetigung(
  ctx: Pick<AgentToolContext, 'username' | 'humanMessage' | 'confirmations' | 'kanal' | 'sprache'>,
  appId: number,
  werkzeug: string,
  neu: unknown,
  alt?: unknown
): string | null {
  const bestand = new Set(sendendeFreieQuellen(alt ?? null).map(stabil));
  const neue = sendendeFreieQuellen(neu).filter((q) => !bestand.has(stabil(q)));
  if (neue.length === 0) return null;
  const nenne = (q: Record<string, unknown>) =>
    ohneSteuerzeichen(
      `${String(q['method'])} ${String(q['endpoint'] ?? '?')}${
        typeof q['httpConnectorId'] === 'number' ? ` (REST-API #${q['httpConnectorId']})` : ''
      }`
    ).slice(0, 300);
  return verlangeBestaetigung(ctx, {
    werkzeug,
    appId,
    ziel: neue.map(stabil).join('\n'),
    wort: 'SENDEN',
    beschreibung: text(anfrageSprache(ctx), 'bau.quelleSendet', {
      quellen: neue.map(nenne).join('; '),
    }),
  });
}
