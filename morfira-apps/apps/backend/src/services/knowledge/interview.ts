import type { ContextTree } from '@morfira/types';
import { pool, queryReadOnly } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { feldSicht, type FeldSicht } from '../ai/app-sicht.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { createChatMessage } from '../ai/llm-client.js';
import { stripOuterFence } from '../ai/note-assist.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import { columnIdent, resolveCollectionTable } from '../records/collection-table.js';
import { anchorFrontmatter, anchorsFor, tableAnchor, type AnchorTarget } from './anchors.js';
import { coreFehler, zugang } from './context.js';
import { ladeInventar, sichtbareTabellen, type Auth } from './coverage.js';
import { profileTable, STICHPROBE, type Befund } from './interview-profile.js';
import { verlangeGanzeAntwort } from '../ai/ausgabegrenze.js';
import { sprachName, spracheAusKontext } from '../ai/antwort-sprache.js';
import { instanceDefaultLocale } from '../locale.js';
import { datum, text, type TextKey } from '../texte/index.js';

/**
 * The interview (Knowledge expansion M8, K15; ADR 0351): the AI asks, the human answers, and every
 * answer becomes a note on the table or field it was about.
 *
 * Companies have had wikis for 25 years, and they are empty — documenting is a separate, unrewarded
 * activity. The interview reverses the initiative. Three parts:
 *
 * 1. **Findings without a model** (`interview-profile.ts`): the profiler reads a sample of the table
 *    via the read role of **its** app and reports what can only be explained with experience.
 * 2. **Exactly one question per finding** (spike V8): one call via `llm-client.ts` (E4), consumption kind
 *    `interview`. If the model lacks a question, the finding stands there as the question — the interview never
 *    depends on a wording.
 * 3. **The answer is a note in the human's own words** — no text from the model, hence no
 *    draft: whoever answers approves it themselves with “Festhalten” (record) (K15, point 4). The note carries the
 *    anchors from M4, the origin is visible beneath it, and the property `interview` remembers
 *    the finding — at the next interview it counts as answered.
 */

/** A question of the interview: the finding, the question, a suggestion for the title of the note. */
export interface InterviewFrage extends Befund {
  /** Unique across all tables: `<tabellen-anker>|<art>:<feld>`. */
  key: string;
  question: string;
  title: string;
  /** Already answered in an earlier note. */
  answered: boolean;
}

export interface InterviewTabelle {
  slug: string;
  appName: string;
  table: string;
}

export interface Interviewziel {
  appId: number;
  slug: string;
  appName: string;
  table: string;
  fields: FeldSicht[];
  keyField: string | null;
  ident: string;
}

/** The property under which an interview note remembers the finding. */
export const INTERVIEW_PROPERTY = 'interview';

const NAME = /^[a-z][a-z0-9_]{0,62}$/;
const KUERZEL = /^[a-z0-9-]{1,100}$/;

/** The tables about which this person may conduct an interview — the same view as the coverage. */
export async function interviewTables(auth: Auth): Promise<InterviewTabelle[]> {
  const inv = await ladeInventar();
  const sichtbar = await sichtbareTabellen(auth, inv);
  const out: InterviewTabelle[] = [];
  for (const [slug, app] of inv.apps) {
    const erlaubt = sichtbar.get(slug);
    if (!erlaubt) continue;
    for (const table of app.tables.keys()) {
      if (erlaubt === 'all' || erlaubt.has(table)) out.push({ slug, appName: app.name, table });
    }
  }
  return out;
}

/**
 * The table that is asked about — only if the person may see it. Without a short code the app in
 * which the element stands. A table that does not exist and one that the person does not see
 * answer the same: otherwise foreign table names could be probed.
 */
