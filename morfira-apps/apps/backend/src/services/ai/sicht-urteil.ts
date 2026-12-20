import type { SichtUrteilAnfrage } from '@morfira/zod-schemas';
import { AppError } from '../../middleware/error-handler.js';
import { kostenErmitteln, type AiCallCost } from './ai-cost.js';
import { bildFreigabe } from './bild-an-modell.js';
import { createChatMessage, effectiveModelRef } from './llm-client.js';
import { resolveLlmTarget, type LlmConnection } from './llm-connections.js';
import { assertLlmUsable } from './llm-grants.js';
import type { LlmContentBlock, LlmUsage } from './providers/types.js';

/**
 * The test bench's image verdict (ADR 0481).
 *
 * The test bench photographs the pages of an app and has each image assessed against a checklist.
 * The verdict runs **here**, not in the script: via the LLM facade, so with quota, approval,
 * usage line (`ai_usage`, kind `sicht`) and without the test bench ever holding an AI key — the same
 * way as every other model call of the platform.
 *
 * **No image goes out when PII protection is on** (decision E4): a screenshot shows records, and no
 * text filter reads an image. The rule lives in `bild-regel.ts` (since ADR 0490 the same for
 * `look_at_page`; for the connection to Morfira Core additionally the model behind it,
 * `bild-an-modell.ts`). If it forbids it, the service aborts with `422 AI_FILES_BLOCKED` before the
 * facade is called — there is then no model call, only the answer why.
 *
 * The model is that of the build assistant (function `agent`) if the call names none: the stability
 * of the verdict was measured against that model (spike V3, Sonnet 5.5).
 */

/** The function whose default model judges when the call names none. */
export const SICHT_FUNKTION = 'agent' as const;

const SYSTEM =
  'Du bist Gutachter für das Aussehen von Geschäftsanwendungen. Du bekommst Bildschirmfotos und eine ' +
  'Prüfliste. Du beurteilst nur, was zu sehen ist, und antwortest ausschließlich mit dem JSON-Objekt, ' +
  'das die Prüfliste verlangt.';

/**
 * The system text of a verdict: role and checklist (ADR 0496). Byte for byte the same per checklist
 * and kind (single/pair) — the prefix the prompt cache finds again. Pure.
 */
export function sichtSystem(anweisung: string): string {
  return `${SYSTEM}\n\n${anweisung}`;
}

/** What stands behind the images — short, because the instruction is in the system text. */
export const BILD_HINWEIS = 'Das Bildschirmfoto. Antworte nach der Prüfliste im Systemtext.';
export const PAAR_HINWEIS =
  'Zuerst Bild A, dann Bild B. Antworte nach der Anweisung im Systemtext.';

/**
 * Output limits (ADR 0492). Until then 3000 / 1200: Sonnet 5.5 writes the single verdict with evidence
 * in about 2,900 tokens and additionally thought (adaptive without a setting) — 25 of 27 single
 * verdicts and 7 of 84 pair verdicts ended at the limit, truncated JSON is "nicht bewertet" (not
 * rated). Now the model does not think (`denken: 'aus'`), and the limit has room above the measured
 * length. Only what is written is paid for — a higher limit costs nothing as long as the model does
 * not ramble.
 */
export const AUSGABE_EINZEL = 8000;
export const AUSGABE_PAAR = 4000;

export interface SichtStatus {
  /** May an image go to this connection — and may the verdict run at all? */
  bilderErlaubt: boolean;
  /** What blocks: the approval of the AI connection (403) or the image rule (422). */
  sperre?: 'freigabe' | 'bild';
  /** Why not — one sentence for the report. */
  grund?: string;
  verbindung: string | null;
  /** The model that would judge (without a setting the connection's default model). */
  modell: string | null;
  datenort: string | null;
  piiAktion: string | null;
  dateiAktion: string | null;
}

function modellDerVerbindung(connection: LlmConnection, model: string | undefined): string | null {
  if (model) return model;
  const standard = connection.config['defaultModel'];
  return typeof standard === 'string' && standard ? standard : null;
}

/**
 * The connection a verdict would go to, and whether it may run. Calls no model.
 *
 * **Status and verdict decide here, in one place** (ADR 0492): the approval of the AI connection
 * with the same check as the facade (`assertLlmUsable`, kind `sicht`) and the image rule. Until then
 * the status checked only the image rule, reported "Bilder erlaubt" (images allowed), and every
 * verdict failed with 403.
 */
