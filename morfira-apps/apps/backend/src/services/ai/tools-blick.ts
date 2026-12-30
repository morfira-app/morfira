/**
 * `look_at_page` — the build assistant sees its page (demo findings L6–L8, A5; ADR 0396).
 *
 * In every answer of the demo runs it said "im Browser nicht geprüft" (not checked in the browser),
 * and about every third finding would have been found with one look: empty areas, lists that scroll
 * inside while the page scrolls, buttons under 44 px on the tablet. This tool sends the page to the
 * "Blick" (look) service — as the person who started the run, with a token of two minutes — and
 * returns the findings as text.
 *
 * Without the service (overlay not enabled) or without a session (test bench) it says so instead of
 * guessing. The result carries page content (labels, console messages) — hence `untrustedOutput`.
 *
 * **With image** (ADR 0490): if the protection of the run's connection allows it (`bild-regel.ts`),
 * the tool has a reduced photo taken per view and puts it in the run's image channel; the
 * agent loop attaches it to this result. Otherwise it stays with the text, and the answer says why.
 */
import { pool } from '../../db/pool.js';
import { config } from '../../config.js';
import { signToken } from '../../middleware/auth.js';
import { AppError } from '../../middleware/error-handler.js';
import { assertPluginUrl } from '../actions/url-guard.js';
import { guardedFetch, readBodyText } from '../http-fetch.js';
import {
  nurHinweis,
  blickText,
  bewerteBlick,
  type Ansicht,
  type BlickBefund,
  type BlickErgebnis,
} from './blick-befunde.js';
import type { WerkzeugBild } from './bild-an-modell.js';
import { reqAppId } from './tools-helfer.js';
import type { AgentTool, Sitzung } from './tools.js';

/** How long the look's token carries — a look takes 1–2 s (spike V1). */
const TOKEN_SEKUNDEN = 120;
const ZEITLIMIT_MS = 25_000;
/** A response carries raw values, not a page — more is an error, not a finding. The photo does not count. */
const MAX_ANTWORT_BYTES = 256 * 1024;
/**
 * Largest photo in base64 characters (ADR 0490): 330,000 bytes at the service (`FOTO_MAX_BYTES`)
 * give at most 440,000 characters. A larger one is an error of the service and does not go to the model.
 */
export const MAX_FOTO_ZEICHEN = 440_000;
const FOTO_TYPEN = new Set(['image/jpeg', 'image/png', 'image/webp']);

type BlickFoto = NonNullable<BlickErgebnis['foto']>;

