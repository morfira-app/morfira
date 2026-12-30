/**
 * A Blick at a Morfira page (ADR 0396): open it as the person who started the run,
 * wait until the page is settled, measure.
 *
 * The browser starts per Blick (spike V1: 60–80 ms) — a warm browser would permanently cost
 * memory where the service mostly rests. It loads only the one target: every request to another
 * origin is aborted. The service's network has no outlet anyway (overlay).
 */
import type { Browser, Page, Response } from 'playwright-core';
import { rohMessung, type RohMessung } from './roh-messung.js';

export const ANSICHTEN = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1180 },
} as const;
export type Ansicht = keyof typeof ANSICHTEN;

export interface BlickAuftrag {
  /** Path of the page in the Apps frontend, e.g. `/arch/maengel` — never a whole address. */
  pfad: string;
  /** Session token of the person (short-lived, issued by the Apps backend). */
  token: string;
  ansicht: Ansicht;
  /**
   * Additionally a downscaled photo of the visible area (ADR 0490). Only if the backend
   * requests it — it decides whether an image may go to a model at all; without the flag none is produced.
   */
  foto?: boolean;
}

/**
 * Longest edge of the photo (ADR 0490). The desktop (1440 × 900) is downscaled to 1200 × 750, the
 * tablet (820 × 1180) stays as it is. With Claude an image costs ⌈W/28⌉ × ⌈H/28⌉ tokens: 1,161
 * instead of 1,716 on the desktop, 1,290 on the tablet. Smaller makes text unreliable: the table font (13 px)
 * ends up at 10.8 px here.
 */
export const FOTO_LANGE_KANTE = 1200;
/**
 * Largest file per photo (bytes, before base64). base64 turns that into at most 440,000 characters — under the
 * limit that the test bench assumes for an image verdict (450,000), and far under the provider's.
 */
export const FOTO_MAX_BYTES = 330_000;
/** JPEG qualities, tried in order until the photo is under `FOTO_MAX_BYTES`. */
const FOTO_QUALITAETEN = [80, 65, 50] as const;

/** A downscaled photo of the visible area — the way the person opens the page. */
export interface BlickFoto {
  mediaType: 'image/jpeg';
  base64: string;
  breite: number;
  hoehe: number;
  bytes: number;
  qualitaet: number;
}

/** Dimensions of the photo of a view: downscaled to `FOTO_LANGE_KANTE`, never enlarged. */
export function fotoMass(ansicht: Ansicht): { skala: number; breite: number; hoehe: number } {
  const { width, height } = ANSICHTEN[ansicht];
  const skala = Math.min(1, FOTO_LANGE_KANTE / Math.max(width, height));
  return { skala, breite: Math.round(width * skala), hoehe: Math.round(height * skala) };
}

export interface BlickErgebnis {
  /** Did the page report “settled” (`data-page-ready`) before the time limit ran out? */
  bereit: boolean;
  ms: number;
  konsole: string[];
  apiFehler: string[];
  /** From the page response: elements that fill (`fillY` in the layout of this width) — they scroll inside on purpose. */
  fuellend: string[];
  /**
   * Data sources that failed — from the page response and from the reloads of the sources the page
   * deferred (`POST …/resolve`, BA8); per element the latest answer counts.
   */
  quellenFehler: Array<{ ref: string; art: string; detail?: string }>;
  /**
   * The page itself did not load (BA8): its request failed (`status`) or never came (`null`). What
   * was measured is then an error state, not the page.
   */
  seiteNichtGeladen?: { status: number | null };
  roh: RohMessung;
  /** Only with `foto: true` in the job (ADR 0490). */
  foto?: BlickFoto;
  /** Why there is no photo despite the job — stated, not concealed. */
  fotoFehler?: string;
}

type QuellenFehler = Record<string, { kind?: string; detail?: string }>;

interface SeitenAntwort {
  elements?: Array<{ id: number; ref_name: string | null }>;
  layout?: { items?: Array<{ elementId: number; fillY?: unknown }> };
  breakpointLayouts?: { tablet?: { items?: Array<{ elementId: number; fillY?: unknown }> } };
  elementErrors?: QuellenFehler;
}

/** Filling elements and failed sources from the response of `GET /api/apps/:app/pages/:slug`. */
export function ausSeitenAntwort(
  antwort: SeitenAntwort,
  ansicht: Ansicht,
  /** The failed sources if they are known better than the page response alone (reloads, BA8). */
  fehler: QuellenFehler = antwort.elementErrors ?? {}
): Pick<BlickErgebnis, 'fuellend' | 'quellenFehler'> {
  const name = new Map((antwort.elements ?? []).map((e) => [e.id, e.ref_name ?? `#${e.id}`]));
  const layout =
    ansicht === 'tablet' ? (antwort.breakpointLayouts?.tablet ?? antwort.layout) : antwort.layout;
  const fuellend = (layout?.items ?? [])
    .filter((i) => i.fillY)
    .map((i) => name.get(i.elementId))
    .filter((r): r is string => !!r);
  const quellenFehler = Object.entries(fehler).map(([id, f]) => ({
    ref: name.get(Number(id)) ?? `#${id}`,
    art: f.kind ?? 'failed',
    ...(f.detail ? { detail: f.detail.slice(0, 200) } : {}),
  }));
  return { fuellend, quellenFehler };
}

