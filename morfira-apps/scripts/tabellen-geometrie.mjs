/**
 * Geometry of the tables in the browser (ADR 0476, spike V4).
 *
 * **Why this exists:** The table settings change layout — width, height, bars. jsdom has no layout;
 * whether a table scrolls sideways, hides rows or ends at the right edge can only be seen in a
 * browser. This script measures every visible table on every page of the named apps and compares two
 * measurements — two states (before/after) or two generations of the same app.
 *
 *   # measure (against a running frontend with backend, token of an admin session in a file)
 *   node scripts/tabellen-geometrie.mjs messen --basis http://127.0.0.1:5173 --token /pfad/token \
 *     --apps laden,elektro --generation 2 --format 820x1180 --schema light --aus nachher.json
 *
 *   # compare: per page better / equal / worse, plus every deviation in the geometry
 *   node scripts/tabellen-geometrie.mjs vergleichen vorher.json nachher.json
 *
 * `--generation` (`ohne`, `1`, `2`) sets the appearance generation only in the response of `/api/apps`
 * (via `page.route`) — no write access. `--xff` gives every page load its own `X-Forwarded-For`
 * address so that the rate limit (120/min per address) does not distort the run; only against your
 * own test backend that trusts a proxy tier. Never run two runs at the same time.
 *
 * `--unsicher` accepts a self-signed certificate (browser **and** the API calls) — only on explicit
 * request, for your own instance on the internal network (GL18, ADR 0501). Without the switch every
 * page of an HTTPS instance without a recognized certificate fails, as before.
 *
 * Per table: rectangle of element, table, scroll frame, footer bar and filter row; overflow sideways
 * and vertically (hidden rows), wrapped and truncated cells, whether it is narrower than its element
 * (frayed edge — only from 3 px: the border of the section card measures 2 px and is not an edge,
 * GL18), the visible column headers and whether columns are folded into the detail row
 * (`eingeklappt`, GL8).
 */
import { readFileSync, writeFileSync } from 'node:fs';

