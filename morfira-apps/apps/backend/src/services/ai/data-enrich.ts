import { createChatMessage, type LlmScope } from './llm-client.js';
import type { LlmChatResult } from './providers/types.js';
import { verlangeGanzeAntwort } from './ausgabegrenze.js';
import { antwortIn } from './antwort-sprache.js';
import { betriebsSprache } from '../texte/index.js';

/**
 * AI data enrichment (R2) as shared, provider-neutral helpers for the **action** and the
 * **workflow** engine. Deliberately **no** code eval: the model delivers JSON, which is parsed
 * defensively here and mixed into the rows. All calls go through the tool-less
 * `createChatMessage` path (G2 facade — env-gated, no write path).
 */
export type Row = Record<string, unknown>;

/**
 * Which app the call comes from. Helps decide which LLM connection applies (migration 108) —
 * an app-specific connection beats the global one. If there is none, the instance-wide default connection applies.
 */
export interface EnrichScope {
  appId?: number;
}

/** Extract the assistant's text and parse it as JSON, tolerating ```-fences / surrounding prose. */
export function parseJsonReply(msg: LlmChatResult): unknown {
  const fenced = msg.text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '');
  try {
    return JSON.parse(fenced);
  } catch {
    // Fall back to the first {...} or [...] block in the reply.
    const match = fenced.match(/[[{][\s\S]*[\]}]/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Only the requested fields from a model response (ADR 0172). The model reads foreign text —
 * an email, a scan —, and a sentence in it can make it deliver further keys
 * (`status`, `record_key`, …). Taken over into the row, a later `upsert_record` would write them too.
 * What is not in the step's schema is discarded; a non-object yields `{}`.
 */
export function onlySchemaFields(value: unknown, schema: Record<string, string>): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Row = {};
  for (const key of Object.keys(schema)) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      out[key] = (value as Row)[key];
    }
  }
  return out;
}

/**
 * Only the scope fields from the options — the rest belongs to the prompt, not to the connection choice.
 * The kind in the usage record is always `enrich` here (ADR 0180), whether action or workflow.
 */
function scopeOf(opts: EnrichScope): LlmScope {
  return opts.appId !== undefined ? { appId: opts.appId, kind: 'enrich' } : { kind: 'enrich' };
}

export interface ClassifyOptions extends EnrichScope {
  textColumn: string;
  categories: string[];
  resultColumn: string;
  model?: string;
}

/**
 * Output limits of the enrichment (ADR 0496). Until now `classify`/`extract` sent no limit,
 * and the driver took its default of 1,024 tokens — too little for a batch of 50 rows with three fields:
 * the JSON response broke off, and every row silently got `null`. Calculated per row with
 * headroom, capped below the threshold from which the SDK demands streaming for non-streamed calls.
 */
export const ANREICHERUNG_HOECHSTENS = 16_000;
export function klassifiziereGrenze(zeilen: number): number {
  return Math.min(ANREICHERUNG_HOECHSTENS, 256 + zeilen * 32);
}
export function extrahiereGrenze(zeilen: number, felder: number): number {
  return Math.min(ANREICHERUNG_HOECHSTENS, 256 + zeilen * (32 + felder * 48));
}

/** Assigns each row one of `categories` based on `textColumn`, written to `resultColumn`. */
export async function classifyRows(rows: Row[], opts: ClassifyOptions): Promise<Row[]> {
  const samples = rows.map((r, i) => ({ index: i, text: String(r[opts.textColumn] ?? '') }));
  const system =
    'You are a classifier. Assign each entry exactly one of the given categories. ' +
    `Allowed categories: ${opts.categories.join(', ')}. ` +
    'Answer only with a JSON array: [{ "index": <number>, "category": "<category>" }]. ' +
    'Copy the category exactly as given.';
  const maxTokens = klassifiziereGrenze(rows.length);
  const reply = await createChatMessage(
    {
      system,
      messages: [{ role: 'user', content: JSON.stringify(samples) }],
      maxTokens,
      ...(opts.model ? { model: opts.model } : {}),
    },
    'classify',
    scopeOf(opts)
  );
  const parsed = parseJsonReply(verlangeGanzeAntwort(reply, 'ai_classify', maxTokens));
  const list = Array.isArray(parsed)
    ? (parsed as Array<{ index?: number; category?: string }>)
    : [];
  const byIndex = new Map(list.map((e) => [Number(e.index), String(e.category ?? '')]));
  return rows.map((r, i) => ({ ...r, [opts.resultColumn]: byIndex.get(i) ?? null }));
}

export interface ExtractOptions extends EnrichScope {
  textColumn: string;
  /** Field name → type hint (e.g. { betrag: 'number', faellig_am: 'date' }). */
  schema: Record<string, string>;
  model?: string;
}

/** Extracts the schema fields from each row's `textColumn` and merges them into the row. */
export async function extractRows(rows: Row[], opts: ExtractOptions): Promise<Row[]> {
  const fields = Object.entries(opts.schema)
    .map(([k, t]) => `"${k}" (${t})`)
    .join(', ');
  const samples = rows.map((r, i) => ({ index: i, text: String(r[opts.textColumn] ?? '') }));
  const system =
    'Extract the following fields from each entry: ' +
    `${fields}. If a value is missing, give null. ` +
    'Answer only with a JSON array: [{ "index": <number>, "fields": { ... } }].';
  const maxTokens = extrahiereGrenze(rows.length, Object.keys(opts.schema).length);
  const reply = await createChatMessage(
    {
      system,
      messages: [{ role: 'user', content: JSON.stringify(samples) }],
      maxTokens,
      ...(opts.model ? { model: opts.model } : {}),
    },
    'extract',
    scopeOf(opts)
  );
  const parsed = parseJsonReply(verlangeGanzeAntwort(reply, 'ai_extract', maxTokens));
  const list = Array.isArray(parsed)
    ? (parsed as Array<{ index?: number; fields?: Record<string, unknown> }>)
    : [];
  const byIndex = new Map(
    list.map((e) => [Number(e.index), onlySchemaFields(e.fields, opts.schema)])
  );
  return rows.map((r, i) => ({ ...r, ...(byIndex.get(i) ?? {}) }));
}

/**
 * Summarizes all rows into a single text given an already token-resolved `prompt`. A person reads
 * the summary: `sprache` is theirs (the run's `sys.LOCALE`), otherwise the instance language.
 */
export async function summarizeRows(
  rows: Row[],
  opts: EnrichScope & { prompt: string; maxTokens?: number; model?: string; sprache?: string }
): Promise<string> {
  const system =
    'You summarize the provided data concisely. Answer as plain text. ' +
    antwortIn(opts.sprache ?? betriebsSprache());
  const reply = await createChatMessage(
    {
      system,
      messages: [{ role: 'user', content: `${opts.prompt}\n\nData:\n${JSON.stringify(rows)}` }],
      ...(opts.maxTokens !== undefined ? { maxTokens: opts.maxTokens } : {}),
      ...(opts.model ? { model: opts.model } : {}),
    },
    'summarize',
    scopeOf(opts)
  );
  return verlangeGanzeAntwort(reply, 'ai_summarize', opts.maxTokens).text.trim();
}