export async function resolveInterviewTarget(
  appId: number,
  auth: Auth,
  slug: string | undefined,
  table: string
): Promise<Interviewziel> {
  if (!NAME.test(table) || (slug !== undefined && !KUERZEL.test(slug))) {
    throw new AppError(400, 'BAD_REQUEST', 'Not a table name');
  }
  const inv = await ladeInventar();
  const eigene = [...inv.apps].find(([, a]) => a.id === appId)?.[0];
  const kuerzel = slug ?? eigene;
  const app = kuerzel ? inv.apps.get(kuerzel) : undefined;
  const erlaubt = app && kuerzel ? (await sichtbareTabellen(auth, inv)).get(kuerzel) : undefined;
  if (
    !app ||
    !kuerzel ||
    !app.tables.has(table) ||
    !erlaubt ||
    (erlaubt !== 'all' && !erlaubt.has(table))
  ) {
    throw new AppError(404, 'NOT_FOUND', 'No such table to interview about');
  }
  const t = await resolveCollectionTable(pool, app.id, table);
  if (!t) throw new AppError(404, 'NOT_FOUND', 'No such table to interview about');
  return {
    appId: app.id,
    slug: kuerzel,
    appName: app.name,
    table,
    fields: feldSicht(t.schema.fields),
    keyField: t.schema.keyField ?? null,
    ident: t.ident,
  };
}

/** The findings of a table — read with the read role of the app that owns it. */
export async function profileTarget(ziel: Interviewziel, sprache?: string): Promise<Befund[]> {
  const felder = ziel.fields.filter((f) => NAME.test(f.name));
  if (felder.length === 0) return [];
  const zaehl = felder.map((f, i) => `count(${columnIdent(f.name)}) AS c${i}`).join(', ');
  const kopf = await queryReadOnly(
    `SELECT count(*) AS total, ${zaehl} FROM ${ziel.ident}`,
    [],
    15_000,
    {
      appId: ziel.appId,
    }
  );
  const zeile = (kopf.rows[0] ?? {}) as Record<string, unknown>;
  const filled = Object.fromEntries(felder.map((f, i) => [f.name, Number(zeile[`c${i}`] ?? 0)]));
  // Confidential fields (E8) are not read, only counted. Every column comes as text: `pg`
  // otherwise returns a date as `Date`, and the profiler would not see it (found in the walkthrough).
  const offen = felder.filter((f) => !f.sensitivity);
  const rows =
    offen.length === 0
      ? []
      : (
          await queryReadOnly(
            `SELECT ${offen.map((f) => `${columnIdent(f.name)}::text AS ${columnIdent(f.name)}`).join(', ')} FROM ${ziel.ident}
              ORDER BY record_key LIMIT ${STICHPROBE}`,
            [],
            15_000,
            { appId: ziel.appId }
          )
        ).rows;
  return profileTable({
    fields: felder,
    rows: rows as Array<Record<string, unknown>>,
    total: Number(zeile['total'] ?? 0),
    filled,
    keyField: ziel.keyField,
    sprache,
  });
}

/** The instruction to the model — the negative rule from V8 carries it. */
export const INTERVIEW_SYSTEM = [
  'You interview an experienced specialist of a business. They know the data from years of work;',
  'you only know the findings a program found in one table.',
  'Rules, without exception:',
  '- Ask exactly one question per finding, asking for the meaning or the reason.',
  '- Name the number or the example from the finding in the question.',
  '- Ask no question that could be asked without looking at the data.',
  '- Do not guess, do not suggest an answer, explain nothing.',
  '- Address the person politely and formally (in German with "Sie"), briefly and kindly.',
  '- For each finding, suggest a title for the note that will explain the answer (at most 60',
  '  characters, without a question mark).',
  'Answer only with a JSON array: [{"id": "B1", "frage": "…", "titel": "…"}, …]',
  '("frage" is the question, "titel" the title).',
].join('\n');

/**
 * The system prompt with the language of the person interviewed (AP9): they read the questions and
 * keep the titles — the findings arrive in their language already.
 */
export function interviewSystem(sprache: string): string {
  return `${INTERVIEW_SYSTEM}\nWrite the questions and titles in ${sprachName(sprache)}.`;
}

/** The input to the model: table, fields, numbered findings (pure). */
export function interviewPrompt(
  ziel: Pick<Interviewziel, 'appName' | 'table' | 'fields'>,
  befunde: Befund[]
): string {
  const felder = new Map(ziel.fields.map((f) => [f.name, f]));
  const zeilen = befunde.map((b, i) => {
    const f = felder.get(b.field);
    const bedeutung = f?.description
      ? ` (meaning according to the data model: ${f.description})`
      : '';
    const beispiele = b.examples.length ? ` Examples: ${b.examples.join(', ')}.` : '';
    return `B${i + 1} [field ${b.fieldLabel}${bedeutung}] ${b.facts}${beispiele}`;
  });
  return [`App "${ziel.appName}", table "${ziel.table}".`, '', 'Findings:', ...zeilen].join('\n');
}