async function ziel(model: string | undefined, appId: number | null) {
  const ref = await effectiveModelRef(model ? { model } : {}, SICHT_FUNKTION, appId);
  const { connection, model: modell } = await resolveLlmTarget(ref, appId);
  let gesperrt: string | null = null;
  try {
    await assertLlmUsable({ appId, kind: 'sicht' }, connection, modell);
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== 'LLM_NOT_GRANTED') throw err;
    gesperrt = err.message;
  }
  // The rule is the same as for `look_at_page` (ADR 0490, `bild-regel.ts`) — one place decides.
  const entscheid = await bildFreigabe(connection, modellDerVerbindung(connection, modell));
  const status: SichtStatus = {
    bilderErlaubt: gesperrt === null && entscheid.erlaubt,
    ...(gesperrt !== null
      ? { sperre: 'freigabe' as const }
      : entscheid.erlaubt
        ? {}
        : { sperre: 'bild' as const }),
    verbindung: connection.slug,
    modell: modellDerVerbindung(connection, modell),
    datenort: entscheid.datenort,
    piiAktion: entscheid.piiAktion,
    dateiAktion: entscheid.dateiAktion,
    ...(gesperrt !== null
      ? { grund: gesperrt }
      : entscheid.grund
        ? { grund: entscheid.grund }
        : {}),
  };
  return { ref, connection, modell, status };
}

/** Asks whether and where an image verdict would go — for the test bench before the first photo. */
export async function sichtStatus(
  model?: string,
  appId: number | null = null
): Promise<SichtStatus> {
  try {
    return (await ziel(model, appId)).status;
  } catch (err) {
    if (err instanceof AppError && err.code === 'AI_NOT_CONFIGURED') {
      return {
        bilderErlaubt: false,
        grund: 'Keine KI-Verbindung eingerichtet.',
        verbindung: null,
        modell: null,
        datenort: null,
        piiAktion: null,
        dateiAktion: null,
      };
    }
    throw err;
  }
}

export interface SichtUrteilErgebnis {
  text: string;
  modell: string | null;
  verbindung: string;
  usage: LlmUsage | null;
  kosten: AiCallCost;
  dauerMs: number;
  /**
   * The response ended at the output limit — its JSON is incomplete (ADR 0492). Until ADR 0496 the
   * field was called `abgeschnitten`, like the checklist's finding code for content cut off in the image.
   */
  ausgabegrenze: boolean;
}

/**
 * An image verdict: one image (checklist) or two (pair comparison), plus the test bench's instruction.
 * Writes nothing except the usage line that the facade writes for every call.
 */
export async function sichtUrteil(anfrage: SichtUrteilAnfrage): Promise<SichtUrteilErgebnis> {
  const appId = anfrage.appId ?? null;
  const { ref, connection, modell, status } = await ziel(anfrage.model, appId);
  if (status.sperre === 'freigabe') {
    // The same error as at the facade — the status has already named it.
    // The key only on the fallback: `status.grund` is a reason from elsewhere that the UI must show as is.
    const fehler = new AppError(403, 'LLM_NOT_GRANTED', status.grund ?? 'Not granted.');
    throw status.grund ? fehler : fehler.withMessageKey('serverErrors.sichtUrteil.notGranted');
  }
  if (!status.bilderErlaubt) {
    // The same code as the facade's file block (ADR 0256): the image must not go to this connection.
    // Stricter here — even a connection that accepts files gets none as long as its PII
    // protection is on (E4).
    const fehler = new AppError(
      422,
      'AI_FILES_BLOCKED',
      status.grund ?? 'No image to this connection.'
    );
    throw status.grund ? fehler : fehler.withMessageKey('serverErrors.sichtUrteil.noImage');
  }
  const bilder: LlmContentBlock[] = anfrage.bilder.map((b) => ({
    type: 'image',
    mediaType: b.mediaType,
    base64: b.base64,
  }));
  const begonnen = Date.now();
  const r = await createChatMessage(
    {
      // The checklist is in the system text (ADR 0496, C8): it carries the cache mark, and only there
      // is it the same on every call. Before, the system held a sentence of about 60 tokens — below the
      // minimum length of a cache entry (512 tokens for Sonnet 5.5), nothing was ever written —, and
      // the checklist (≈ 2,400 tokens) lay **behind** the image, which changes with every call: a
      // prefix that contains an image never hits. `cacheGelesen` stayed 0 in all single verdicts.
      system: sichtSystem(anfrage.anweisung),
      messages: [
        {
          role: 'user',
          content: [
            ...bilder,
            { type: 'text', text: bilder.length > 1 ? PAAR_HINWEIS : BILD_HINWEIS },
          ],
        },
      ],
      maxTokens: bilder.length > 1 ? AUSGABE_PAAR : AUSGABE_EINZEL,
      // No thinking of its own: the response is a fixed JSON with evidence per item (ADR 0492).
      denken: 'aus',
      // The same reference as above — so exactly the connection whose protection was checked judges.
      ...(ref ? { model: ref } : {}),
    },
    SICHT_FUNKTION,
    { kind: 'sicht', ...(appId !== null ? { appId } : {}) }
  );
  const modellName = modellDerVerbindung(connection, modell);
  return {
    text: r.text,
    modell: modellName,
    verbindung: connection.slug,
    usage: r.usage ?? null,
    // The same calculation as in the usage line (ADR 0182) — the report names the cost per run.
    kosten: await kostenErmitteln(r.usage, connection.slug, modellName, connection.provider),
    dauerMs: Date.now() - begonnen,
    ausgabegrenze: r.truncated === true,
  };
}
