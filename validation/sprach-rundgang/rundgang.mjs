// Language walkthrough (Mehrsprachigkeit AP12, spike V5): which texts of the OTHER language does a person see
// on a fresh instance? A browser with the given locale signs in, visits the main areas and the pages they
// link to, collects visible text and the attributes title/placeholder/aria-label/alt, and classifies each
// line by word lists from the UI catalogs (de.json/en.json).
//
//   node validation/sprach-rundgang/rundgang.mjs --base http://localhost:8081 --login <name> --out <dir> \
//        [--lang en|de] [--max-pages 70]
//   env PW (password), PW_NEU (new password if the first sign-in forces a change)
//
// --lang en (default): browser en-US, counts GERMAN lines. --lang de: browser de-DE, counts ENGLISH lines.
// Acceptance (AP12): 0 lines outside content a customer entered. Run it on the machine of the instance against
// localhost; the sign-in limit (10/min per address) is why the walk waits between pages (≈ 10 min).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const SUITE = join(HERE, '..', '..');
const require = createRequire(join(SUITE, 'validation', 'playwright', 'node_modules', 'x.js'));
const { chromium } = require('playwright');

const { values: opt } = parseArgs({
  options: {
    base: { type: 'string' },
    login: { type: 'string' },
    out: { type: 'string' },
    lang: { type: 'string', default: 'en' },
    'max-pages': { type: 'string', default: '70' },
  },
});
if (!opt.base || !opt.login || !opt.out || !['de', 'en'].includes(opt.lang)) {
  console.error('usage: rundgang.mjs --base URL --login NAME --out DIR [--lang en|de] [--max-pages N]');
  process.exit(2);
}
const BASE = opt.base.replace(/\/$/, '');
const OUT = opt.out;
const LANG = opt.lang;
const FOREIGN = LANG === 'en' ? 'de' : 'en';
mkdirSync(OUT, { recursive: true });

// --- classifier -------------------------------------------------------------------------------
const LOCALES = join(SUITE, 'morfira-apps', 'apps', 'frontend', 'src', 'locales');
const flat = (o, acc = []) => {
  for (const v of Object.values(o)) typeof v === 'object' && v ? flat(v, acc) : acc.push(String(v));
  return acc;
};
const catalog = (lang) => [
  ...flat(JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), 'utf8'))),
  ...flat(JSON.parse(readFileSync(join(LOCALES, 'schema', `${lang}.json`), 'utf8'))),
];
const words = (s) => (s.match(/[A-Za-zÄÖÜäöüß]{4,}/g) ?? []).map((w) => w.toLowerCase());
const deWords = new Set(catalog('de').flatMap(words));
const enWords = new Set(catalog('en').flatMap(words));
const ONLY = {
  de: new Set([...deWords].filter((w) => !enWords.has(w))),
  en: new Set([...enWords].filter((w) => !deWords.has(w))),
};
const STOP = {
  de: new Set(
    'der die das den dem des und nicht ist sind wird werden ein eine einen einem einer mit für auf weil kein keine wenn nur auch noch bei aus nach vor über zum zur im am vom wie oder aber kann muss soll sich sie wir diese dieser jede alle bis seit ohne durch zu als hat haben gibt'.split(
      ' '
    )
  ),
  en: new Set(
    'the and is are be not with for when this that only from to of on it if or which should must was has have does can into we you your no any each all but than there these they what where how'.split(
      ' '
    )
  ),
};
/** True when a line reads as the foreign language (more foreign than own-language signals). */
function isForeign(line) {
  let foreign = 0;
  let own = 0;
  for (const raw of line.match(/[A-Za-zÄÖÜäöüß]+/g) ?? []) {
    if (raw === 'AM' || raw === 'PM') continue; // clock times, not the German word "am"
    const w = raw.toLowerCase();
    const germanSign = /[äöüß]/i.test(raw) || STOP.de.has(w) || ONLY.de.has(w);
    const englishSign = STOP.en.has(w) || ONLY.en.has(w);
    if (FOREIGN === 'de' ? germanSign : englishSign && !germanSign) foreign++;
    else if (FOREIGN === 'de' ? englishSign : germanSign) own++;
  }
  return foreign > own;
}

// --- walk ------------------------------------------------------------------------------------
const browser = await chromium.launch();
const ctx = await browser.newContext({
  locale: LANG === 'en' ? 'en-US' : 'de-DE',
  viewport: { width: 1440, height: 900 },
});
const page = await ctx.newPage();
const consoleErrors = [];
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 200)));
const authLog = [];
page.on('response', async (r) => {
  if (r.url().includes('/api/auth'))
    authLog.push(
      `${r.request().method()} ${r.url().replace(BASE, '')} ${r.status()} ${r.status() >= 400 ? (await r.text().catch(() => '')).slice(0, 160) : ''}`
    );
});

async function settle() {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
}