/** The answer of the model, finding by finding — what is missing or broken stays empty (pure). */
export function parseQuestions(
  reply: string,
  anzahl: number
): Array<{ question?: string; title?: string }> {
  const out: Array<{ question?: string; title?: string }> = Array.from(
    { length: anzahl },
    () => ({})
  );
  const roh = stripOuterFence(reply);
  const start = roh.indexOf('[');
  const ende = roh.lastIndexOf(']');
  if (start < 0 || ende <= start) return out;
  let liste: unknown;
  try {
    liste = JSON.parse(roh.slice(start, ende + 1));
  } catch {
    return out;
  }
  if (!Array.isArray(liste)) return out;
  for (const e of liste as Array<Record<string, unknown>>) {
    const m = /^B(\d+)$/.exec(String(e?.['id'] ?? '').trim());
    const i = m ? Number(m[1]) - 1 : -1;
    if (i < 0 || i >= anzahl) continue;
    const frage = typeof e['frage'] === 'string' ? e['frage'].trim() : '';
    const titel = typeof e['titel'] === 'string' ? e['titel'].trim().replace(/\?+$/, '') : '';
    if (frage) out[i]!.question = frage.slice(0, 500);
    if (titel) out[i]!.title = titel.slice(0, 120);
  }
  return out;
}

/** The substitute title per kind of finding — in the catalog, in the language of the person. */
const ART_TITEL: Record<Befund['kind'], TextKey> = {
  format: 'wissen.titelFormat',
  key_gaps: 'wissen.titelLuecken',
  date_cluster: 'wissen.titelDatum',
  codes: 'wissen.titelKuerzel',
  negative: 'wissen.titelNegativ',
  duplicates: 'wissen.titelDoppelt',
  sparse: 'wissen.titelDuenn',
};

/** The findings that earlier interview notes already answer — over the visible holdings. */
async function beantwortet(
  appId: number,
  context: ContextTree,
  anker: string
): Promise<Set<string>> {
  const z = await zugang(appId, context);
  if (!z) return new Set();
  const res = await requestHttpConnectorJson(appId, z.connectorId, {
    path:
      `/api/v1/notes/properties?collection=${encodeURIComponent(z.collection)}` +
      `&key=${encodeURIComponent(INTERVIEW_PROPERTY)}`,
    headers: endUserHeaders(),
  });
  if (res.status !== 200)
    throw coreFehler(res.status, res.data, 'Wissen konnte nicht geladen werden');
  const werte = (Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : []).map(
    (r) => String(r['value'] ?? '')
  );
  return new Set(werte.filter((w) => w.startsWith(`${anker}|`)));
}

/** The questions of an interview: findings, one question per finding, earlier answers marked. */
export async function interviewQuestions(input: {
  appId: number;
  context: ContextTree;
  ziel: Interviewziel;
  model?: string | undefined;
  /** The language of the person interviewed (`resolveLocale(req)`); without one the instance's. */
  sprache?: string | undefined;
}): Promise<{ configured: boolean; table: InterviewTabelle; questions: InterviewFrage[] }> {
  const { appId, context, ziel } = input;
  const sprache = input.sprache ?? spracheAusKontext(context);
  const table = { slug: ziel.slug, appName: ziel.appName, table: ziel.table };
  if (!(await zugang(appId, context))) return { configured: false, table, questions: [] };
  const befunde = await profileTarget(ziel, sprache);
  const anker = tableAnchor({ slug: ziel.slug, table: ziel.table });
  const schon = await beantwortet(appId, context, anker);
  let formuliert: Array<{ question?: string; title?: string }> = befunde.map(() => ({}));
  if (befunde.length > 0) {
    const maxTokens = 300 + befunde.length * 160;
    const antwort = await createChatMessage(
      {
        system: interviewSystem(sprache),
        messages: [{ role: 'user', content: interviewPrompt(ziel, befunde) }],
        temperature: 0.3,
        maxTokens,
        ...(input.model ? { model: input.model } : {}),
      },
      'generate',
      { appId, kind: 'interview' }
    );
    // Truncated, the later findings would silently get the substitute question (ADR 0496).
    formuliert = parseQuestions(
      verlangeGanzeAntwort(antwort, 'Interview', maxTokens).text,
      befunde.length
    );
  }
  const questions = befunde.map((b, i) => {
    const key = `${anker}|${b.key}`;
    return {
      ...b,
      key,
      question: formuliert[i]?.question ?? text(sprache, 'wissen.ersatzFrage', { befund: b.facts }),
      title: formuliert[i]?.title ?? `${b.fieldLabel}: ${text(sprache, ART_TITEL[b.kind])}`,
      answered: schon.has(key),
    };
  });
  return { configured: true, table, questions };
}

