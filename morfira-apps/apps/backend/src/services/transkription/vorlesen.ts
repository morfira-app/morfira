import { config } from '../../config.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import type { ErrorCode } from '../../middleware/error-codes.js';
import { assertPluginUrl } from '../actions/url-guard.js';
import { assertFeatureEnabled } from '../feature-flags.js';
import { assertWithinAiBudget } from '../ai/ai-budget.js';
import { estimateTokens, recordAiUsage } from '../ai/ai-usage.js';
import { UNKNOWN_BEARER, currentCostBearer } from '../ai/cost-bearer.js';
import { guardedFetch, readBodyBytes, readBodyText } from '../http-fetch.js';
import { instanceDefaultLocale, normalizeLocale } from '../locale.js';
import { vorleseTeile, type VorleseSprache } from './vorlesen-text.js';

/**
 * Read aloud (ADR 0575): answers of the bar are turned
 * into audio in-house — in the **same** service as dictation (`speaches`, network without egress), with
 * one voice per language: German `Thorsten-Voice/Piper-Thorsten-CC0` (ONNX, CC0), English
 * `en_US-ljspeech-medium` from `rhasspy/piper-voices` (ONNX, LJSpeech, public domain, trained from
 * scratch) — neither has lessac in its provenance (`docs/LICENSES.md`).
 *
 * Which voice: the person's language (the language the interface shows, `resolveLocale` in the route),
 * otherwise the instance language, otherwise English. The text is prepared in the same language.
 *
 * As with dictation: the text goes only to the bundle's service, nothing is stored, every part is
 * a model call with quota and usage record (`persoenlich`, without wording). The service is
 * optional — if the voice is missing, `vorlesenStatus` says so, and the bar shows no speaker.
 */

/**
 * The voices per language: the local repo that `scripts/lib/vorlesen_stimme.py` creates in the volume,
 * and the voice in it. The name follows the scheme by which `speaches` recognizes Piper voices
 * (`<owner>/piper-<language>-<voice>-<quality>`); the voice is the third part. Guard:
 * `scripts/__tests__/diktat-overlay.test.sh` compares both sides.
 */
export const VORLESEN_STIMMEN: Record<VorleseSprache, { modell: string; stimme: string }> = {
  de: { modell: 'morfira/piper-de_DE-thorstencc0-medium', stimme: 'thorstencc0' },
  en: { modell: 'morfira/piper-en_US-ljspeech-medium', stimme: 'ljspeech' },
};

function hatStimme(sprache: string | null): sprache is VorleseSprache {
  return sprache !== null && Object.hasOwn(VORLESEN_STIMMEN, sprache);
}

/**
 * The language read aloud in (pure apart from the instance default): the person's language if a voice
 * exists for it, otherwise the instance language, otherwise English.
 */
export function vorleseSprache(sprache: string | null | undefined): VorleseSprache {
  const eigene = normalizeLocale(sprache);
  if (hatStimme(eigene)) return eigene;
  const instanz = normalizeLocale(instanceDefaultLocale());
  return hatStimme(instanz) ? instanz : 'en';
}

/** Longest answer that is read aloud — an answer of the bar practically never gets that long. */
export const VORLESEN_MAX_ZEICHEN = 12_000;
/** A part is one sentence or up to 400 characters; as MP3 that is well under 1 MB. */
const MAX_TON_BYTES = 4 * 1024 * 1024;
/** Measured: 13 s of speech in 0.9 s, cold with loading 1.6 s — the limit only catches hangs. */
const ZEITLIMIT_MS = 30_000;
const STATUS_ZEITLIMIT_MS = 4_000;
const STATUS_GILT_MS = 30_000;

const basisUrl = () => (config.transkriptionUrl ?? '').replace(/\/+$/, '');

async function abruf(
  pfad: string,
  init: { method?: string; body?: string; headers?: Record<string, string> },
  zeitlimit: number
): Promise<Response & { zielUrl: string }> {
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
    return Object.assign(response, { zielUrl: url });
  } finally {
    clearTimeout(zeit);
  }
}

export interface VorlesenStatus {
  available: boolean;
  reason?: 'not-installed' | 'unreachable' | 'voice-missing';
}

/** The models the service lists, remembered for thirty seconds — the status asks per language. */
let gemerkt: { bis: number; modelle: string[] | null } | null = null;

/** For tests only: forget the remembered state. */
export function resetVorlesenStatus(): void {
  gemerkt = null;
}

