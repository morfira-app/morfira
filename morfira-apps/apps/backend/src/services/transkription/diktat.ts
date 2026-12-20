import { config } from '../../config.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import type { ErrorCode } from '../../middleware/error-codes.js';
import { assertPluginUrl } from '../actions/url-guard.js';
import { assertFeatureEnabled } from '../feature-flags.js';
import { assertWithinAiBudget } from '../ai/ai-budget.js';
import { estimateTokens, recordAiUsage } from '../ai/ai-usage.js';
import { UNKNOWN_BEARER, currentCostBearer } from '../ai/cost-bearer.js';
import { guardedFetch, readBodyText } from '../http-fetch.js';

/**
 * Dictation (ADR 0522): audio from the browser becomes text via the local transcription service.
 *
 * This module carries four guarantees:
 *
 * 1. **The audio does not leave the house and is stored nowhere.** It goes to the service of the
 *    bundle (`TRANSKRIPTION_URL`, a network without egress) and nowhere else; neither the audio nor the text
 *    is stored — the text goes back to the person, who puts it into their note.
 * 2. **A dictation is a model call like any other:** before the call the AI quota checks
 *    (ADR 0181), afterwards it appears in the usage record (ADR 0180) — as a writing aid (`write`), with
 *    the service's model, without wording. The service does not count tokens; the length
 *    of the result is booked as an estimate.
 * 3. **The service is optional.** If it is missing, `diktatStatus` says so, and the UI does not show
 *    the button — no error message for something that was never switched on.
 * 4. **Limits live here, not with the caller:** size of the audio, time per call, length of the answer.
 */

/** Longest audio per dictation. The UI stops the recording by itself in good time. */
export const DIKTAT_MAX_SEKUNDEN = 300;
/** Five minutes of Opus are far below that; the limit catches everything that is not a dictation. */
export const DIKTAT_MAX_BYTES = 12 * 1024 * 1024;
/** A dictation takes about half as long to compute on a machine without a graphics card as it lasts. */
const ZEITLIMIT_MS = 240_000;
const STATUS_ZEITLIMIT_MS = 4_000;
const STATUS_GILT_MS = 30_000;
const MAX_ANTWORT_BYTES = 256 * 1024;

/** What the recording in the browser delivers — nothing else does the route accept. */
const TON_FORMATE: Record<string, string> = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

/** The file extension for an audio format — `null` if the route does not accept it (pure). */
export function tonEndung(mime: string): string | null {
  return TON_FORMATE[mime.split(';')[0]?.trim().toLowerCase() ?? ''] ?? null;
}

export type DiktatGrund = 'not-installed' | 'unreachable' | 'model-missing';

export interface DiktatStatus {
  available: boolean;
  /** Why not — for the Administration; the UI simply leaves the button out. */
  reason?: DiktatGrund;
  model?: string;
  maxSeconds: number;
}

const basisUrl = () => (config.transkriptionUrl ?? '').replace(/\/+$/, '');

async function abruf(
  pfad: string,
  init: { method?: string; body?: FormData },
  zeitlimit: number
): Promise<{ status: number; text: string }> {
  const basis = basisUrl();
  await assertPluginUrl(basis, { resolveDns: true });
  const abbruch = new AbortController();
  const zeit = setTimeout(() => abbruch.abort(), zeitlimit);
  try {
    const { response, url } = await guardedFetch(
      `${basis}${pfad}`,
      { ...init, signal: abbruch.signal },
      { kind: 'internal', label: 'transkription' }
    );
    return { status: response.status, text: await readBodyText(response, url, MAX_ANTWORT_BYTES) };
  } finally {
    clearTimeout(zeit);
  }
}

let gemerkt: { bis: number; status: DiktatStatus } | null = null;

/** For tests only: forget the remembered state. */
export function resetDiktatStatus(): void {
  gemerkt = null;
}

/**
 * Whether dictation is possible: service switched on, reachable, model loaded. Remembered for thirty
 * seconds — the UI asks every time a page is opened.
 */
export async function diktatStatus(now: number = Date.now()): Promise<DiktatStatus> {
  if (gemerkt && gemerkt.bis > now) return gemerkt.status;
  const model = config.transkriptionModel;
  let status: DiktatStatus;
  if (!config.transkriptionUrl) {
    status = { available: false, reason: 'not-installed', maxSeconds: DIKTAT_MAX_SEKUNDEN };
  } else {
    try {
      const r = await abruf('/v1/models', {}, STATUS_ZEITLIMIT_MS);
      const liste = r.status === 200 ? (JSON.parse(r.text) as { data?: { id?: unknown }[] }) : null;
      const da = (liste?.data ?? []).some((m) => m.id === model);
      status = !liste
        ? { available: false, reason: 'unreachable', model, maxSeconds: DIKTAT_MAX_SEKUNDEN }
        : da
          ? { available: true, model, maxSeconds: DIKTAT_MAX_SEKUNDEN }
          : { available: false, reason: 'model-missing', model, maxSeconds: DIKTAT_MAX_SEKUNDEN };
    } catch (err) {
      logger.warn({ err }, 'diktat: Transkriptions-Dienst nicht erreichbar');
      status = { available: false, reason: 'unreachable', model, maxSeconds: DIKTAT_MAX_SEKUNDEN };
    }
  }
  gemerkt = { bis: now + STATUS_GILT_MS, status };
  return status;
}

