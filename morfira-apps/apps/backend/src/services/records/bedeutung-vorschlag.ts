import {
  belegteWerte,
  readBedeutungsVorschlag,
  type BedeutungsVorschlag,
  type BedeutungsVorschlagAnfrage,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { feldSicht, gekuerzt } from '../ai/app-sicht.js';
import { parseJsonReply } from '../ai/data-enrich.js';
import { createChatMessage } from '../ai/llm-client.js';
import { feldProfil } from './collection-profile.js';
import { resolveCollectionTable } from './collection-table.js';
import { listCollectionSchemas } from './record-store.js';
import { verlangeGanzeAntwort } from '../ai/ausgabegrenze.js';
import { sprachName } from '../ai/antwort-sprache.js';
import { betriebsSprache } from '../texte/index.js';

/**
 * Suggest meaning (ADR 0246).
 *
 * Phase 2a showed that maintained meaning works (23/23) — but a human maintained it,
 * completely. This service has a language model write a **draft** that the human reviews in the
 * data model editor. It writes nothing: the reply goes to the editor, and only saving
 * turns the draft into a statement (E3).
 *
 * **What the model sees** — and what not (E8): names, types, labels, choice values (they are
 * in the schema), reference targets, meaning already maintained, the app description, the other tables and
 * the **profile** (fill rate, count per choice value). **No records, no sample values** —
 * personal data goes to a model only after PII phase 2, and for abbreviations the distribution suffices.
 *
 * **Which model** (ADR 0247, F1): its own function `meaning`, without its own setting the assistant's model
 * — not the global default model. In spike V2 `gpt-4o-mini` invented meanings for abbreviations
 * that a strong model left out; a suggestion costs ≈ 3 k tokens per table.
 *
 * **Evidence** (ADR 0247, F2): per field the server determines which suggested value meanings
 * are backed (`belegteWerte`). The editor adopts none of them unasked; guessed ones it highlights.
 *
 * **Length:** the output limit grows with the number of fields (`ausgabeGrenze`). With the fixed default for
 * chat calls (1024 tokens), the stronger model from F1 cut off the reply for a table with eight
 * fields — and a truncated JSON arrived as an **empty** suggestion, not as an error. An
 * unreadable reply is therefore an error (`AI_REPLY_UNREADABLE`).
 */

/** Output tokens for a suggestion: measured ≈ 110 per field (Sonnet), with headroom and a cap. */
export function ausgabeGrenze(felder: number): number {
  return Math.min(8000, 800 + 250 * felder);
}

const SYSTEM = [
  'You describe the data model of a business application for people and for AI assistants',
  'that will later answer questions about the data.',
  'Answer only as JSON in this form:',
  '{"table":{"description":"…","synonyms":["…"]},',
  '"fields":{"<field name>":{"description":"…","synonyms":["…"],"valueMeanings":{"<value>":"…"},"unit":"…","sensitivity":"personal"}}}',
  'Rules:',
  '- Write briefly and factually: one sentence per description.',
  '- valueMeanings only for codes whose meaning follows reliably from the name, label, app',
  '  description or profile. If a code cannot be interpreted reliably, leave it out — a wrong',
  '  meaning is worse than none.',
  '- unit only if the unit is backed (e.g. "net" from the app description).',
  '- sensitivity "personal" only for fields that identify a natural person',
  '  (name of a person, address, phone, e-mail); "confidential" for business secrets.',
  '- Do not repeat information that is already maintained; leave out fields without a sensible',
  '  suggestion.',
].join('\n');

/**
 * The language of descriptions, synonyms and value meanings (AP9): the person who maintains the
 * data model reviews the draft, and their language is the one the app is described in.
 */
function systemPrompt(sprache: string): string {
  return (
    `${SYSTEM}\n- Write descriptions, synonyms and value meanings in ${sprachName(sprache)}; ` +
    'keep field names and values as they are.'
  );
}

export async function schlageBedeutungVor(
  appId: number,
  collection: string,
  entwurf: BedeutungsVorschlagAnfrage,
  /** The language of the person asking (`resolveLocale(req)`); without one the instance's. */
  sprache: string = betriebsSprache()
): Promise<BedeutungsVorschlag> {
  const [appRes, alle, table] = await Promise.all([
    pool.query<{ name: string; description: string | null }>(
      "SELECT name, meta->>'description' AS description FROM app.application WHERE id = $1",
      [appId]
    ),
    listCollectionSchemas(appId),
    resolveCollectionTable(pool, appId, collection),
  ]);
  // Profile only where the table already exists — an unsaved draft has no data.
  const profil = table ? await feldProfil(table, entwurf.fields) : undefined;
  const app = appRes.rows[0];
  const eingabe = {
    app: {
      name: app?.name ?? '',
      ...(app?.description ? { description: gekuerzt(app.description, 4000) } : {}),
    },
    table: {
      name: collection,
      ...(entwurf.description ? { description: entwurf.description } : {}),
      fields: feldSicht(entwurf.fields),
      ...(profil ? { profile: profil } : {}),
    },
    otherTables: alle
      .filter((s) => s.collection !== collection)
      .map((s) => ({
        name: s.collection,
        ...(s.description ? { description: s.description } : {}),
        fields: s.fields.map((f) => f.name),
      })),
  };
  const antwort = await createChatMessage(
    {
      system: systemPrompt(sprache),
      messages: [{ role: 'user', content: JSON.stringify(eingabe) }],
      temperature: 0,
      maxTokens: ausgabeGrenze(entwurf.fields.length),
      ...(entwurf.model ? { model: entwurf.model } : {}),
    },
    'meaning',
    { appId, kind: 'meaning' }
  );
  const roh = parseJsonReply(
    verlangeGanzeAntwort(antwort, 'Bedeutung vorschlagen', ausgabeGrenze(entwurf.fields.length))
  );
  if (!roh || typeof roh !== 'object' || Array.isArray(roh)) {
    throw new AppError(
      502,
      'AI_REPLY_UNREADABLE',
      'The model response was incomplete or not JSON — please request the suggestion again.'
    ).withMessageKey('serverErrors.bedeutungVorschlag.replyUnreadable');
  }
  const vorschlag = readBedeutungsVorschlag(roh);
  const quellen = {
    collection,
    ...(app?.description ? { appDescription: app.description } : {}),
    ...(entwurf.description ? { tableDescription: entwurf.description } : {}),
  };
  const belegt: Record<string, string[]> = {};
  for (const feld of feldSicht(entwurf.fields)) {
    const vm = vorschlag.fields[feld.name]?.valueMeanings;
    const werte = vm ? belegteWerte(feld, vm, quellen) : [];
    if (werte.length > 0) belegt[feld.name] = werte;
  }
  return { ...vorschlag, belegt };
}
