import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from './end-user-context.js';
import { createMessage } from './llm-client.js';
import type { LlmToolDef } from './providers/types.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import { betriebsSprache } from '../texte/index.js';
import { sprachName } from './antwort-sprache.js';

/**
 * The check run of the content gardener (Knowledge expansion M7, ADR 0347; Core ADR-062).
 *
 * Core finds the candidates — section pairs that resemble each other and name different values
 * for the same thing — deterministically and keeps the verdicts on the content. Judging happens **here**, via
 * `llm-client.ts`: that is where quota, PII protection and usage row sit (decision E4); a
 * second model path in Core would need everything a second time.
 *
 * Measured in spike V2 (202 candidates, 18 control samples):
 * - **The surroundings decide.** Without the section before and after, the best model reported
 *   twice as many pairs as there really were — with every false alarm the resolution stood next to it.
 * - **The answer belongs in a schema**, not in free text: one model once sent two
 *   JSON objects in a row, another ran into the output limit with its thinking.
 * - **“Outdated” is the more frequent real finding** than “contradictory” — hence an outcome of its own.
 *
 * The identity travels along via the connector (`endUserHeaders`, ADR 0156): Core decides whether
 * this person may check (only the approval group) and which notes they see at all.
 */

/** At most this many pairs per run — a run is a morsel, not a big order. */
export const KNOWLEDGE_CHECK_MAX = 20;
/** Concurrent model calls: fast enough for a button press, gentle on the quota. */
const PARALLEL = 3;

const SYSTEM = `You check two sections from a business's knowledge base for a contradiction in content.

A contradiction exists only if both sections make statements about the SAME thing under the same conditions and for the same point in time that cannot both be true — for example two different prices, deadlines or limits for exactly the same thing.

Not a contradiction:
- different things (two products, roles, vehicles, contract types, phases, measurement runs),
- different points in time or versions, when that is recognizable (before/now, old/new price),
- values that fit together arithmetically (month and year, part and total),
- lists of options or examples.

If one of the two statements is recognizably an older version that the other replaces, the verdict is "veraltet" (outdated): then name the outdated side.

The "surroundings" of a section are the text before and after it in the same note. They only serve understanding — they often say why two values fit together.

When in doubt: no contradiction. A false alarm costs a human's time.

Answer only through the tool "urteil".`;

/**
 * The sentence on the language of the free-text fields (AP9): subject and reason are read by the
 * person who reviews the findings — in the instance's language unless the caller knows theirs.
 */
function systemPrompt(sprache: string): string {
  return `${SYSTEM}\nWrite "sache" and "begruendung" in ${sprachName(sprache)}.`;
}

const URTEIL: LlmToolDef = {
  name: 'urteil',
  description: 'Give the verdict on the pair of sections.',
  input_schema: {
    type: 'object',
    properties: {
      urteil: {
        type: 'string',
        enum: ['kein_widerspruch', 'widerspruch', 'veraltet'],
        description:
          'kein_widerspruch (no contradiction) · widerspruch (contradiction) · veraltet (outdated: one side is an older version)',
      },
      veraltet: {
        type: 'string',
        enum: ['A', 'B', ''],
        description: 'Only for "veraltet": which side is outdated.',
      },
      sicher: {
        type: 'string',
        enum: ['hoch', 'mittel', 'niedrig'],
        description: 'Confidence: hoch (high) · mittel (medium) · niedrig (low).',
      },
      sache: { type: 'string', description: 'What it is about, at most six words.' },
      begruendung: { type: 'string', description: 'The reason, one sentence.' },
    },
    required: ['urteil', 'sicher', 'sache', 'begruendung'],
    additionalProperties: false,
  },
};

interface Seite {
  note_id: string;
  title: string;
  heading: string;
  chunk_id: string;
  text: string;
  context: string;
}

interface Kandidat {
  pair_key: string;
  a: Seite;
  b: Seite;
}

interface Urteil {
  pair_key: string;
  chunk_a: string;
  chunk_b: string;
  verdict: 'none' | 'contradiction' | 'outdated';
  outdated?: 'a' | 'b';
  subject: string;
  reason: string;
  confidence: 'hoch' | 'mittel' | 'niedrig' | '';
  model: string;
}

export interface KnowledgeCheckResult {
  /** Pairs that were judged in this run. */
  checked: number;
  contradiction: number;
  outdated: number;
  none: number;
  /** Pairs without a usable verdict (no tool call, cut off) — they stay open. */
  failed: number;
  /** Verdicts that Core did not store because a text has changed in the meantime. */
  stale: number;
  /** Pairs that are still open afterwards. */
  open: number;
  /** Whether Core had more sections with values than a run compares. */
  truncated: boolean;
  model?: string;
}

function seite(label: 'A' | 'B', s: Seite): string {
  const kopf = `Section ${label} — note "${s.title}", heading: ${s.heading || '(none)'}`;
  const umgebung = s.context.trim()
    ? `\n\nSurroundings of ${label} in the same note (for understanding only):\n${s.context}`
    : '';
  return `${kopf}\n\n${s.text}${umgebung}`;
}