/**
 * What the browser heard about the page and its sources, in the order the responses arrived: the
 * page load and the reloads (`POST …/resolve`) — above all those of the sources the page deferred
 * so as not to wait for them (`deferredElementIds`). Their errors only ever arrive there.
 */
export type SeitenEreignis =
  | { art: 'seite'; status: number; antwort: SeitenAntwort | null }
  | { art: 'nachladen'; elementIds: number[] | null; errors: QuellenFehler };

/**
 * Folds the responses the way the page shows them (BA8): a new page load starts afresh, a reload sets
 * the error entry of every element it asked for anew — also to "gone", like the viewer
 * (`PageRenderer`). The page counts as not loaded if its last request failed or there was none.
 */
export function ausAntworten(
  ereignisse: readonly SeitenEreignis[],
  ansicht: Ansicht
): Pick<BlickErgebnis, 'fuellend' | 'quellenFehler' | 'seiteNichtGeladen'> {
  let antwort: SeitenAntwort | null = null;
  let fehler: QuellenFehler = {};
  let zuletzt: { status: number; gelesen: boolean } | null = null;
  for (const e of ereignisse) {
    if (e.art === 'seite') {
      // A failed or unreadable answer (`antwort: null`) keeps what an earlier load showed, but the
      // page counts as not loaded until a later one succeeds.
      zuletzt = { status: e.status, gelesen: e.antwort !== null };
      if (e.antwort) {
        antwort = e.antwort;
        fehler = { ...(e.antwort.elementErrors ?? {}) };
      }
      continue;
    }
    for (const id of e.elementIds ?? []) delete fehler[String(id)];
    Object.assign(fehler, e.errors);
  }
  return {
    ...ausSeitenAntwort(antwort ?? {}, ansicht, fehler),
    ...(zuletzt?.gelesen ? {} : { seiteNichtGeladen: { status: zuletzt?.status ?? null } }),
  };
}

const SEITEN_API = /^\/api\/apps\/[^/]+\/pages\/[^/]+$/;
const NACHLADE_API = /^\/api\/apps\/[^/]+\/pages\/[^/]+\/resolve$/;

export class AuftragFehler extends Error {}

const PFAD = /^\/[A-Za-z0-9._~\-/]*(\?[A-Za-z0-9._~\-=&%]*)?$/;

/** Checks the body of a request — a path, not a target: where the browser goes is decided by the service. */
export function pruefeAuftrag(body: unknown): BlickAuftrag {
  const b = (body ?? {}) as Record<string, unknown>;
  const pfad = b['pfad'];
  if (typeof pfad !== 'string' || !PFAD.test(pfad) || pfad.startsWith('//') || pfad.length > 300) {
    throw new AuftragFehler('pfad: a path of the Apps frontend like /app/page');
  }
  const token = b['token'];
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) {
    throw new AuftragFehler('token: the session token');
  }
  const ansicht = b['ansicht'] ?? 'desktop';
  if (typeof ansicht !== 'string' || !(ansicht in ANSICHTEN)) {
    throw new AuftragFehler(`ansicht: one of ${Object.keys(ANSICHTEN).join(', ')}`);
  }
  const foto = b['foto'] ?? false;
  if (typeof foto !== 'boolean') throw new AuftragFehler('foto: true or false');
  return { pfad, token, ansicht: ansicht as Ansicht, ...(foto ? { foto: true } : {}) };
}

/**
 * Photographs the visible area, downscaled in the browser itself (`Page.captureScreenshot` with
 * `clip.scale`): Chromium renders the image directly at the smaller size, without an image library in the
 * service. JPEG, because every provider accepts it (Anthropic, OpenAI-compatible gateways, Core) and
 * a business page in it has a quarter of the PNG size.
 */
