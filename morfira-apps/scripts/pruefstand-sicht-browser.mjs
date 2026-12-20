/**
 * The photographer of the visual channel “Sicht” (ADR 0481) — its own file because it is the only one that starts a browser
 * (like `pruefstand-browser.mjs`).
 *
 * Per page and view: open as the logged-in person, wait until the page is “steht” (ready)
 * (`data-page-ready`, like the Blick service), a screenshot in exactly the format of the Blick
 * (desktop 1440 × 900, tablet 820 × 1180) and measure the geometry **in the same page load**. The
 * measurement is the Blick's code, not a replica: `rohMessung` and `ausSeitenAntwort` from
 * `apps/blick`, `bewerteBlick` from the backend — loaded from the sources via `tsx`. Its own
 * flow instead of the service, because the service delivers no image (that is AP 4.1) and as an overlay it is usually
 * missing on a test environment; two calls per page would also cost double at the rate limiter.
 *
 * Like the Blick, the browser loads only the one origin — every request elsewhere is aborted.
 */
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANSICHTEN } from './pruefstand-sicht.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));
const WURZEL = resolve(HIER, '..');

/** Minimum gap between two page loads — the instance throttles at 120 requests per minute. */
const PAUSE_MS = Number(process.env.PRUEFSTAND_SICHT_PAUSE_MS ?? 2500);
/** How long a page may take until it is “steht” (ready) (the Blick takes 10 s). */
const ZEITLIMIT_MS = 12_000;
const SEITEN_API = /^\/api\/apps\/[^/]+\/pages\/[^/]+$/;
/** Like `SICHT_BILD_MAX_BASE64` in `@morfira/zod-schemas` (body limit of the image judgment). */
const SICHT_BILD_MAX_BASE64 = 450_000;

/**
 * The Blick's measuring building blocks, loaded from the sources (no build needed) — once per process. A
 * second `tsImport` of the same source got a renamed helper on the first dry run
 * (`__name222`), and the measurement of the second app failed on every page.
 */
let bausteine = null;
function messbausteine() {
  bausteine ??= (async () => {
    const { tsImport } = await import('tsx/esm/api');
    const roh = await tsImport(join(WURZEL, 'apps/blick/src/roh-messung.ts'), import.meta.url);
    const blick = await tsImport(join(WURZEL, 'apps/blick/src/blick.ts'), import.meta.url);
    const befunde = await tsImport(
      join(WURZEL, 'apps/backend/src/services/ai/blick-befunde.ts'),
      import.meta.url
    );
    return {
      rohMessung: roh.rohMessung,
      ausSeitenAntwort: blick.ausSeitenAntwort,
      bewerteBlick: befunde.bewerteBlick,
    };
  })();
  return bausteine;
}

/**
 * `rohMessung` travels into the page as source text. Under tsx/esbuild (`keepNames`) it carries calls to a
 * helper `__name` — depending on the loading path also numbered — which does not exist there. Every name that appears in the
 * source text is created in the page as a pass-through (the Blick needs only `__name`).
 */
function helferFuer(fn) {
  const namen = [...new Set(String(fn).match(/\b__name\d*\b/g) ?? [])];
  return namen.map((n) => `globalThis.${n} = globalThis.${n} || ((f) => f);`).join('\n');
}

/** The linter rule, from the built library (`pnpm build`); if it is missing, there is no linter number. */
export async function ladeLinter() {
  try {
    const m = await import(join(WURZEL, 'packages/builder-shared/dist/index.js'));
    return m.collectDesignProblems;
  } catch {
    console.error(
      '  ! packages/builder-shared/dist fehlt — ohne `pnpm build` keine Linter-Zahl im Bericht.'
    );
    return null;
  }
}

/**
 * Opens a browser and returns the function `fotografiere({ appSlug, seite, ansicht })`. It
 * delivers `{ datei, kb, bytes, mediaType, geometrie: { befunde, bereit }, versuche }` or `{ fehler }`.
 */