async function installierteModelle(now: number): Promise<string[] | null> {
  if (gemerkt && gemerkt.bis > now) return gemerkt.modelle;
  let modelle: string[] | null;
  try {
    const r = await abruf('/v1/models', {}, STATUS_ZEITLIMIT_MS);
    const text = await readBodyText(r, r.zielUrl, 256 * 1024);
    const liste = r.status === 200 ? (JSON.parse(text) as { data?: { id?: unknown }[] }) : null;
    modelle = liste
      ? (liste.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string')
      : null;
  } catch (err) {
    logger.warn({ err }, 'vorlesen: Dienst nicht erreichbar');
    modelle = null;
  }
  gemerkt = { bis: now + STATUS_GILT_MS, modelle };
  return modelle;
}

/**
 * Whether reading aloud is possible **in this language**: service there, reachable, the voice of the
 * language installed. An instance that enabled dictation before the English voice existed has only the
 * German one — then an English-speaking person gets no speaker until `scripts/enable-diktat.sh` runs
 * again, instead of hearing English text in a German voice.
 */
export async function vorlesenStatus(
  sprache: string | null = null,
  now: number = Date.now()
): Promise<VorlesenStatus> {
  if (!config.transkriptionUrl) return { available: false, reason: 'not-installed' };
  const modelle = await installierteModelle(now);
  if (!modelle) return { available: false, reason: 'unreachable' };
  return modelle.includes(VORLESEN_STIMMEN[vorleseSprache(sprache)].modell)
    ? { available: true }
    : { available: false, reason: 'voice-missing' };
}

async function buche(
  username: string,
  modell: string,
  text: string,
  dauerMs: number,
  fehler: string | null
) {
  const traeger = currentCostBearer();
  await recordAiUsage({
    bearer: traeger?.bearer && traeger.bearer !== UNKNOWN_BEARER ? traeger.bearer : username,
    appId: null,
    kind: 'persoenlich',
    runId: traeger?.runId ?? null,
    actionId: null,
    workflowId: null,
    model: modell,
    connectionSlug: null,
    // The service does not count tokens; the spoken text is booked as an estimate.
    inputTokens: estimateTokens(text.length),
    outputTokens: 0,
    estimated: true,
    cost: null,
    currency: null,
    costSource: 'none',
    durationMs: dauerMs,
    ok: fehler === null,
    errorCode: fehler,
    dataLocation: 'local',
    pii: null,
  });
}

/**
 * Speak one part of an answer. The text is prepared and split anew on **every** call —
 * that way the route stays stateless, and what is spoken is determined by the server, not the browser.
 * Returns MP3 and the number of parts.
 */
export async function sprich(input: {
  username: string;
  text: string;
  teil: number;
  /** The person's language — picks voice and text preparation (`vorleseSprache`). */
  sprache?: string | null;
}): Promise<{ audio: Buffer; teile: number }> {
  if (!config.transkriptionUrl) {
    throw new AppError(503, 'AI_NOT_CONFIGURED', 'Read-aloud is not enabled on this instance');
  }
  if (input.text.length > VORLESEN_MAX_ZEICHEN) {
    throw new AppError(400, 'BAD_REQUEST', `Text longer than ${VORLESEN_MAX_ZEICHEN} characters`);
  }
  const sprache = vorleseSprache(input.sprache);
  const { modell, stimme } = VORLESEN_STIMMEN[sprache];
  const teile = vorleseTeile(input.text, sprache);
  if (teile.length === 0) throw new AppError(400, 'BAD_REQUEST', 'Nothing to read aloud');
  const satz = teile[input.teil];
  if (satz === undefined) throw new AppError(400, 'BAD_REQUEST', 'No such part');
  await assertFeatureEnabled('ai');
  await assertWithinAiBudget({ kind: 'persoenlich', appId: null });

  const begonnen = Date.now();
  let fehler: ErrorCode | null = null;
  try {
    let r: Response & { zielUrl: string };
    try {
      r = await abruf(
        '/v1/audio/speech',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            model: modell,
            voice: stimme,
            input: satz,
            response_format: 'mp3',
          }),
        },
        ZEITLIMIT_MS
      );
    } catch (err) {
      const abgelaufen =
        err instanceof Error && /abort|timeout/i.test(`${err.name} ${err.message}`);
      fehler = abgelaufen ? 'AI_TIMEOUT' : 'AI_PROVIDER_ERROR';
      logger.warn({ err }, 'vorlesen: Aufruf des Dienstes gescheitert');
      throw new AppError(
        abgelaufen ? 504 : 502,
        fehler,
        abgelaufen ? 'Reading aloud took too long' : 'The speech service is not reachable'
      );
    }
    if (r.status === 404) {
      await r.body?.cancel();
      gemerkt = null;
      fehler = 'AI_NOT_CONFIGURED';
      throw new AppError(503, fehler, 'The voice is not installed');
    }
    if (r.status !== 200) {
      await r.body?.cancel();
      fehler = 'AI_PROVIDER_ERROR';
      // Never the service's answer: it could quote the text.
      logger.warn({ status: r.status }, 'vorlesen: Dienst antwortet mit Fehler');
      throw new AppError(502, fehler, `The speech service answered with HTTP ${r.status}`);
    }
    const audio = await readBodyBytes(r, r.zielUrl, MAX_TON_BYTES);
    return { audio, teile: teile.length };
  } finally {
    await buche(input.username, modell, satz, Date.now() - begonnen, fehler);
  }
}