/** The note for an answer: anchors, finding, text of the person, origin beneath (pure). */
export function interviewNoteBody(input: {
  target: AnchorTarget;
  key: string;
  title: string;
  question: string;
  answer: string;
  interviewer: string;
  date: Date;
  /** The language of the person who answers — the note is theirs. */
  sprache?: string | undefined;
}): string {
  const sprache = input.sprache ?? instanceDefaultLocale();
  const fm = anchorFrontmatter(anchorsFor(input.target)).replace(
    /\n---\n$/,
    `\n${INTERVIEW_PROPERTY}: ${JSON.stringify(input.key)}\n---\n`
  );
  const tag = datum(sprache, input.date, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const frage = input.question.replace(/\s+/g, ' ').trim();
  return (
    `${fm}# ${input.title}\n\n${input.answer.trim()}\n\n` +
    `${text(sprache, 'wissen.interviewHerkunft', { tag, person: input.interviewer, frage })}\n`
  );
}

const SCHLUESSEL = /^app:[a-z0-9-]+\/[a-z][a-z0-9_]*\|[a-z_]+:([a-z][a-z0-9_]*)$/;

/** Record an answer — as a note of the person, anchored on the field of the finding. */
export async function saveInterviewAnswer(input: {
  appId: number;
  context: ContextTree;
  ziel: Interviewziel;
  key: string;
  title: string;
  question: string;
  answer: string;
  interviewer: string;
  /** The language of the person who answers (`resolveLocale(req)`). */
  sprache?: string | undefined;
}): Promise<{ id: string; title: string }> {
  const { appId, context, ziel } = input;
  const m = SCHLUESSEL.exec(input.key);
  const anker = tableAnchor({ slug: ziel.slug, table: ziel.table });
  if (!m || !input.key.startsWith(`${anker}|`)) {
    throw new AppError(400, 'BAD_REQUEST', 'The finding does not belong to this table');
  }
  const feld = m[1]!;
  const titel = input.title.trim();
  if (!titel || titel.length > 200) throw new AppError(400, 'BAD_REQUEST', 'A title is required');
  if (!input.answer.trim()) throw new AppError(400, 'BAD_REQUEST', 'An answer is required');
  const z = await zugang(appId, context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const target: AnchorTarget = {
    slug: ziel.slug,
    table: ziel.table,
    ...(ziel.fields.some((f) => f.name === feld) ? { field: feld } : {}),
  };
  const res = await requestHttpConnectorJson(appId, z.connectorId, {
    method: 'POST',
    path: '/api/v1/notes',
    body: {
      collection: z.collection,
      title: titel,
      body_md: interviewNoteBody({
        target,
        key: input.key,
        title: titel,
        question: input.question,
        answer: input.answer,
        interviewer: input.interviewer,
        date: new Date(),
        sprache: input.sprache ?? spracheAusKontext(context),
      }),
      visibility: 'shared',
    },
    headers: endUserHeaders(),
  });
  if (res.status !== 201 && res.status !== 200) {
    throw coreFehler(res.status, res.data, 'Die Antwort konnte nicht festgehalten werden');
  }
  const row = (res.data ?? {}) as Record<string, unknown>;
  return { id: String(row['id'] ?? ''), title: String(row['title'] ?? titel) };
}