function argumente(liste) {
  const out = { _: [] };
  for (let i = 0; i < liste.length; i++) {
    const a = liste[i];
    if (a.startsWith('--')) {
      const name = a.slice(2);
      const naechstes = liste[i + 1];
      if (naechstes === undefined || naechstes.startsWith('--')) out[name] = true;
      else {
        out[name] = naechstes;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}

async function messen(arg) {
  const { chromium } = await import('@playwright/test');
  const basis = String(arg.basis ?? 'http://127.0.0.1:5173').replace(/\/$/, '');
  const token = readFileSync(String(arg.token), 'utf8').trim();
  const [breite, hoehe] = String(arg.format ?? '1440x900')
    .split('x')
    .map(Number);
  const generation = String(arg.generation ?? 'ohne');
  const schema = String(arg.schema ?? 'light');
  const slugs = String(arg.apps ?? '')
    .split(',')
    .filter(Boolean);
  const auth = { authorization: `Bearer ${token}` };
  const unsicher = arg.unsicher === true;

  const browser = await chromium.launch();
  const kontext = await browser.newContext({
    viewport: { width: breite, height: hoehe },
    locale: 'de-DE',
    ...(unsicher ? { ignoreHTTPSErrors: true } : {}),
  });
  // The API calls go through the browser context — it accepts the same certificate as the pages.
  // Node `fetch` rejected the self-signed one, and the run reported every page as an error.
  const holen = async (pfad) => (await kontext.request.get(basis + pfad, { headers: auth })).json();

  const apps = (await holen('/api/apps')).data ?? [];
  const seiten = [];
  for (const slug of slugs) {
    const app = apps.find((a) => a.slug === slug);
    if (!app) throw new Error(`App ${slug} nicht gefunden`);
    const liste = (await holen(`/api/admin/apps/${app.id}/pages`)).data ?? [];
    for (const p of liste) seiten.push(`/${slug}/${p.slug}`);
  }

  await kontext.addInitScript(
    ([t, s]) => {
      localStorage.setItem(
        'morfira-auth',
        JSON.stringify({ state: { token: t, user: null }, version: 0 })
      );
      localStorage.setItem(
        'morfira-theme',
        JSON.stringify({ state: { theme: s, userSet: true }, version: 0 })
      );
    },
    [token, schema]
  );
  const page = await kontext.newPage();
  if (generation !== 'ohne') {
    await page.route(/\/api\/apps(\?.*)?$/, async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      for (const a of body.data ?? []) {
        a.meta = { ...a.meta, theme: { ...(a.meta?.theme ?? {}), generation: Number(generation) } };
      }
      await route.fulfill({ response: res, json: body });
    });
  }

  const ergebnis = [];
  let nr = 0;
  for (const pfad of seiten) {
    nr++;
    if (arg.xff) {
      await page.setExtraHTTPHeaders({
        'x-forwarded-for': `10.${Number(arg.netz ?? 7)}.${Math.floor(nr / 250)}.${(nr % 250) + 1}`,
      });
    }
    try {
      await page.goto(basis + pfad, { waitUntil: 'load', timeout: 30000 });
      await page.waitForTimeout(2500);
      for (let i = 0; i < 16; i++) {
        const laedt = await page.evaluate(() =>
          /Laden…|Laden\.\.\./.test(document.querySelector('main')?.innerText ?? '')
        );
        if (!laedt) break;
        await page.waitForTimeout(500);
      }
      await page.waitForTimeout(1000);
      const tabellen = await page.evaluate(() => {
        const r = (el) => {
          if (!el) return null;
          const b = el.getBoundingClientRect();
          return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
        };
        const zeilenZahl = (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return new Set(
            [...range.getClientRects()]
              .filter((x) => x.width > 0 && x.height > 0)
              .map((x) => Math.round(x.top / 4))
          ).size;
        };
        return [...document.querySelectorAll('main table')]
          .filter((t) => t.offsetParent !== null)
          .map((t) => {
            const element = t.closest('[data-ref]');
            const huelle = t.closest('.flex.flex-col');
            const rahmen = t.parentElement?.closest('.overflow-auto') ?? t.parentElement;
            const tds = [...t.querySelectorAll('tbody td')];
            const ths = [...t.querySelectorAll('thead th')];
            const zellen = [...tds, ...ths];
            const eb = element?.getBoundingClientRect();
            const tb = t.getBoundingClientRect();
            return {
              ref: element?.getAttribute('data-ref') ?? '?',
              element: r(element),
              tabelle: r(t),
              rahmen: r(rahmen),
              fuss: r(huelle?.querySelector(':scope > [data-table-bar="bottom"]')),
              kopfLeiste: r(huelle?.querySelector(':scope > [data-table-bar="top"]')),
              filterzeile: r(t.querySelector('tr[data-header-filters]')),
              filterKnopf: r(huelle?.querySelector('[data-testid="table-filter-toggle"]')),
              zelleNachInhalt: element?.parentElement?.hasAttribute('data-fit-content') ?? false,
              quer: rahmen ? rahmen.scrollWidth - rahmen.clientWidth : 0,
              hoch: rahmen ? rahmen.scrollHeight - rahmen.clientHeight : 0,
              ausgefranst: eb ? eb.width - tb.width >= 3 : false,
              spalten: ths
                .filter((th) => th.offsetWidth > 0)
                .map((th) => th.innerText.trim())
                .filter(Boolean),
              eingeklappt: t.querySelector('[data-testid="table-row-toggle"]') !== null,
              zeilen: t.querySelectorAll('tbody tr').length,
              umbrochen: tds.filter(
                (td) =>
                  td.innerText.trim() &&
                  !td.querySelector('input,select,button,textarea') &&
                  zeilenZahl(td) > 1
              ).length,
              abgeschnitten: zellen.filter((c) => c.scrollWidth > c.clientWidth + 1).length,
            };
          });
      });
      const bremse = await page.evaluate(() => /Too many/i.test(document.body.innerText));
      ergebnis.push({ seite: pfad, tabellen, bremse });
    } catch (e) {
      ergebnis.push({ seite: pfad, fehler: String(e).slice(0, 200) });
    }
  }
  await browser.close();
  const aus = { basis, generation, format: `${breite}x${hoehe}`, schema, seiten: ergebnis };
  writeFileSync(String(arg.aus), JSON.stringify(aus, null, 1));
  console.log(
    `${ergebnis.length} Seiten, ${ergebnis.reduce((n, s) => n + (s.tabellen?.length ?? 0), 0)} Tabellen, ` +
      `${ergebnis.filter((s) => s.fehler).length} Fehler, ${ergebnis.filter((s) => s.bremse).length} gebremst`
  );
}

/** Metrics of a page: what gets worse when it rises. */
function maengel(seite) {
  const t = seite.tabellen ?? [];
  const summe = (f) => t.reduce((n, x) => n + f(x), 0);
  return {
    quer: summe((x) => (x.quer > 1 ? 1 : 0)),
    versteckt: summe((x) => (x.hoch > 1 && x.zeilen > 0 ? 1 : 0)),
    umbrochen: summe((x) => x.umbrochen),
    abgeschnitten: summe((x) => x.abgeschnitten),
    ausgefranst: summe((x) => (x.ausgefranst ? 1 : 0)),
    kanten: new Set(
      t
        .filter((x) => x.tabelle)
        .map((x) => x.tabelle[0] + Math.min(x.tabelle[2], x.rahmen?.[2] ?? x.tabelle[2]))
    ).size,
  };
}

function vergleichen(arg) {
  const [a, b] = arg._.slice(1).map((p) => JSON.parse(readFileSync(p, 'utf8')));
  const nachSeite = new Map(b.seiten.map((s) => [s.seite, s]));
  const urteil = { besser: [], gleich: [], schlechter: [] };
  let geometrieAbweichungen = 0;
  const beispiele = [];
  for (const sa of a.seiten) {
    const sb = nachSeite.get(sa.seite);
    if (!sb || sa.fehler || sb.fehler) continue;
    const ma = maengel(sa);
    const mb = maengel(sb);
    const schlechter = ['quer', 'versteckt', 'umbrochen', 'abgeschnitten', 'ausgefranst'].filter(
      (k) => mb[k] > ma[k]
    );
    const besser = ['quer', 'versteckt', 'umbrochen', 'abgeschnitten', 'ausgefranst'].filter(
      (k) => mb[k] < ma[k]
    );
    if (schlechter.length > 0)
      urteil.schlechter.push({ seite: sa.seite, schlechter, vorher: ma, nachher: mb });
    else if (besser.length > 0)
      urteil.besser.push({ seite: sa.seite, besser, vorher: ma, nachher: mb });
    else urteil.gleich.push(sa.seite);
    // Geometry field by field — the zero deviation of two states.
    const ta = sa.tabellen ?? [];
    const tb = sb.tabellen ?? [];
    if (ta.length !== tb.length) {
      geometrieAbweichungen++;
      beispiele.push({ seite: sa.seite, feld: 'anzahl', vorher: ta.length, nachher: tb.length });
      continue;
    }
    ta.forEach((x, i) => {
      for (const feld of Object.keys(x)) {
        if (JSON.stringify(x[feld]) !== JSON.stringify(tb[i][feld])) {
          geometrieAbweichungen++;
          if (beispiele.length < 40)
            beispiele.push({
              seite: sa.seite,
              ref: x.ref,
              feld,
              vorher: x[feld],
              nachher: tb[i][feld],
            });
        }
      }
    });
  }
  const tabellen = (m) => m.seiten.reduce((n, s) => n + (s.tabellen?.length ?? 0), 0);
  const zaehle = (m, f) => m.seiten.reduce((n, s) => n + (s.tabellen ?? []).filter(f).length, 0);
  console.log(
    JSON.stringify(
      {
        seiten: a.seiten.length,
        tabellen: [tabellen(a), tabellen(b)],
        ausgefranst: [zaehle(a, (x) => x.ausgefranst), zaehle(b, (x) => x.ausgefranst)],
        quer: [zaehle(a, (x) => x.quer > 1), zaehle(b, (x) => x.quer > 1)],
        versteckteZeilen: [
          zaehle(a, (x) => x.hoch > 1 && x.zeilen > 0),
          zaehle(b, (x) => x.hoch > 1 && x.zeilen > 0),
        ],
        besser: urteil.besser.length,
        gleich: urteil.gleich.length,
        schlechter: urteil.schlechter.length,
        geometrieAbweichungen,
        schlechtereSeiten: urteil.schlechter,
        bessereSeiten: urteil.besser.map((x) => `${x.seite}: ${x.besser.join(', ')}`),
        beispiele,
      },
      null,
      1
    )
  );
}

const arg = argumente(process.argv.slice(2));
if (arg._[0] === 'messen') await messen(arg);
else if (arg._[0] === 'vergleichen') vergleichen(arg);
else {
  console.error('Aufruf: tabellen-geometrie.mjs messen … | vergleichen <a.json> <b.json>');
  process.exit(2);
}