/**
 * The language of a dictation (pure): the `language` the browser sends (the language its interface
 * shows), otherwise `ersatz` — the route passes `resolveLocale(req)`, i.e. the person's language from
 * `Accept-Language` or the instance language. Only a two-letter code reaches the service; so Whisper
 * never has to guess the language, and nothing else travels in the form.
 */
export function diktatSprache(angabe: unknown, ersatz: string): string | undefined {
  const roh = String(Array.isArray(angabe) ? angabe[0] : (angabe ?? ''));
  if (/^[a-z]{2}$/.test(roh)) return roh;
  return /^[a-z]{2}$/.test(ersatz) ? ersatz : undefined;
}

/** Tidy up the text of a dictation: one paragraph, no margins, no double spaces (pure). */
export function diktatText(roh: unknown): string {
  return typeof roh === 'string' ? roh.replace(/\s+/g, ' ').trim() : '';
}

async function buche(
  o: { appId: number | null; username: string; kind: 'write' | 'persoenlich' },
  text: string,
  dauerMs: number,
  fehler: string | null
): Promise<void> {
  const traeger = currentCostBearer();
  await recordAiUsage({
    bearer: traeger?.bearer && traeger.bearer !== UNKNOWN_BEARER ? traeger.bearer : o.username,
    appId: o.appId,
    kind: o.kind,
    runId: traeger?.runId ?? null,
    actionId: null,
    workflowId: null,
    model: config.transkriptionModel,
    connectionSlug: null,
    // The service does not count tokens. What came out is booked, as an estimate — so that a dictation weighs
    // something in the quota, without claiming an accuracy that does not exist.
    inputTokens: 0,
    outputTokens: estimateTokens(text.length),
    estimated: true,
    cost: null,
    currency: null,
    costSource: 'none',
    durationMs: dauerMs,
    ok: fehler === null,
    errorCode: fehler,
    // The service belongs to the bundle and has no network egress.
    dataLocation: 'local',
    pii: null,
  });
}

/**
 * Audio to text. `language` is a language code (`de`) — with it the model does not guess the language.
 * Throws `AI_NOT_CONFIGURED` if the service does not exist, and `AI_BUDGET_EXHAUSTED` if the
 * quota is exhausted — both before audio goes anywhere.
 */
export async function transkribiere(input: {
  /** `null`: the dictation of the "My assistant" bar (ADR 0574) — it belongs to no app. */
  appId: number | null;
  /** Under which kind it is booked: in the notebook `write`, in the bar like the conversation. */
  kind?: 'write' | 'persoenlich';
  username: string;
  audio: Buffer;
  mime: string;
  language?: string | undefined;
}): Promise<{ text: string }> {
  if (!config.transkriptionUrl) {
    throw new AppError(503, 'AI_NOT_CONFIGURED', 'Dictation is not enabled on this instance');
  }
  const endung = tonEndung(input.mime);
  if (!endung) throw new AppError(400, 'BAD_REQUEST', 'Unsupported audio format');
  if (input.audio.byteLength === 0)
    throw new AppError(400, 'BAD_REQUEST', 'The recording is empty');
  if (input.audio.byteLength > DIKTAT_MAX_BYTES) {
    throw new AppError(400, 'BAD_REQUEST', 'The recording is too large');
  }
  // The same module switch as every model call (ADR 0034) — otherwise dictation would remain the only
  // AI path open when an operator switches AI off.
  await assertFeatureEnabled('ai');
  await assertWithinAiBudget({ kind: input.kind ?? 'write', appId: input.appId });

  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(input.audio)], { type: input.mime.split(';')[0] ?? input.mime }),
    `diktat.${endung}`
  );
  form.append('model', config.transkriptionModel);
  form.append('response_format', 'json');
  if (input.language) form.append('language', input.language);

  const begonnen = Date.now();
  let fehler: ErrorCode | null = null;
  let text = '';
  try {
    let r: { status: number; text: string };
    try {
      r = await abruf('/v1/audio/transcriptions', { method: 'POST', body: form }, ZEITLIMIT_MS);
    } catch (err) {
      const abgelaufen =
        err instanceof Error && /abort|timeout/i.test(`${err.name} ${err.message}`);
      fehler = abgelaufen ? 'AI_TIMEOUT' : 'AI_PROVIDER_ERROR';
      logger.warn(
        { err, appId: input.appId },
        'diktat: Aufruf des Transkriptions-Dienstes gescheitert'
      );
      throw new AppError(
        abgelaufen ? 504 : 502,
        fehler,
        abgelaufen
          ? 'The transcription took too long'
          : 'The transcription service is not reachable'
      );
    }
    if (r.status === 404) {
      // The service runs, the model is not loaded — the Administration sees it in the status.
      gemerkt = null;
      fehler = 'AI_NOT_CONFIGURED';
      throw new AppError(503, fehler, 'The dictation model is not installed');
    }
    if (r.status !== 200) {
      fehler = 'AI_PROVIDER_ERROR';
      // Never the service's answer: it could quote the audio or parts of the text.
      logger.warn({ status: r.status, appId: input.appId }, 'diktat: Dienst antwortet mit Fehler');
      throw new AppError(502, fehler, `The transcription service answered with HTTP ${r.status}`);
    }
    try {
      text = diktatText((JSON.parse(r.text) as { text?: unknown }).text);
    } catch {
      fehler = 'AI_REPLY_UNREADABLE';
      throw new AppError(502, fehler, 'The transcription service sent an unreadable answer');
    }
    return { text };
  } finally {
    await buche(
      { appId: input.appId, username: input.username, kind: input.kind ?? 'write' },
      text,
      Date.now() - begonnen,
      fehler
    );
  }
}