export async function oeffneFotograf({ basis, token, ordner }) {
  const { chromium } = await import('@playwright/test');
  const m = await messbausteine();
  let browser = await chromium.launch();
  const ursprung = new URL(basis).origin;
  mkdirSync(ordner, { recursive: true });
  let zuletzt = 0;

  async function einmal({ appSlug, seite, ansicht }) {
    const warten = zuletzt + PAUSE_MS - Date.now();
    if (warten > 0) await new Promise((r) => setTimeout(r, warten));
    zuletzt = Date.now();
    const ctx = await browser.newContext({
      viewport: ANSICHTEN[ansicht],
      hasTouch: ansicht === 'tablet',
      locale: 'de-DE',
      serviceWorkers: 'block',
      ignoreHTTPSErrors: true,
    });
    try {
      await ctx.route('**/*', (route) =>
        new URL(route.request().url()).origin === ursprung ? route.continue() : route.abort()
      );
      const helfer = helferFuer(m.rohMessung);
      if (helfer) await ctx.addInitScript(helfer);
      await ctx.addInitScript((t) => {
        localStorage.setItem(
          'morfira-auth',
          JSON.stringify({ state: { token: t, user: null, device: null }, version: 0 })
        );
      }, token);
      const page = await ctx.newPage();
      const konsole = [];
      const apiFehler = [];
      let antwort = Promise.resolve(null);
      page.on('console', (msg) => {
        if (msg.type() === 'error') konsole.push(msg.text().slice(0, 200));
      });
      page.on('pageerror', (e) => konsole.push(`pageerror: ${e.message.slice(0, 200)}`));
      page.on('response', (r) => {
        const url = new URL(r.url());
        if (url.pathname.startsWith('/api/') && r.status() >= 400)
          apiFehler.push(`${r.status()} ${url.pathname}`);
        if (SEITEN_API.test(url.pathname) && r.ok()) {
          antwort = r
            .json()
            .then((j) => j.data ?? j)
            .catch(() => null);
        }
      });
      const start = Date.now();
      await page.goto(`${ursprung}/${appSlug}/${seite}`, { waitUntil: 'load', timeout: 30_000 });
      const bereit = await page
        .waitForFunction(
          () =>
            document.documentElement.dataset['pageReady'] === 'true' &&
            !document.querySelector('[aria-busy="true"]'),
          null,
          { timeout: ZEITLIMIT_MS }
        )
        .then(() => true)
        .catch(() => false);
      // Two frames of calm (lazily loaded building blocks, column widths) and fonts — like the Blick.
      await page.evaluate(
        () =>
          new Promise((fertig) =>
            requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(fertig, 300)))
          )
      );
      const datei = join(ordner, `${appSlug}-${seite}-${ansicht}.png`);
      const png = await page.screenshot({ path: datei, fullPage: false });
      // The PNG goes to the judgment; if it is too large for the API's body limit (two images in the
      // pair comparison), the same image as JPEG. The PNG stays on disk.
      const zuGross = Math.ceil(png.length / 3) * 4 > SICHT_BILD_MAX_BASE64;
      const bytes = zuGross
        ? await page.screenshot({ type: 'jpeg', quality: 80, fullPage: false })
        : png;
      const roh = await page.evaluate(m.rohMessung);
      const seitenAntwort = await antwort;
      const ergebnis = {
        bereit,
        ms: Date.now() - start,
        konsole: konsole.slice(0, 10),
        apiFehler: [...new Set(apiFehler)].slice(0, 10),
        ...(seitenAntwort
          ? m.ausSeitenAntwort(seitenAntwort, ansicht)
          : { fuellend: [], quellenFehler: [] }),
        roh,
      };
      return {
        datei,
        kb: Math.round(statSync(datei).size / 1024),
        bytes,
        mediaType: zuGross ? 'image/jpeg' : 'image/png',
        apiFehler: ergebnis.apiFehler,
        geometrie: { bereit, befunde: m.bewerteBlick(ergebnis, ansicht) },
      };
    } finally {
      await ctx.close();
    }
  }

  return {
    fotografiere: (auftrag) =>
      fotoMitWiederholung(() => einmal(auftrag), {
        warte: (ms) => new Promise((r) => setTimeout(r, ms)),
        // A crashed tab sometimes takes the browser with it — then a new one, otherwise the
        // new context that every attempt gets anyway is enough.
        vorWiederholung: async () => {
          if (!browser.isConnected()) browser = await chromium.launch();
        },
      }),
    async schliesse() {
      await browser.close();
    },
  };
}

/** A crash of the tab or browser (Chromium under load) — not a finding of the page (ADR 0499 F4). */
export const ABSTURZ =
  /\b(Page|Target) crashed\b|Target page, context or browser has been closed|Browser has been closed|browser has disconnected/i;

/**
 * A photo with the retries that chance deserves (ADR 0499 F4): a throttled page (429)
 * after a pause, a crashed tab immediately in a new context — once each. If the
 * retry fails too, `{ fehler, wiederholt: true }` comes back: the image has no judgment, and the report
 * names it. Until then “Page crashed” was not retried; five images were silently missing in M1.
 */
export async function fotoMitWiederholung(einmal, { warte, vorWiederholung = async () => {} }) {
  const fehler = (err, wiederholt) => ({
    fehler: String(err?.message ?? err).slice(0, 200),
    ...(wiederholt ? { wiederholt: true } : {}),
  });
  let foto;
  try {
    foto = await einmal();
  } catch (err) {
    if (!ABSTURZ.test(String(err?.message ?? err))) return fehler(err, false);
    try {
      await vorWiederholung();
      foto = { ...(await einmal()), wiederholt: true };
    } catch (err2) {
      return fehler(err2, true);
    }
  }
  try {
    // A throttled page is a timing problem, not a finding: retry once after a pause.
    if (!foto.wiederholt && (foto.apiFehler ?? []).some((f) => f.startsWith('429 '))) {
      await warte(20_000);
      foto = { ...(await einmal()), wiederholt: true };
    }
  } catch (err) {
    return fehler(err, true);
  }
  delete foto.apiFehler;
  return foto;
}

/** Writes the raw data of a Sicht pass next to the photos (for recomputing). */
export function schreibeRohdaten(ordner, name, daten) {
  mkdirSync(ordner, { recursive: true });
  writeFileSync(join(ordner, name), JSON.stringify(daten, null, 1) + '\n');
}