/** A tool call as a verdict — or `null` if it is none (pure, tested). */
export function readVerdict(kandidat: Kandidat, input: unknown, model: string): Urteil | null {
  if (!input || typeof input !== 'object') return null;
  const roh = input as Record<string, unknown>;
  const art = roh['urteil'];
  const verdict =
    art === 'widerspruch'
      ? 'contradiction'
      : art === 'veraltet'
        ? 'outdated'
        : art === 'kein_widerspruch'
          ? 'none'
          : null;
  if (!verdict) return null;
  const seiteRoh = String(roh['veraltet'] ?? '').toUpperCase();
  const sicher = String(roh['sicher'] ?? '');
  const urteil: Urteil = {
    pair_key: kandidat.pair_key,
    chunk_a: kandidat.a.chunk_id,
    chunk_b: kandidat.b.chunk_id,
    // Outdated without a page does not say where to change — then it is a contradiction.
    verdict:
      verdict === 'outdated' && seiteRoh !== 'A' && seiteRoh !== 'B' ? 'contradiction' : verdict,
    subject: String(roh['sache'] ?? '').slice(0, 400),
    reason: String(roh['begruendung'] ?? '').slice(0, 4000),
    confidence: sicher === 'hoch' || sicher === 'mittel' || sicher === 'niedrig' ? sicher : '',
    model: model.slice(0, 200),
  };
  if (urteil.verdict === 'outdated') urteil.outdated = seiteRoh === 'A' ? 'a' : 'b';
  return urteil;
}

function coreFehler(status: number, data: unknown, fallback: string): AppError {
  const body = (data ?? {}) as Record<string, unknown>;
  const message = typeof body['message'] === 'string' ? body['message'] : fallback;
  if (status === 403) return new AppError(403, 'FORBIDDEN', message);
  if (status === 404) return new AppError(404, 'NOT_FOUND', message);
  return new AppError(400, 'CONNECTOR_ERROR', `${message} (HTTP ${status})`);
}

async function urteilen(
  kandidat: Kandidat,
  appId: number,
  model: string | undefined,
  sprache: string
): Promise<Urteil | null> {
  const turn = await createMessage(
    {
      system: systemPrompt(sprache),
      tools: [URTEIL],
      messages: [
        { role: 'user', text: `${seite('A', kandidat.a)}\n\n---\n\n${seite('B', kandidat.b)}` },
      ],
      ...(model ? { model } : {}),
    },
    // Without a choice of its own the assistant's model: the general default model is often a
    // small one for bulk tasks, and the smaller model missed every fifth case in V2.
    'agent',
    { appId, kind: 'check' }
  );
  if (turn.truncated) return null;
  const aufruf = turn.toolCalls.find((c) => c.name === URTEIL.name);
  return aufruf ? readVerdict(kandidat, aufruf.input, turn.model ?? model ?? '') : null;
}

/**
 * Do a check run: fetch open pairs, have each pair judged, return the verdicts.
 * A failed verdict costs only its pair — it stays open and comes back on the next
 * run.
 */
export async function checkKnowledge(opts: {
  appId: number;
  connectorId: number;
  collection: string;
  limit: number;
  model?: string;
  /** The language of subject and reason — the person running the check, else the instance's. */
  sprache?: string;
}): Promise<KnowledgeCheckResult> {
  const sprache = opts.sprache ?? betriebsSprache();
  const limit = Math.min(Math.max(Math.trunc(opts.limit) || 1, 1), KNOWLEDGE_CHECK_MAX);
  const pfad =
    `/api/v1/notes/contradiction-candidates?collection=${encodeURIComponent(opts.collection)}` +
    `&limit=${limit}`;
  const holen = await requestHttpConnectorJson(opts.appId, opts.connectorId, {
    path: pfad,
    headers: endUserHeaders(),
  });
  if (holen.status !== 200) {
    throw coreFehler(holen.status, holen.data, 'Kandidaten konnten nicht geladen werden');
  }
  const daten = (holen.data ?? {}) as {
    open?: number;
    truncated?: boolean;
    candidates?: Kandidat[];
  };
  const kandidaten = Array.isArray(daten.candidates) ? daten.candidates : [];
  const offen = typeof daten.open === 'number' ? daten.open : kandidaten.length;

  const urteile: Urteil[] = [];
  let failed = 0;
  let model: string | undefined;
  for (let i = 0; i < kandidaten.length; i += PARALLEL) {
    const stapel = kandidaten.slice(i, i + PARALLEL);
    const ergebnisse = await Promise.all(
      stapel.map((k) => urteilen(k, opts.appId, opts.model, sprache))
    );
    for (const u of ergebnisse) {
      if (u) {
        urteile.push(u);
        model ??= u.model || undefined;
      } else {
        failed += 1;
      }
    }
  }

  let stored = 0;
  let stale = 0;
  if (urteile.length > 0) {
    const speichern = await requestHttpConnectorJson(opts.appId, opts.connectorId, {
      method: 'POST',
      path: '/api/v1/notes/contradiction-checks',
      body: { collection: opts.collection, results: urteile },
      headers: endUserHeaders(),
    });
    if (speichern.status !== 200) {
      throw coreFehler(
        speichern.status,
        speichern.data,
        'Urteile konnten nicht gespeichert werden'
      );
    }
    const antwort = (speichern.data ?? {}) as { stored?: number; stale?: number };
    stored = antwort.stored ?? 0;
    stale = antwort.stale ?? 0;
  }

  return {
    checked: urteile.length,
    contradiction: urteile.filter((u) => u.verdict === 'contradiction').length,
    outdated: urteile.filter((u) => u.verdict === 'outdated').length,
    none: urteile.filter((u) => u.verdict === 'none').length,
    failed,
    stale,
    open: Math.max(offen - stored, 0),
    truncated: daten.truncated === true,
    ...(model ? { model } : {}),
  };
}