/** Checks the photo of a response — kind, size, base64. An invalid one is discarded, never sent. */
function pruefeFoto(f: unknown): BlickFoto | string {
  const o = (f ?? {}) as Record<string, unknown>;
  const { mediaType, base64, breite, hoehe, bytes } = o;
  if (typeof mediaType !== 'string' || !FOTO_TYPEN.has(mediaType)) return 'photo: unknown type';
  if (typeof base64 !== 'string' || base64.length === 0 || base64.length > MAX_FOTO_ZEICHEN) {
    return 'photo: missing or too large';
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return 'photo: not base64';
  if (typeof breite !== 'number' || typeof hoehe !== 'number' || typeof bytes !== 'number') {
    return 'photo: no dimensions';
  }
  return { mediaType, base64, breite, hoehe, bytes };
}

/** Via the one retrieval path (ADR 0170), like the check service for e-invoices: an internal service. */
async function einBlick(
  basis: string,
  pfad: string,
  token: string,
  ansicht: Ansicht,
  foto: boolean
): Promise<BlickErgebnis> {
  await assertPluginUrl(basis, { resolveDns: true });
  const abbruch = new AbortController();
  const zeit = setTimeout(() => abbruch.abort(), ZEITLIMIT_MS);
  try {
    let abruf: Awaited<ReturnType<typeof guardedFetch>>;
    try {
      abruf = await guardedFetch(
        `${basis.replace(/\/+$/, '')}/blick`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pfad, token, ansicht, ...(foto ? { foto: true } : {}) }),
          signal: abbruch.signal,
        },
        { kind: 'internal', label: 'blick' }
      );
    } catch (err) {
      // Unreachable or too slow (first look after a cold start, ADR 0500 G4c): a state of the
      // service, not an error of the caller — named as such.
      if (err instanceof AppError) throw err;
      throw new AppError(
        503,
        'BLICK_UNAVAILABLE',
        `blick service unreachable: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    const { response, url } = abruf;
    // With a photo the response may be larger by the photo — the 256 KB still apply to the rest.
    const grenze = MAX_ANTWORT_BYTES + (foto ? MAX_FOTO_ZEICHEN + 1024 : 0);
    const text = await readBodyText(response, url, grenze);
    if (response.status === 429) {
      throw new AppError(503, 'BLICK_UNAVAILABLE', 'blick service busy (HTTP 429)');
    }
    if (!response.ok) {
      throw new AppError(
        502,
        'BLICK_SERVICE_ERROR',
        `blick service: HTTP ${response.status} ${text.slice(0, 200)}`
      );
    }
    const ergebnis = JSON.parse(text) as BlickErgebnis;
    const { foto: rohFoto, ...rest } = ergebnis;
    if (Buffer.byteLength(JSON.stringify(rest)) > MAX_ANTWORT_BYTES) {
      throw new AppError(502, 'BLICK_SERVICE_ERROR', 'blick service: answer too large');
    }
    if (rohFoto === undefined || !foto) return rest;
    const geprueft = pruefeFoto(rohFoto);
    return typeof geprueft === 'string'
      ? { ...rest, fotoFehler: geprueft }
      : { ...rest, foto: geprueft };
  } finally {
    clearTimeout(zeit);
  }
}

/** A look at one width: raw values and which of them is a finding. */
export interface BlickTeil {
  ansicht: Ansicht;
  ergebnis: BlickErgebnis;
  befunde: BlickBefund[];
}

/**
 * View a page as the run's person — the tool and the platform's acceptance check (U18,
 * ADR 0398) take the same path. `null` if the service does not exist; without a session it does not
 * throw but likewise reports `null` to the caller (the test bench has none).
 */
export async function blickAufSeite(
  appId: number,
  slug: string,
  sitzung: Sitzung | undefined,
  ansichten: readonly Ansicht[],
  /** Which views are additionally photographed (ADR 0490) — empty: none. */
  fotos: readonly Ansicht[] = []
): Promise<{ pfad: string; teile: BlickTeil[] } | null> {
  if (!config.blickUrl || !sitzung) return null;
  const res = await pool.query<{ app_slug: string; page_slug: string }>(
    `SELECT a.slug AS app_slug, p.slug AS page_slug
       FROM app.application_page p JOIN app.application a ON a.id = p.app_id
      WHERE p.app_id = $1 AND p.slug = $2 AND p.is_active`,
    [appId, slug]
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', `no active page "${slug}" in app ${appId}`);
  const pfad = `/${row.app_slug}/${row.page_slug}`;
  // `blick` opens nothing — it only lets the rate limiter count the look's page loads per person
  // instead of against the service's one address (BA20, `middleware/rate-limit.ts`).
  const token = signToken({ ...sitzung, blick: true }, TOKEN_SEKUNDEN);
  const teile: BlickTeil[] = [];
  for (const ansicht of ansichten) {
    const ergebnis = await einBlick(config.blickUrl, pfad, token, ansicht, fotos.includes(ansicht));
    teile.push({ ansicht, ergebnis, befunde: bewerteBlick(ergebnis, ansicht) });
  }
  return { pfad, teile };
}

/** The person's session — only the fields from which a token is made (ADR 0396). */
export function sitzungAus(auth: Sitzung): Sitzung {
  const { userId, username, displayName, domain, roles, isAdmin, isSuperAdmin } = auth;
  return { userId, username, displayName, domain, roles, isAdmin, isSuperAdmin };
}

const lookAtPage: AgentTool = {
  definition: {
    name: 'look_at_page',
    description:
      'LOOK at a page as it renders in a browser, as the user who started this run, and get what is visibly wrong: empty space below elements, lists that scroll inside while the page scrolls too (double scrolling), content cut off behind an inner scroll edge, words broken mid-word, failed data sources, browser console and API errors — and on tablet touch targets under 44px. ' +
      'Call it ONCE after you built or re-laid out a page (after layout_page), fix what it reports, and call it once more to confirm. "nothing found" or only lines under "Notes" mean the page renders clean — do not call it again "to be sure". ' +
      'Where the privacy settings allow it, a scaled-down screenshot per viewport is attached: check it against the listed points and fix what you see; otherwise "screenshots.reason" says why there is none. Read-only.',
    input_schema: {
      type: 'object',
      properties: {
        appId: { type: 'number' },
        page: { type: 'string', description: 'Page slug, e.g. "maengel".' },
        viewport: {
          type: 'string',
          enum: ['desktop', 'tablet', 'both'],
          description: 'Default "both".',
        },
      },
      required: ['page'],
    },
  },
  untrustedOutput: true,
  handler: async (input, ctx) => {
    const appId = reqAppId(input, ctx);
    const slug = typeof input['page'] === 'string' ? input['page'].trim() : '';
    if (!slug) throw new AppError(400, 'BAD_REQUEST', 'page: the page slug');
    const wahl = input['viewport'] ?? 'both';
    if (wahl !== 'desktop' && wahl !== 'tablet' && wahl !== 'both') {
      throw new AppError(400, 'BAD_REQUEST', 'viewport: desktop, tablet or both');
    }
    if (!config.blickUrl) {
      return JSON.stringify({
        available: false,
        note: 'The "Blick" service is not enabled on this instance (scripts/enable-blick.sh). Say in your reply that the page was not looked at.',
      });
    }
    if (!ctx.sitzung) {
      return JSON.stringify({
        available: false,
        note: 'No user session in this run — a page can only be looked at as the person who started it.',
      });
    }
    const ansichten: Ansicht[] = wahl === 'both' ? ['desktop', 'tablet'] : [wahl];
    // An image only via the image channel of a build run (ADR 0490) — and only if the protection allows it.
    const plan = ctx.bildKanal
      ? await ctx.bildKanal.plane(`${appId}/${slug}`, ansichten)
      : {
          fotos: [],
          ohne: 'This caller cannot show images to a model (only the builder run can).',
        };
    let blick: Awaited<ReturnType<typeof blickAufSeite>>;
    try {
      blick = await blickAufSeite(appId, slug, ctx.sitzung, ansichten, plan.fotos);
    } catch (err) {
      // The service did not answer (timeout, unreachable, busy) — not an error of the
      // assistant (ADR 0500 G4c): in the test bench the first look after a cold start counted as a
      // failed attempt of the run (M2a, run 887). An unknown page remains its error (404 from
      // above), an error that the service reports remains an error (`BLICK_SERVICE_ERROR`).
      if (err instanceof AppError && err.code === 'BLICK_UNAVAILABLE') {
        return JSON.stringify({
          available: false,
          reason: err.message.slice(0, 200),
          note: 'The "Blick" service did not answer — this is not a mistake in your page or in your call. You may call look_at_page once more; if it fails again, say in your reply that the page was not looked at.',
        });
      }
      throw err;
    }
    if (!blick) throw new AppError(503, 'BLICK_SERVICE_ERROR', 'blick service not available');
    const bilder: WerkzeugBild[] = [];
    const fotoFehler: string[] = [];
    for (const t of blick.teile) {
      if (t.ergebnis.foto) {
        const { mediaType, base64, breite, hoehe, bytes } = t.ergebnis.foto;
        bilder.push({ ansicht: t.ansicht, mediaType, base64, breite, hoehe, bytes });
      } else if (plan.fotos.includes(t.ansicht)) {
        fotoFehler.push(`${t.ansicht}: ${t.ergebnis.fotoFehler ?? 'no photo'}`);
      }
    }
    if (bilder.length > 0) ctx.bildKanal?.ablegen(`${appId}/${slug}`, bilder);
    const ohne = [
      plan.ohne,
      fotoFehler.length > 0 ? `Photo failed (${fotoFehler.join('; ')}).` : null,
    ]
      .filter((x): x is string => !!x)
      .join(' ');
    return JSON.stringify({
      available: true,
      // Defects only (ADR 0637): counted together, a page with nothing but notes read as faulty.
      findings: blick.teile.reduce((n, t) => n + t.befunde.filter((b) => !nurHinweis(b)).length, 0),
      report: blick.teile.map((t) => blickText(blick.pfad, t.ansicht, t.ergebnis)).join('\n\n'),
      // With image: which views; without: the reason in one sentence (E4 — "the answer says so").
      screenshots:
        bilder.length > 0
          ? { attached: bilder.map((b) => b.ansicht), ...(ohne ? { not_for_the_rest: ohne } : {}) }
          : { attached: [], reason: `No screenshot, text only: ${ohne || 'not requested.'}` },
    });
  },
};

export const BLICK_TOOLS: AgentTool[] = [lookAtPage];