async function signIn(pw) {
  await page.goto(BASE + '/login');
  await settle();
  await page.locator('input:not([type=password]):visible').first().fill(opt.login);
  await page.locator('input[type=password]:visible').first().fill(pw);
  await page.keyboard.press('Enter');
  await settle();
}
await page.goto(BASE + '/login');
await settle();
await page.screenshot({ path: `${OUT}/00-login.png` });
const loginText = await page.evaluate(() => document.body.innerText);
await page.waitForTimeout(61000); // the sign-in limit window (10/min) must be clear
await signIn(process.env.PW);
if (authLog.some((l) => /^POST \/api\/auth\/login 401/.test(l)) && process.env.PW_NEU) {
  // The forced change already happened in an earlier run.
  await page.waitForTimeout(61000);
  await signIn(process.env.PW_NEU);
}
// Forced password change on first sign-in: every visible password field gets the new password,
// except one labeled as the current password.
const pwFields = page.locator('input[type=password]:visible');
if ((await pwFields.count()) >= 2 && process.env.PW_NEU) {
  await page.screenshot({ path: `${OUT}/01-password-change.png` });
  const n = await pwFields.count();
  for (let i = 0; i < n; i++) {
    const f = pwFields.nth(i);
    const label =
      ((await f.getAttribute('autocomplete')) ?? '') + ((await f.getAttribute('name')) ?? '');
    await f.fill(/current/i.test(label) ? process.env.PW : process.env.PW_NEU);
  }
  await page.keyboard.press('Enter');
  await settle();
}
await page.screenshot({ path: `${OUT}/02-after-sign-in.png` });
if (authLog.some((l) => /POST \/api\/auth\/login (401|429)/.test(l)) && !page.url().includes('/heute')) {
  console.error('sign-in failed:\n' + authLog.join('\n'));
}

const seeds = [
  '/heute', '/help', '/templates', '/agenten', '/aufsicht', '/geraet-einrichten',
  '/admin-global/overview', '/admin-global/apps', '/admin-global/ai-models',
  '/admin-global/connections', '/admin-global/building-blocks', '/admin-global/workflows',
  '/admin-global/notifications', '/admin-global/operations', '/admin-global/settings',
  '/core-console', '/wissen',
];
const seen = new Set();
const queue = seeds.map((p) => [p, 0]);
const results = [];
const MAX_PAGES = Number(opt['max-pages']);

while (queue.length && results.length < MAX_PAGES) {
  const [path, depth] = queue.shift();
  if (seen.has(path)) continue;
  seen.add(path);
  await page.waitForTimeout(7000); // every full load calls /api/auth (limit 10/min)
  await page.goto(BASE + path).catch(() => {});
  await settle();
  const data = await page.evaluate(() => {
    const text = document.body.innerText;
    const attrs = [...document.querySelectorAll('[title],[placeholder],[aria-label],[alt]')]
      .flatMap((el) => ['title', 'placeholder', 'aria-label', 'alt'].map((a) => el.getAttribute(a)))
      .filter(Boolean);
    const links = [...document.querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href'));
    return { text, attrs, links, url: location.pathname };
  });
  const lines = [
    ...new Set(
      [...data.text.split('\n'), ...data.attrs].map((l) => l.trim()).filter((l) => l.length > 1)
    ),
  ];
  const foreign = lines.filter(isForeign);
  results.push({ path, landed: data.url, lines: lines.length, foreign });
  const shot = String(results.length).padStart(2, '0') + path.replace(/[^a-z0-9]+/gi, '_');
  await page.screenshot({ path: `${OUT}/${shot}.png` });
  if (depth < 2) {
    for (const l of data.links) {
      const clean = l.split('?')[0].split('#')[0];
      if (!seen.has(clean) && !/logout|abmelden|oauth|public|edit$/i.test(clean))
        queue.push([clean, depth + 1]);
    }
  }
}

// A few API answers the browser triggers: does the server answer in the person's language?
const api = {};
for (const [name, path] of [
  ['unknownApp', '/api/apps/does-not-exist'],
  ['unknownHelp', '/api/help/element/does-not-exist'],
  ['unknownRoute', '/api/nothing-here'],
]) {
  api[name] = await page.evaluate(async (p) => {
    const t = localStorage.getItem('morfira-token') ?? localStorage.getItem('token');
    const r = await fetch(p, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
    return `${r.status} ${(await r.text()).slice(0, 300)}`;
  }, path);
}

await browser.close();
const total = results.reduce((s, r) => s + r.foreign.length, 0);
const unique = [...new Set(results.flatMap((r) => r.foreign))];
writeFileSync(
  `${OUT}/result.json`,
  JSON.stringify(
    { base: BASE, lang: LANG, foreignLanguage: FOREIGN, loginText, pages: results.length, foreignLines: total, uniqueForeign: unique, api, consoleErrors, results },
    null,
    1
  )
);
console.log(`lang ${LANG}: pages ${results.length}, lines in ${FOREIGN} ${total} (${unique.length} unique)`);
for (const r of results)
  console.log(`${String(r.foreign.length).padStart(4)}  ${r.path}${r.landed !== r.path ? ' → ' + r.landed : ''}`);
console.log(JSON.stringify(api, null, 1));