async function fotografiere(page: Page, ansicht: Ansicht): Promise<BlickFoto> {
  const { skala, breite, hoehe } = fotoMass(ansicht);
  const { width, height } = ANSICHTEN[ansicht];
  const cdp = await page.context().newCDPSession(page);
  try {
    let letzte = 0;
    for (const qualitaet of FOTO_QUALITAETEN) {
      const r = (await cdp.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: qualitaet,
        clip: { x: 0, y: 0, width, height, scale: skala },
      })) as { data: string };
      const bytes = Buffer.byteLength(r.data, 'base64');
      if (bytes <= FOTO_MAX_BYTES) {
        return { mediaType: 'image/jpeg', base64: r.data, breite, hoehe, bytes, qualitaet };
      }
      letzte = bytes;
    }
    throw new Error(`photo too large (${letzte} bytes at the lowest quality)`);
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/** A reload's answer: which elements it asked for and which of them failed (`errors`). */
async function nachladen(r: Response): Promise<SeitenEreignis | null> {
  let elementIds: number[] | null = null;
  try {
    const body = r.request().postDataJSON() as { elementIds?: unknown } | null;
    if (Array.isArray(body?.elementIds)) {
      elementIds = body.elementIds.filter((id): id is number => Number.isInteger(id));
    }
  } catch {
    // No readable body: then all of the page — only the errors of the answer count.
  }
  try {
    const j = (await r.json()) as { errors?: QuellenFehler };
    return { art: 'nachladen', elementIds, errors: j.errors ?? {} };
  } catch {
    return null;
  }
}

export async function blick(
  auftrag: BlickAuftrag,
  opts: { ziel: string; browser: Browser; zeitlimitMs?: number }
): Promise<BlickErgebnis> {
  const start = Date.now();
  const ursprung = new URL(opts.ziel).origin;
  const ctx = await opts.browser.newContext({
    viewport: ANSICHTEN[auftrag.ansicht],
    hasTouch: auftrag.ansicht === 'tablet',
    locale: 'de-DE',
    serviceWorkers: 'block',
  });
  try {
    await ctx.route('**/*', (route) =>
      new URL(route.request().url()).origin === ursprung ? route.continue() : route.abort()
    );
    // `rohMessung` travels as source text into the page. Under tsx/esbuild (`keepNames`) it carries
    // calls of `__name(…)` that do not exist there — the end-to-end run failed on exactly that.
    await ctx.addInitScript('globalThis.__name = globalThis.__name || ((f) => f);');
    await ctx.addInitScript((t) => {
      localStorage.setItem(
        'morfira-auth',
        JSON.stringify({ state: { token: t, user: null, device: null }, version: 0 })
      );
    }, auftrag.token);
    const page = await ctx.newPage();
    const konsole: string[] = [];
    const apiFehler: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') konsole.push(m.text().slice(0, 200));
    });
    page.on('pageerror', (e) => konsole.push(`pageerror: ${e.message.slice(0, 200)}`));
    // In arrival order — the bodies are read asynchronously, the order is fixed here (BA8).
    const ereignisse: Array<Promise<SeitenEreignis | null>> = [];
    page.on('response', (r) => {
      const url = new URL(r.url());
      if (url.pathname.startsWith('/api/') && r.status() >= 400) {
        apiFehler.push(`${r.status()} ${url.pathname}`);
      }
      if (SEITEN_API.test(url.pathname) && r.request().method() === 'GET') {
        const status = r.status();
        ereignisse.push(
          (r.ok()
            ? r
                .json()
                .then((j: { data?: SeitenAntwort }) => j.data ?? (j as SeitenAntwort))
                .catch(() => null)
            : Promise.resolve(null)
          ).then((antwort) => ({ art: 'seite' as const, status, antwort }))
        );
      }
      // A failed reload stays in `apiFehler`; only its answer names the elements.
      if (NACHLADE_API.test(url.pathname) && r.ok()) {
        ereignisse.push(nachladen(r));
      }
    });
    await page.goto(ursprung + auftrag.pfad, { waitUntil: 'load' });
    const bereit = await page
      .waitForFunction(
        () =>
          document.documentElement.dataset['pageReady'] === 'true' &&
          !document.querySelector('[aria-busy="true"]'),
        null,
        { timeout: opts.zeitlimitMs ?? 8000 }
      )
      .then(() => true)
      .catch(() => false);
    // Two frames of calm: lazily loaded element building blocks and measurements of the column widths.
    await page.evaluate(
      () =>
        new Promise<void>((fertig) =>
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(fertig, 150)))
        )
    );
    // The photo before the measurement: it shows what the person sees on opening, nothing else.
    let foto: BlickFoto | undefined;
    let fotoFehler: string | undefined;
    if (auftrag.foto) {
      try {
        foto = await fotografiere(page, auftrag.ansicht);
      } catch (err) {
        fotoFehler = err instanceof Error ? err.message.slice(0, 200) : 'photo failed';
      }
    }
    const roh = await page.evaluate(rohMessung);
    const gehoert = (await Promise.all(ereignisse)).filter((e): e is SeitenEreignis => e !== null);
    return {
      bereit,
      ms: Date.now() - start,
      konsole: konsole.slice(0, 10),
      apiFehler: [...new Set(apiFehler)].slice(0, 10),
      ...ausAntworten(gehoert, auftrag.ansicht),
      roh,
      ...(foto ? { foto } : {}),
      ...(fotoFehler ? { fotoFehler } : {}),
    };
  } finally {
    await ctx.close();
  }
}
