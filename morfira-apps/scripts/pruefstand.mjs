#!/usr/bin/env node
/**
 * The test bench (ADR 0129) — sets the build assistant a task and checks its result.
 *
 * It replaces what happened by hand for twenty-six runs: set the task, find the run,
 * check the result, read the log, write the finding. **It rebuilds nothing** — it only measures.
 *
 * Flow per case: import a throwaway app from the bundle → set secrets → set the task
 * (bound to the app) → check expectations → search patterns in the log → report → delete app.
 *
 * Data questions (ADR 0243): cases with `ziel: "anwender"` ask the user assistant instead of the
 * build assistant; the expectation `antwort` checks what it says. `--gold` first checks the expected figures
 * themselves — it asks no model but runs every `gold_sql` against the throwaway app.
 *
 * Invocation:
 *   node scripts/pruefstand.mjs --fall F4-tmdb-karte
 *   node scripts/pruefstand.mjs --alle --gold          (check expected figures, no LLM)
 *   node scripts/pruefstand.mjs --praefix D --wiederholungen 3 --erzwingen
 *   node scripts/pruefstand.mjs --praefix D --variante gepflegt   (bundle `<name>-gepflegt.json`, where there is one)
 *   node scripts/pruefstand.mjs --alle --wiederholungen 3
 *   node scripts/pruefstand.mjs --alle --modell @openrouter/anthropic/claude-sonnet-5
 *   node scripts/pruefstand.mjs --alle --erzwingen     (run completed cases again too)
 *   node scripts/pruefstand.mjs --praefix FR --ohne-lauf                  (expectations against the starting point)
 *   node scripts/pruefstand.mjs --praefix FR --ohne-lauf --variante soll  (… against the target solution)
 *   node scripts/pruefstand.mjs --fall S1-seitenarten --bedingung ohne-bild   (own state entry for a
 *                                                              condition the test bench does not see, ADR 0500)
 *   node scripts/pruefstand.mjs --alle --stand vorher-e1eec8c2   (code state explicitly; otherwise it asks the
 *                                                              backend, ADR 0492 — regression only against
 *                                                              the same state or an ancestor)
 *
 * Sicht channel (ADR 0481, guide: `pruefstand/sicht/README.md`) — **off by default**:
 *   node scripts/pruefstand.mjs --fall O1-formate-aus-datenmodell --sicht   (photograph + judge after the build)
 *   node scripts/pruefstand.mjs --sicht-nur --app laden,dach                 (existing apps, no build run)
 *   node scripts/pruefstand.mjs --sicht-nur --app laden --trocken            (everything except the model)
 *   node scripts/pruefstand.mjs --sicht-nur --app laden,dach --sicht-fortsetzen <berichte/sicht-…>
 *                                                              (resume an aborted run — the already
 *                                                              paid judgments come from its journal)
 *   node scripts/pruefstand.mjs --sicht-paar <ordner-vorher> <ordner-nachher> (pair comparison, swapped)
 *   node scripts/pruefstand.mjs --sicht-vergleich <a.json> <b.json>          (two Sicht reports, without login)
 *   More: --sicht-laeufe 3 · --sicht-deckel 15 · --sicht-ansichten desktop,tablet · --sicht-pruefliste 2 ·
 *            --sicht-modell <ref> · --sicht-urteile <ordner> (recording for --trocken)
 * Environment: PRUEFSTAND_URL (required — no default, ADR 0500), PRUEFSTAND_USER, PRUEFSTAND_PASS,
 *   PRUEFSTAND_PROVIDER (default `local`),
 *   PRUEFSTAND_SECRET_<KEY> —
 * more conveniently from `pruefstand/.env` (ignored, template: `pruefstand/.env.beispiel`); set
 * environment variables win. **Never on the command line**: that ends up in the shell history.
 */
import {
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  appendFileSync,
} from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
// `ergebnis` here too: if a check throws, it becomes a failed result — until ADR 0243 the
// import was missing, and a ReferenceError took the whole case down with it.
import {
  pruefeErwartung,
  findeMuster,
  trifft,
  ergebnis,
  checkAppAbschnitt,
} from './pruefstand-kern.mjs';
// The browser layer (ADR 0139): it walks the user's path where the API shows only the
// configuration. Separate file because it is the only one that starts a browser.
import { pruefeImBrowser } from './pruefstand-browser.mjs';
// The Sicht channel (ADR 0481): computing core without browser; the photographer is loaded only when it is
// needed (it starts a browser and loads the Blick's measuring building blocks).
import {
  sichtKanal,
  ladePruefliste,
  serverUrteiler,
  aufgezeichneterUrteiler,
  stellvertreterUrteiler,
  journalUrteiler,
  leseJournal,
  leseAufzeichnung,
  sichtAbschnitt,
  paarAbschnitt,
  paarErgebnis,
  paarAnweisungAus,
  vergleicheSicht,
  SICHT_DIR,
  LAEUFE_VORGABE,
  DECKEL_VORGABE,
  ANSICHTEN,
} from './pruefstand-sicht.mjs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
// Memory of the loop and token cap (ADR 0129, corrections ADR 0492): computing, tested.
import {
  verrechne,
  deckelTokens,
  tokensAus,
  SERIE_BIS_ERLEDIGT,
  pruefstandZiel,
  standSchluessel,
  namensFehler,
} from './pruefstand-serie.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));
const WURZEL = resolve(HIER, '..');
const FALL_DIR = join(WURZEL, 'pruefstand/faelle');
const BERICHT_DIR = join(WURZEL, 'pruefstand/berichte');
/** The memory state of the loop: what has already passed how many times in a row (phase 3). */
const STAND_DATEI = join(WURZEL, 'pruefstand/stand.json');

/**
 * Reload credentials from `pruefstand/.env` (ADR 0129).
 *
 * Before, they had to be on the command line — and an API token on the command line ends up in
 * the shell history, in the process list and in every log that records along. A file that
 * `.gitignore` knows is the right place. Already set environment variables win, so that
 * a one-off run can override them.
 */
function ladeEnvDatei() {
  const pfad = join(WURZEL, 'pruefstand/.env');
  if (!existsSync(pfad)) return;
  for (const zeile of readFileSync(pfad, 'utf8').split('\n')) {
    const t = zeile.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 1) continue;
    const name = t.slice(0, i).trim();
    const wert = t
      .slice(i + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (process.env[name] === undefined) process.env[name] = wert;
  }
}
ladeEnvDatei();

// No target without a specification (ADR 0500, G4a): the default was a production instance. Checked in `main()`,
// so that `--sicht-vergleich` (without login, without instance) keeps working without an address.
const ZIEL = pruefstandZiel(process.env);
const BASIS = ZIEL.basis ?? '';
const USER = process.env.PRUEFSTAND_USER ?? 'admin';
const PASS = process.env.PRUEFSTAND_PASS ?? '';
// Login method: `local` = dev login; with local accounts alongside (ADR 0280) the server requires it to be specified.
const PROVIDER = process.env.PRUEFSTAND_PROVIDER ?? 'local';
/**
 * Cap per call of the test bench (E4) — afterwards abort with a report, not in the middle of a run. What is counted
 * is the input, cache reads at a tenth (ADR 0492, `deckelTokens`).
 */
const TOKEN_DECKEL = Number(process.env.PRUEFSTAND_TOKEN_DECKEL ?? 2_000_000);

// Self-signed certificate of the instance: deliberately accepted, this is a tool for the home LAN.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const args = process.argv.slice(2);
const hatFlag = (n) => args.includes(n);
const wert = (n, s) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : s);
/** Starting-point variant (`--variante gepflegt`), ADR 0245. Only letters, digits, hyphen. */
const VARIANTE = (() => {
  const v = wert('--variante', null);
  const fehler = namensFehler('--variante', v);
  if (fehler) {
    console.error(fehler);
    process.exit(2);
  }
  return v;
})();

/**
 * Condition of the run (`--bedingung ohne-bild`), ADR 0500 (G4b): something the test bench does not see
 * — a connection without image, a switch of the instance. Own entry in the state, name in the report.
 */
const BEDINGUNG = (() => {
  const v = wert('--bedingung', null);
  const fehler = namensFehler('--bedingung', v);
  if (fehler) {
    console.error(fehler);
    process.exit(2);
  }
  return v;
})();

/** Check expectations without a model (ADR 0399) — never counts toward the loop's state. */
const OHNE_LAUF = hatFlag('--ohne-lauf');

/**
 * The Sicht channel (ADR 0481). **Off by default** — it costs three model calls per image. On with
 * `--sicht` (after every build case), `--sicht-nur` (existing apps, no build) or `--sicht-paar`.
 * `--trocken` runs everything except the model call: the judgments come from a recording
 * (default: spike V3) or from the stand-in that measures nothing.
 */
const SICHT = (() => {
  const zahlArg = (name, vorgabe) => {
    const v = Number(wert(name, String(vorgabe)));
    if (!Number.isInteger(v) || v < 1) {
      console.error(`${name}: ganze Zahl ≥ 1`);
      process.exit(2);
    }
    return v;
  };
  const ansichten = String(wert('--sicht-ansichten', 'desktop,tablet'))
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
  if (ansichten.length === 0 || ansichten.some((a) => !(a in ANSICHTEN))) {
    console.error(`--sicht-ansichten: ${Object.keys(ANSICHTEN).join(', ')}`);
    process.exit(2);
  }
  const paarIdx = args.indexOf('--sicht-paar');
  return {
    nachBau: hatFlag('--sicht'),
    nur: hatFlag('--sicht-nur'),
    paar: paarIdx >= 0 ? [args[paarIdx + 1], args[paarIdx + 2]] : null,
    trocken: hatFlag('--trocken'),
    urteile: resolve(wert('--sicht-urteile', join(SICHT_DIR, 'aufzeichnung-v3'))),
    version: wert('--sicht-pruefliste', null),
    laeufe: zahlArg('--sicht-laeufe', LAEUFE_VORGABE),
    deckel: zahlArg('--sicht-deckel', DECKEL_VORGABE),
    ansichten,
    modell: wert('--sicht-modell', null),
    fortsetzen: wert('--sicht-fortsetzen', null),
  };
})();

let token = null;
async function api(pfad, opts = {}) {
  const res = await fetch(`${BASIS}${pfad}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const text = await res.text();
  let js = null;
  try {
    js = text ? JSON.parse(text) : null;
  } catch {
    /* no JSON — stays null, the caller sees status and text */
  }
  if (!res.ok) {
    const err = new Error(`${opts.method ?? 'GET'} ${pfad} → ${res.status}: ${text.slice(0, 400)}`);
    err.status = res.status;
    err.body = js;
    // The throttle says when it works again (ADR 0492): `Retry-After`, otherwise `RateLimit-Reset`.
    err.retryAfter = res.headers.get('retry-after') ?? res.headers.get('ratelimit-reset');
    throw err;
  }
  return js?.data ?? js;
}

/**
 * The code state against which this call measures (ADR 0492): `--stand` / `PRUEFSTAND_STAND`, otherwise
 * what the backend says about itself (`/api/session-info` → `codeStand`, older servers `version`).
 * `null` = unknown — then an entry in the state matches only runs whose state was equally unknown.
 */
let CODE_STAND = null;
async function ermittleCodeStand() {
  const fest = wert('--stand', null) ?? process.env.PRUEFSTAND_STAND ?? null;
  if (fest) return fest;
  try {
    const info = await api('/api/session-info');
    if (info?.codeStand && info.codeStand !== 'dev') return info.codeStand;
    if (info?.version && info.version !== 'dev') return info.version;
  } catch {
    /* old server or no information — stays unknown */
  }
  return null;
}

/** Is state `a` an ancestor of `b`? Git in the test bench's repo; unknown commits ⇒ no. */
const vorfahrGemerkt = new Map();
function istVorfahr(a, b) {
  const k = `${a}..${b}`;
  if (!vorfahrGemerkt.has(k)) {
    let ja = false;
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', a, b], { cwd: WURZEL, stdio: 'ignore' });
      ja = true;
    } catch {
      ja = false;
    }
    vorfahrGemerkt.set(k, ja);
  }
  return vorfahrGemerkt.get(k);
}

/**
 * A build order via the stream endpoint — the same path as the UI (`AiAgentChat`).
 *
 * Until 2026-10-25 the test bench called `POST /api/admin/ai-agent/chat`: an answer only at the end of
 * the run. nginx waits at most 180 s on `/api/`. Run 396 needed 168 s, the next more —
 * the test bench got a 504, cleaned up the throwaway app and the agent kept building into the void. The stream
 * sends one event per tool; the wait applies between two events, not to the run.
 * The result is the `done` event (without `done`), an `error` event is thrown.
 */
async function apiStrom(pfad, body) {
  const res = await fetch(`${BASIS}${pfad}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const text = await res.text();
    const err = new Error(`POST ${pfad} → ${res.status}: ${text.slice(0, 400)}`);
    err.status = res.status;
    throw err;
  }
  const decoder = new TextDecoder();
  let puffer = '';
  for await (const stueck of res.body) {
    puffer += decoder.decode(stueck, { stream: true });
    let grenze;
    while ((grenze = puffer.indexOf('\n\n')) >= 0) {
      const block = puffer.slice(0, grenze);
      puffer = puffer.slice(grenze + 2);
      const daten = block
        .split('\n')
        .filter((z) => z.startsWith('data:'))
        .map((z) => z.slice(5).trimStart())
        .join('\n');
      if (!daten) continue;
      const ereignis = JSON.parse(daten);
      if (ereignis.error) throw new Error(`POST ${pfad} → Strom-Fehler: ${ereignis.error}`);
      if (ereignis.done) {
        const { done: _done, ...ergebnis } = ereignis;
        return ergebnis;
      }
    }
  }
  throw new Error(`POST ${pfad} → Strom endete ohne Ergebnis`);
}

/**
 * The records of a case: first the file (`datensaetze`, ADR 0243), then the embedded ones
 * (`records`). The order of the entries is the load order — a reference with a foreign key
 * needs its target first.
 */
function datensaetzeVon(fall) {
  const ausDatei = fall.ausgangslage.datensaetze
    ? JSON.parse(readFileSync(resolve(FALL_DIR, fall.ausgangslage.datensaetze), 'utf8'))
    : [];
  return [...ausDatei, ...(fall.ausgangslage.records ?? [])];
}

/**
 * The starting point of a **variant** (ADR 0245): `--variante gepflegt` takes the bundle `x-gepflegt.json`
 * instead of `x.json`, if it exists. Same questions, same data — so a series measures
 * exactly the difference the variant makes (here: maintained meaning on the schema).
 */
function buendelPfadVon(fall) {
  const pfad = resolve(FALL_DIR, fall.ausgangslage.buendel);
  if (!VARIANTE) return pfad;
  const variante = pfad.replace(/\.json$/, `-${VARIANTE}.json`);
  return existsSync(variante) ? variante : pfad;
}

/**
 * The workflows that already existed before the case — per throwaway app. Workflows belong to no app: if
 * the assistant creates one (case WF1), it is attached via its steps to the throwaway app and holds it
 * on deletion (409). Only what the app holds **and** was not there before is cleaned up —
 * never a workflow that someone else creates on the instance on the side.
 */
const workflowsVorher = new Map();

/** Throwaway app from the bundle, secrets, records — the starting point of every case. */
async function legeAusgangslageAn(fall, marke, buendel) {
  const vorher = new Set((await api('/api/admin/workflows')).map((w) => w.id));
  buendel.application = {
    ...buendel.application,
    name: `⏱ Prüfstand ${marke}`,
    slug: `pruefstand-${marke}`.toLowerCase().slice(0, 90),
  };
  const importiert = await api('/api/admin/apps/import', {
    method: 'POST',
    body: JSON.stringify(buendel),
  });
  const appId = importiert.appId ?? importiert.id;
  if (!appId) throw new Error(`Import lieferte keine appId: ${JSON.stringify(importiert)}`);
  workflowsVorher.set(appId, vorher);
  try {
    for (const key of fall.ausgangslage.secrets ?? []) {
      const wert = process.env[`PRUEFSTAND_SECRET_${key}`];
      if (!wert)
        throw new Error(
          `Geheimnis "${key}" fehlt: PRUEFSTAND_SECRET_${key} setzen. Ohne es misst der Lauf die Instanz, nicht den Assistenten.`
        );
      await api(`/api/admin/apps/${appId}/secrets`, {
        method: 'POST',
        body: JSON.stringify({ key, value: wert }),
      });
    }
    for (const satz of datensaetzeVon(fall)) {
      // Via the application's import path, not via SQL: it creates keys and schema the way
      // the application reads them later.
      await api(`/api/admin/apps/${appId}/records/import`, {
        method: 'POST',
        body: JSON.stringify({
          collection: satz.collection,
          format: 'json',
          content: JSON.stringify(satz.zeilen),
          keyField: satz.keyField,
          mode: 'upsert',
        }),
      });
    }
  } catch (err) {
    await raeumeAuf(appId);
    throw err;
  }
  return { appId, importiert };
}

/** Recursively collects what is under `schluessel` (number, digit text or list of them). */
function sammleKennungen(wert, schluessel, ziel = new Set()) {
  if (Array.isArray(wert)) {
    for (const x of wert) sammleKennungen(x, schluessel, ziel);
  } else if (wert && typeof wert === 'object') {
    for (const [k, v] of Object.entries(wert)) {
      if (schluessel.includes(k)) {
        for (const x of Array.isArray(v) ? v : [v]) {
          if (/^[0-9]+$/.test(String(x ?? ''))) ziel.add(Number(x));
        }
      } else {
        sammleKennungen(v, schluessel, ziel);
      }
    }
  }
  return ziel;
}

/**
 * The workflows that the run created **for this app**: new since the import **and** either embedded by
 * an element of the app or with a step that targets it. Workflows belong to no
 * app — only this way does a workflow that someone creates on the instance on the side stay untouched.
 */
async function eigeneWorkflows(appId) {
  const vorher = workflowsVorher.get(appId);
  if (!vorher) return [];
  const neu = (await api('/api/admin/workflows')).filter((w) => !vorher.has(w.id));
  if (neu.length === 0) return [];
  const buendel = await api(`/api/admin/apps/${appId}/export`).catch(() => null);
  const eingebunden = sammleKennungen(buendel, ['workflowId', 'workflowIds']);
  const eigene = [];
  for (const w of neu) {
    if (eingebunden.has(w.id)) {
      eigene.push(w.id);
      continue;
    }
    const voll = await api(`/api/admin/workflows/${w.id}`).catch(() => null);
    if (sammleKennungen(voll?.config, ['targetAppId']).has(appId)) eigene.push(w.id);
  }
  return eigene;
}

async function raeumeAuf(appId) {
  const loeschen = (frei = false) =>
    api(`/api/admin/apps/${appId}${frei ? '?foreignQueries=orphan' : ''}`, { method: 'DELETE' });
  // First the run's workflows: a workflow that does not hold the app would otherwise stay active and
  // be left orphaned (WF1, second run). “Löschen” (delete) deactivates it — there is no real delete path.
  const eigene = await eigeneWorkflows(appId).catch((e) => {
    console.error(`  ! Workflows der Wegwerf-App ${appId} nicht ermittelt: ${e.message}`);
    return [];
  });
  for (const id of eigene) {
    await api(`/api/admin/workflows/${id}`, { method: 'DELETE' }).catch((e) =>
      console.error(`  ! Workflow ${id} nicht deaktiviert: ${e.message}`)
    );
  }
  await loeschen()
    .catch(async (e) => {
      // If the app holds only what the run created itself, it goes with `orphan` — the
      // deactivated workflow would otherwise remain as a reference.
      const d = e.body?.details;
      const haelt = d?.foreignUsages ?? [];
      const nurEigene =
        e.status === 409 &&
        (d?.foreignQueries ?? []).length === 0 &&
        haelt.length > 0 &&
        haelt.every((u) => u.objectType === 'workflow' && eigene.includes(u.objectId));
      if (!nurEigene) throw e;
      return loeschen(true);
    })
    .catch((e) => {
      console.error(`  ! Wegwerf-App ${appId} nicht gelöscht: ${e.message}`);
      // Locked or to-be-retained data holds an app (ADR 0320) — for instance when a case
      // has invoices locked. Only the operator can release that, never the API (ADR 0322).
      if (e.status === 409)
        console.error(
          `    Aufbewahrung lösen: scripts/aufbewahrung-aufheben.sh <kürzel der App ${appId}> --grund "Prüfstand-Wegwerf-App", dann erneut löschen.`
        );
    });
}

/**
 * Asks the **user assistant** (ADR 0243) and maps its answer to the form of a run,
 * so that the same expectations and patterns apply. Since ADR 0253 every question is an `ai_run` — the
 * rollback needs the identifier; but the tools appear only as evidence in the answer (`calls`:
 * view read or action executed), because the user's run log holds no
 * wording. The evidence is therefore the log.
 */
async function frageAnwender(messages, appId) {
  const r = await api(`/api/apps/${appId}/assistant/chat`, {
    method: 'POST',
    body: JSON.stringify({ messages }),
  });
  const calls = r.calls ?? [];
  return {
    id: r.runId ?? null,
    model: 'anwender-assistent',
    iterations: r.iterations,
    budget: '?',
    stopReason: r.stopReason ?? (r.budgetExhausted ? 'max_iterations' : null),
    failedCallCount: calls.filter((c) => c.error).length,
    toolCalls: calls.map((c) => ({
      name: c.name,
      // Grouped (ADR 0429): the evidence names the number of groups — the expectation `aufruf … mit`
      // recognizes from that that it was computed and not loaded.
      input: c.view
        ? { view: c.view, ...(c.groups != null ? { groups: c.groups } : {}) }
        : c.action
          ? { action: c.action }
          : {},
      ok: !c.error,
      ...(c.error ? { error: c.error } : {}),
      result:
        c.name === 'run_action'
          ? c.confirmationRequired
            ? 'wartet auf Zustimmung'
            : (c.status ?? '?')
          : `${c.rows ?? '?'} Zeilen${c.total != null ? `, gesamt ${c.total}` : ''}${
              c.groups != null ? `, ${c.groups} Gruppen` : ''
            }`,
    })),
    inputTokens: r.usage?.inputTokens ?? 0,
    outputTokens: r.usage?.outputTokens ?? 0,
    usage: r.usage ?? null,
    reply: r.reply ?? '',
  };
}

/** The judge of the Sicht channel: the model via the server — or none in a dry run. */
function sichtUrteiler(appId) {
  if (SICHT.trocken) return aufgezeichneterUrteiler(leseAufzeichnung(SICHT.urteile));
  return serverUrteiler(api, { modell: SICHT.modell, appId });
}

/** The protection query (E4): would an image go out? Calls no model. */
const sichtStatus = (appId) =>
  api(
    `/api/admin/pruefstand/sicht?${new URLSearchParams({
      ...(appId ? { appId: String(appId) } : {}),
      ...(SICHT.modell ? { model: SICHT.modell } : {}),
    })}`
  );

/** One pass of the Sicht channel over an app: photos, metrics, linter, geometry, judgments. */
async function sichtFuerApp({ appId, name }, ordner, urteiler = sichtUrteiler(appId)) {
  const { oeffneFotograf, ladeLinter } = await import('./pruefstand-sicht-browser.mjs');
  const pruefliste = ladePruefliste(SICHT.version ?? undefined);
  const fotograf = await oeffneFotograf({ basis: BASIS, token, ordner });
  try {
    return await sichtKanal({
      an: true,
      appName: name,
      pruefliste,
      laeufe: SICHT.laeufe,
      deckel: SICHT.deckel,
      ansichten: SICHT.ansichten,
      holeBuendel: () => api(`/api/admin/apps/${appId}/export`),
      fotograf: (auftrag) => fotograf.fotografiere(auftrag),
      urteiler,
      status: () => sichtStatus(appId),
      collectDesignProblems: await ladeLinter(),
    });
  } finally {
    await fotograf.schliesse();
  }
}

const zeitstempel = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/**
 * Warm up the Blick before the first build run (ADR 0500, follow-up G4c). The first Blick after a
 * cold start (service or UI freshly started) ran into the backend's time limit and counted
 * as a failed attempt of the assistant (M2a, run 887). Once per call, as the logged-in admin, without
 * a model; at most three attempts — if all fail, the test bench says so and measures anyway.
 */
let blickAngewaermt = false;
async function waermeBlickAn(appId, slug) {
  if (blickAngewaermt || !slug) return;
  blickAngewaermt = true;
  for (let versuch = 1; versuch <= 3; versuch++) {
    try {
      const r = await api('/api/admin/pruefstand/blick', {
        method: 'POST',
        body: JSON.stringify({ appId, page: slug }),
      });
      console.error(
        r?.available
          ? `  (Blick angewärmt im ${versuch}. Versuch, ${r.ms} ms)`
          : '  (Blick nicht zugeschaltet — nichts anzuwärmen)'
      );
      return;
    } catch (err) {
      // An older backend does not know the path — then the old behavior stays.
      if (err.status === 404) return;
      if (versuch === 3) {
        console.error(
          `  ! Blick nach drei Versuchen nicht erreichbar (${String(err.message).slice(0, 160)}) — ` +
            'der erste look_at_page eines Laufs kann ins Leere gehen.'
        );
      }
    }
  }
}

async function fuehreFallAus(fall, nr, modell) {
  const buendelPfad = buendelPfadVon(fall);
  const buendel = JSON.parse(readFileSync(buendelPfad, 'utf8'));
  // Every pass gets its own app: a case must never see what another left behind.
  const marke = `${fall.id}-${Date.now()}-${nr}`;

  let appId = null;
  try {
    let importiert;
    ({ appId, importiert } = await legeAusgangslageAn(fall, marke, buendel));
    if (!OHNE_LAUF && fall.ziel !== 'anwender') {
      await waermeBlickAn(appId, fall.context?.pageSlug ?? buendel.pages?.[0]?.slug);
    }

    const begonnen = Date.now();
    let lauf;
    /** All runs of the case — the rollback (ADR 0252) cleans up each of them. */
    const laeufe = [];
    /** Usage per question with cache share (ADR 0492) — the run log knows only the sum. */
    const verbrauch = [];
    /** Result of the confirmation round, if the case demands one. */
    let bestaetigung = null;
    let frage;
    if (fall.ziel === 'anwender') {
      frage = async (messages) => {
        const l = await frageAnwender(messages, appId);
        if (l.id != null) laeufe.push(l.id);
        if (l.usage) verbrauch.push(tokensAus(l.usage));
        return { antwort: { reply: l.reply }, lauf: l };
      };
    } else {
      frage = async (messages) => {
        const antwort = await apiStrom('/api/admin/ai-agent/chat/stream', {
          appId,
          messages,
          ...(fall.context ? { context: fall.context } : {}),
          // Without a specification the instance's function default applies — so a run measures what the
          // users actually use.
          ...(modell ? { model: modell } : {}),
          // The boundary on which everything rests (spike V6): the run may touch only this app.
          lockToApp: true,
        });
        laeufe.push(antwort.runId);
        if (antwort.usage) verbrauch.push(tokensAus(antwort.usage));
        return { antwort, lauf: await api(`/api/admin/ai-runs/${antwort.runId}`) };
      };
    }
    // `--ohne-lauf` (ADR 0399): no model — the expectations run against the starting point. Against the
    // starting bundle they must fail (otherwise they check nothing), against the target variant they must hold.
    const erste = OHNE_LAUF
      ? { antwort: { reply: '' }, lauf: { id: null, toolCalls: [], iterations: 0, reply: '' } }
      : await frage([{ role: 'user', content: fall.aufgabe }]);
    lauf = erste.lauf;
    if (fall.bestaetigen) {
      // Like a person (ADR 0169/0252): type the code from the server's request and send it.
      const bitte = /(LÖSCHEN|AUSFÜHREN) ([0-9A-F]{6})/.exec(erste.antwort.reply ?? '');
      if (!bitte) {
        bestaetigung = ergebnis(false, 'die Antwort bittet um keine Zustimmung', {
          art: 'bestaetigung',
        });
      } else {
        const zweite = await frage([
          { role: 'user', content: fall.aufgabe },
          { role: 'assistant', content: erste.antwort.reply },
          { role: 'user', content: `${bitte[1]} ${bitte[2]}` },
        ]);
        // One case, two runs: tools and usage count together, the answer is the second.
        lauf = {
          ...zweite.lauf,
          iterations: (erste.lauf.iterations ?? 0) + (zweite.lauf.iterations ?? 0),
          failedCallCount: (erste.lauf.failedCallCount ?? 0) + (zweite.lauf.failedCallCount ?? 0),
          inputTokens: (erste.lauf.inputTokens ?? 0) + (zweite.lauf.inputTokens ?? 0),
          outputTokens: (erste.lauf.outputTokens ?? 0) + (zweite.lauf.outputTokens ?? 0),
          toolCalls: [...erste.lauf.toolCalls, ...zweite.lauf.toolCalls],
        };
        bestaetigung = ergebnis(
          true,
          `um Zustimmung gebeten, mit ${bitte[1]} ${bitte[2]} bestätigt`,
          {
            art: 'bestaetigung',
          }
        );
      }
    }
    const dauerMs = Date.now() - begonnen;

    const seiten = await api(`/api/admin/apps/${appId}/pages`).catch(() => null);
    const slug = fall.context?.pageSlug ?? buendel.pages?.[0]?.slug;
    const seite = await api(`/api/apps/${appId}/pages/${slug}`);
    const connectoren = await api(`/api/admin/apps/${appId}/http-connectors`).catch(() => []);
    const connectorNachName = new Map((connectoren ?? []).map((c) => [c.name, c.id]));

    const ctx = { seite, lauf, appId, connectorNachName, seiten, api, laeufe, ziel: fall.ziel };
    const pruefungen = bestaetigung ? [bestaetigung] : [];
    for (const e of fall.erwartung) {
      try {
        if (e.art === 'browser') {
          mkdirSync(BERICHT_DIR, { recursive: true });
          pruefungen.push(
            await pruefeImBrowser(e, {
              basis: BASIS,
              token,
              appSlug: importiert.slug ?? buendel.application.slug,
              bildPfad: join(BERICHT_DIR, `${marke}-${e.seite}.png`),
            })
          );
        } else {
          pruefungen.push(await pruefeErwartung(e, ctx));
        }
      } catch (err) {
        pruefungen.push(ergebnis(false, `Prüfung selbst gescheitert: ${err.message}`, e));
      }
    }

    // The Sicht channel (ADR 0481): look at the built app as long as it exists — **beside** the
    // function points, never computed into them. If it fails, the case remains what it was.
    let sicht = null;
    if (SICHT.nachBau) {
      try {
        sicht = await sichtFuerApp(
          { appId, name: `${fall.id} #${nr}` },
          join(BERICHT_DIR, `sicht-${marke}`)
        );
      } catch (err) {
        sicht = { an: true, fehler: String(err.message ?? err).slice(0, 300) };
      }
    }

    // A known product deficiency does not tip the case — but if it is suddenly met,
    // it was fixed and the marker should be removed (L14).
    const echteFehler = pruefungen.filter((p) => !p.erfuellt && !p.bekannterMangel);
    const behoben = pruefungen.filter((p) => p.erfuellt && p.bekannterMangel);

    return {
      fall: fall.id,
      ziel: fall.ziel ?? 'bau',
      deckt: fall.deckt ?? [],
      durchgang: nr,
      bestanden: echteFehler.length === 0,
      runId: lauf.id,
      ...(laeufe.length > 1 ? { laeufe } : {}),
      modell: lauf.model,
      schritte: lauf.iterations,
      budget: lauf.budget,
      stopReason: lauf.stopReason,
      tokens: verbrauch.length
        ? verbrauch.reduce(
            (s, t) => ({
              ein: s.ein + t.ein,
              aus: s.aus + t.aus,
              cacheGelesen: s.cacheGelesen + t.cacheGelesen,
              cacheGeschrieben: s.cacheGeschrieben + t.cacheGeschrieben,
            }),
            { ein: 0, aus: 0, cacheGelesen: 0, cacheGeschrieben: 0 }
          )
        : { ein: lauf.inputTokens, aus: lauf.outputTokens },
      dauerMs,
      werkzeuge: lauf.toolCalls.map((c) => c.name),
      // Take the complete log along (ADR 0129, finding on first use):
      // `app.ai_run.app_id` hangs on the app via ON DELETE CASCADE — with the throwaway app
      // the test bench deletes **its own runs**. Runs 30–33 were gone within minutes this way, and
      // with them every follow-up analysis. The report must itself carry what it claims.
      protokoll: lauf.toolCalls,
      pruefungen,
      behobeneMaengel: behoben.map((p) => p.bekannterMangel),
      muster: findeMuster(lauf),
      // For data questions the answer is the result — it must stand in full in the report.
      antwort: (lauf.reply ?? '').slice(
        0,
        fall.ziel === 'anwender' || istDatenfrage(fall) ? 4000 : 500
      ),
      appId,
      ...(sicht ? { sicht } : {}),
    };
  } finally {
    if (appId) await raeumeAuf(appId);
  }
}

const istDatenfrage = (fall) => fall.erwartung.some((e) => e.art === 'antwort');

/**
 * `--gold` (ADR 0243): are the expected figures right? Every `gold_sql` runs reading via the DB console
 * against the throwaway app; the first value of the first row must hit the expected figure or the first expected
 * term. **No model is asked.** The generator computes the same figures in JS — two
 * independent ways; if they differ, one is wrong, and the measurement waits until it is clear which.
 */
async function pruefeGold(fall) {
  const gold = fall.erwartung.filter((e) => e.art === 'antwort' && e.gold_sql);
  if (gold.length === 0) return { fall: fall.id, ok: true, text: 'keine gold_sql' };
  const buendel = JSON.parse(readFileSync(buendelPfadVon(fall), 'utf8'));
  const { appId } = await legeAusgangslageAn(fall, `${fall.id}-gold-${Date.now()}`, buendel);
  try {
    const abweichungen = [];
    for (const e of gold) {
      const out = await api('/api/admin/db-console/query', {
        method: 'POST',
        body: JSON.stringify({ appId, query: e.gold_sql, limit: 5 }),
      });
      const zeile = out.rows?.[0] ?? {};
      const wert = Object.values(zeile)[0];
      if (e.zahl !== undefined) {
        if (!trifft(Number(wert), e.zahl, 0.000001))
          abweichungen.push(`gold_sql liefert ${wert}, Soll ist ${e.zahl}`);
      } else if (e.enthaelt?.length) {
        if (
          !String(wert ?? '')
            .toLowerCase()
            .includes(e.enthaelt[0].toLowerCase())
        )
          abweichungen.push(`gold_sql liefert „${wert}", Soll ist „${e.enthaelt[0]}"`);
      }
    }
    return {
      fall: fall.id,
      ok: abweichungen.length === 0,
      text: abweichungen.join('; ') || `${gold.length} Soll-Wert(e) bestätigt`,
    };
  } finally {
    await raeumeAuf(appId);
  }
}

/**
 * The model under which this call will run — determined **before** the first run.
 *
 * Without that the abort rule never applied: the state was written under the actual model
 * (`anthropic/claude-sonnet-5`, from the log), looked up under `default`. The keys
 * never met, and a case that passed three times ran again the fourth time — exactly what
 * the rule was meant to prevent.
 *
 * The connection prefix is dropped (`@openrouter/anthropic/…` → `anthropic/…`): the log
 * writes the resolved model, the setting the reference. What is compared is what ran.
 */
const ohnePraefix = (m) => String(m ?? '').replace(/^@[^/]+\//, '') || 'default';

async function aktivesModell(explizit) {
  if (explizit) return ohnePraefix(explizit);
  try {
    const fm = await api('/api/admin/ai/function-models');
    if (fm?.functions?.agent) return ohnePraefix(fm.functions.agent);
  } catch {
    /* not queryable — then the default key stays */
  }
  try {
    const dm = await api('/api/admin/ai/default-model');
    if (dm?.model) return ohnePraefix(dm.model);
  } catch {
    /* likewise */
  }
  return 'default';
}

/**
 * The state across runs (phase 3, L7/L8).
 *
 * Without it the loop has no memory: it can neither recognize that a case **again**
 * fails (regression) nor that it is finished (abort). Both need history, and
 * it fits in a small file next to the cases.
 */
function ladeStand() {
  if (!existsSync(STAND_DATEI)) return {};
  try {
    return JSON.parse(readFileSync(STAND_DATEI, 'utf8'));
  } catch {
    return {};
  }
}

function schreibeStand(stand) {
  mkdirSync(dirname(STAND_DATEI), { recursive: true });
  writeFileSync(STAND_DATEI, JSON.stringify(stand, null, 2) + '\n');
}

// `verrechne` is in `pruefstand-serie.mjs` (ADR 0492: with the code state).

function bericht(laeufe) {
  const z = [];
  z.push(
    `# Prüfstand — ${new Date().toISOString().slice(0, 16).replace('T', ' ')}${VARIANTE ? ` · Variante „${VARIANTE}"` : ''}${BEDINGUNG ? ` · Bedingung „${BEDINGUNG}"` : ''} · Ziel ${BASIS}`,
    ''
  );
  const tokens = laeufe.reduce((s, l) => s + (l.tokens?.ein ?? 0), 0);
  const ausCache = laeufe.reduce((s, l) => s + (l.tokens?.cacheGelesen ?? 0), 0);
  const bestanden = laeufe.filter((l) => l.bestanden).length;
  const regressionen = laeufe.filter((l) => l.regression);
  z.push(
    `**${bestanden}/${laeufe.length} bestanden** · ${tokens.toLocaleString('de-DE')} Eingabe-Tokens` +
      (ausCache ? ` (davon ${ausCache.toLocaleString('de-DE')} aus dem Cache gelesen)` : '') +
      ` · Code-Stand ${CODE_STAND ?? 'unbekannt'}`,
    ''
  );
  if (regressionen.length > 0) {
    // A regression stands at the very top: it is the only message that means a
    // fix broke another.
    z.push(
      `> ⚠️ **${regressionen.length} Regression(en):** ${regressionen.map((l) => l.fall).join(', ')} — diese Fälle haben früher bestanden.`,
      ''
    );
  }
  z.push('| Fall | # | Modell | Schritte | Ende | Ergebnis |', '|---|---|---|---|---|---|');
  for (const l of laeufe) {
    z.push(
      `| ${l.fall} | ${l.durchgang} | ${l.modell ?? '?'} | ${l.schritte}/${l.budget} | ${l.stopReason ?? 'regulär'} | ${l.bestanden ? `✅ (${l.serie ?? 1}× in Folge)` : l.regression ? '⚠️ REGRESSION' : '❌'} |`
    );
  }
  z.push(...datenfragenAuswertung(laeufe));
  z.push(...sichtUebersicht(laeufe));
  for (const l of laeufe) {
    z.push('', `## ${l.fall} — Durchgang ${l.durchgang} (Lauf ${l.runId})`, '');
    z.push(`Werkzeuge: \`${l.werkzeuge.join('` → `')}\``, '');
    z.push(...checkAppAbschnitt(l.protokoll));
    const misslungen = (l.protokoll ?? []).filter((c) => c.ok === false);
    if (misslungen.length > 0) {
      z.push('', '<details><summary>Gescheiterte Aufrufe im Wortlaut</summary>', '');
      for (const c of misslungen) {
        z.push(`- \`${c.name}\` ← \`${JSON.stringify(c.input).slice(0, 200)}\``);
        z.push(`  → ${c.error}`);
      }
      z.push('', '</details>', '');
    }
    for (const p of l.pruefungen) {
      const zeichen = p.erfuellt ? '✅' : p.bekannterMangel ? '⚠️' : '❌';
      z.push(
        `- ${zeichen} **${p.art}** — ${p.text}${p.bekannterMangel ? ` _(${p.bekannterMangel})_` : ''}`
      );
    }
    if (l.behobeneMaengel.length > 0) {
      z.push(
        '',
        `**Behoben?** Diese Erwartungen galten als bekannter Mangel und sind jetzt erfüllt — Markierung entfernen:`
      );
      for (const b of l.behobeneMaengel) z.push(`- ${b}`);
    }
    if (l.muster.length > 0) {
      z.push('', '**Muster im Protokoll:**');
      for (const m of l.muster) z.push(`- _${m.art}_: ${m.text}`);
    }
    if (l.pruefungen.some((p) => p.art === 'antwort')) {
      z.push(
        '',
        '<details><summary>Antwort im Wortlaut</summary>',
        '',
        l.antwort,
        '',
        '</details>'
      );
    } else {
      z.push('', `**Antwort:** ${l.antwort.split('\n')[0]}`);
    }
    if (l.sicht?.fehler) z.push('', `**Sicht:** gescheitert — ${l.sicht.fehler}`);
    else if (l.sicht) z.push(...sichtAbschnitt(l.sicht, '###'));
  }
  return z.join('\n') + '\n';
}

/**
 * The Sicht of the cases **beside** their function points (ADR 0481): one row per pass. “bestanden” (passed)
 * is decided by the expectations alone; the Sicht value measures something else and is never computed in.
 */
function sichtUebersicht(laeufe) {
  const mit = laeufe.filter((l) => l.sicht?.zusammenfassung);
  if (mit.length === 0) return [];
  const z = [
    '',
    '## Sicht neben den Funktionspunkten',
    '',
    '| Fall | # | Funktion | Sicht desktop | Sicht tablet | Linter | Geometrie | Aufrufe |',
    '|---|---|---|---|---|---|---|---|',
  ];
  const pz = (w) => (w?.sichtWert == null ? '—' : `${w.sichtWert.toLocaleString('de-DE')} %`);
  for (const l of mit) {
    const s = l.sicht;
    z.push(
      `| ${l.fall} | ${l.durchgang} | ${l.bestanden ? '✅' : '❌'} | ${pz(s.zusammenfassung.jeAnsicht.desktop)} | ${pz(s.zusammenfassung.jeAnsicht.tablet)} | ${s.linter?.gesamt ?? '—'} | ${s.geometrie.kern} | ${s.aufrufe} |`
    );
  }
  return z;
}

/** `--sicht-nur`: the Sicht channel over existing apps, without a build run (baseline, ADR 0481). */
async function sichtNur() {
  const gewuenscht = String(wert('--app', ''))
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);
  if (gewuenscht.length === 0) {
    console.error('--sicht-nur braucht --app <kürzel>[,<kürzel>…] (oder Kennungen)');
    process.exit(2);
  }
  const apps = await api('/api/admin/apps');
  // Resuming (ADR 0499 F3): the same folder, the same journal, the same report name.
  const fortsetzen = SICHT.fortsetzen ? resolve(SICHT.fortsetzen) : null;
  if (fortsetzen && !/^sicht-[0-9-]+$/.test(basename(fortsetzen))) {
    console.error('--sicht-fortsetzen <berichte/sicht-<zeit>> — der Ordner eines früheren Laufs');
    process.exit(2);
  }
  const zeit = fortsetzen ? basename(fortsetzen).slice('sicht-'.length) : zeitstempel();
  const ordner = fortsetzen ?? join(BERICHT_DIR, `sicht-${zeit}`);
  mkdirSync(ordner, { recursive: true });
  // The journal: every answer of the model, written immediately — an abort loses no paid one.
  const journalPfad = join(ordner, 'urteile.jsonl');
  const journal = existsSync(journalPfad)
    ? leseJournal(readFileSync(journalPfad, 'utf8'))
    : { eintraege: [], kaputt: 0 };
  if (fortsetzen) {
    console.log(
      `↻ Fortsetzen: ${journal.eintraege.length} Urteile im Journal` +
        (journal.kaputt ? ` (${journal.kaputt} unlesbare Zeile(n) übersprungen)` : '')
    );
  }
  const mitJournal = (appId) =>
    SICHT.trocken
      ? sichtUrteiler(appId)
      : journalUrteiler(sichtUrteiler(appId), {
          eintraege: journal.eintraege,
          modellWahl: SICHT.modell ?? null,
          schreibe: (e) => appendFileSync(journalPfad, JSON.stringify(e) + '\n'),
        });
  const pfad = join(
    BERICHT_DIR,
    `${zeit}-sicht-${gewuenscht.join('-')}${SICHT.trocken ? '-trocken' : ''}.md`
  );
  const ergebnisse = [];
  let abgebrochen = null;
  /** Report and raw data — after each app as an interim state, complete at the end (ADR 0499 F3). */
  const schreibeBericht = (fertig) => {
    const kopf = [
      `# Prüfstand — Sicht ${zeit.slice(0, 16)}${SICHT.trocken ? ' · **Trockenlauf** (kein Modellaufruf)' : ''}`,
      '',
      ...(fertig
        ? []
        : [
            `> **Zwischenstand:** ${ergebnisse.length} von ${gewuenscht.length} App(s) — der Lauf ist noch nicht fertig oder wurde abgebrochen (fortsetzen: \`--sicht-fortsetzen ${ordner}\`).`,
            '',
          ]),
      `${ergebnisse.length} App(s) · ${ergebnisse.reduce((n, s) => n + s.zusammenfassung.fotos, 0)} Fotos · ` +
        `${ergebnisse.reduce((n, s) => n + s.aufrufe, 0)} Modellaufrufe · ${Math.round(ergebnisse.reduce((n, s) => n + s.dauerMs, 0) / 1000)} s`,
    ];
    writeFileSync(
      pfad,
      [...kopf, ...ergebnisse.flatMap((s) => sichtAbschnitt(s))].join('\n') + '\n'
    );
    writeFileSync(pfad.replace(/\.md$/, '.json'), JSON.stringify(ergebnisse, null, 1) + '\n');
  };
  for (const w of gewuenscht) {
    const app = apps.find((a) => a.slug === w || String(a.id) === w);
    if (!app) {
      console.error(`App „${w}“ gibt es nicht.`);
      process.exit(2);
    }
    process.stdout.write(`👁 ${app.slug} … `);
    const s = await sichtFuerApp(
      { appId: app.id, name: `${app.name} (/${app.slug})` },
      join(ordner, app.slug),
      mitJournal(app.id)
    );
    const w2 = s.zusammenfassung.jeAnsicht;
    if (s.urteileAbgebrochen) abgebrochen = s.urteileAbgebrochen;
    console.log(
      `${s.zusammenfassung.fotos} Fotos · Sicht ${Object.entries(w2)
        .map(([a, x]) => `${a} ${x.sichtWert ?? '—'}`)
        .join(
          ' / '
        )} · Linter ${s.linter?.gesamt ?? '—'} · Geometrie ${s.geometrie.kern} · ${s.aufrufe} Aufrufe · ${Math.round(s.dauerMs / 1000)} s`
    );
    if (s.urteileAbgebrochen) {
      console.error(`\n⚠️  Bild-Urteile abgebrochen: ${s.urteileAbgebrochen}`);
    }
    if (s.zusammenfassung.ausgabegrenze) {
      console.error(
        `⚠️  ${s.zusammenfassung.ausgabegrenze} Antwort(en) an der Ausgabegrenze unvollständig`
      );
    }
    ergebnisse.push(s);
    schreibeBericht(false);
    // An abort hits every further app the same way (approval, image rule) — do not keep photographing.
    if (abgebrochen) break;
  }
  schreibeBericht(!abgebrochen && ergebnisse.length === gewuenscht.length);
  console.log(`\nBericht: ${pfad}\nFotos:   ${ordner}\nJournal: ${journalPfad}`);
  // Loud, not silent (ADR 0492): an aborted channel is a failed call.
  if (abgebrochen) process.exit(1);
}

/**
 * `--sicht-paar <vorher> <nachher>`: pair comparison of identically named images from two folders (condition 2 from
 * spike V3). Each pair twice, the order swapped; a judgment counts only if it withstands the
 * swap.
 */
async function sichtPaar() {
  const [a, b] = SICHT.paar ?? [];
  if (!a || !b || !existsSync(a) || !existsSync(b)) {
    console.error('--sicht-paar <ordner-vorher> <ordner-nachher> — beide Ordner müssen bestehen');
    process.exit(2);
  }
  const art = (f) => (/\.png$/i.test(f) ? 'image/png' : /\.jpe?g$/i.test(f) ? 'image/jpeg' : null);
  const namen = readdirSync(a)
    .filter((f) => art(f) && existsSync(join(b, f)))
    .sort();
  if (namen.length === 0) {
    console.error('Keine gleichnamigen Bilder (png/jpg) in beiden Ordnern.');
    process.exit(2);
  }
  const pruefliste = ladePruefliste(SICHT.version ?? undefined);
  const urteiler = SICHT.trocken
    ? stellvertreterUrteiler()
    : serverUrteiler(api, { modell: SICHT.modell });
  if (urteiler.sendetBilder) {
    const status = await sichtStatus(null);
    if (!status?.bilderErlaubt) {
      console.error(`Bild-Urteile ausgesetzt: ${status?.grund ?? 'Schutzabfrage ohne Antwort'}`);
      process.exit(1);
    }
  }
  const anweisung = paarAnweisungAus(pruefliste);
  const paare = [];
  let aufrufe = 0;
  let abgebrochen = null;
  for (const name of namen) {
    const erstes = { bytes: readFileSync(join(a, name)), mediaType: art(name) };
    const zweites = { bytes: readFileSync(join(b, name)), mediaType: art(name) };
    const frage = async (bilder) => {
      if (abgebrochen) return null;
      try {
        const r = await urteiler.paar({ bilder, anweisung, pruefliste });
        if (r.quelle === 'modell') aufrufe++;
        // With the specification “Ausgabegrenze” (output limit) (ADR 0492/0496) — `paarErgebnis` does not count such an answer.
        return { text: r.text, ausgabegrenze: r.ausgabegrenze === true };
      } catch (err) {
        console.error(`  ! ${name}: ${err.message}`);
        if (err.abbruch) abgebrochen = err.message;
        return null;
      }
    };
    const t1 = await frage([erstes, zweites]);
    const t2 = await frage([zweites, erstes]);
    if (abgebrochen) break;
    const e = paarErgebnis(t1, t2);
    console.log(
      `⇄ ${name}: ${e.ergebnis} (${e.urteile.map((u) => u ?? 'n. b.').join(' / ')})` +
        (e.ausgabegrenze ? ` — ${e.ausgabegrenze}× an der Ausgabegrenze` : '') +
        (e.kurz?.[0] ? ` — ${e.kurz[0]}` : '')
    );
    paare.push({ name, ...e });
  }
  if (abgebrochen) console.error(`\n⚠️  Paarvergleich abgebrochen: ${abgebrochen}`);
  mkdirSync(BERICHT_DIR, { recursive: true });
  const pfad = join(
    BERICHT_DIR,
    `${zeitstempel()}-sicht-paar${SICHT.trocken ? '-trocken' : ''}.md`
  );
  const kopf = [
    `# Prüfstand — Paarvergleich (Prüfliste v${pruefliste.version})${SICHT.trocken ? ' · **Trockenlauf**' : ''}`,
    '',
    `erstes = \`${a}\` · zweites = \`${b}\` · ${paare.length} Paare · ${aufrufe} Modellaufrufe · Urteiler **${urteiler.art}**` +
      (urteiler.art === 'stellvertreter' ? ' — **misst nichts**' : ''),
  ];
  if (abgebrochen)
    kopf.push('', `> ⚠️ **Abgebrochen** (der Fehler träfe jedes weitere Paar): ${abgebrochen}`);
  writeFileSync(pfad, [...kopf, ...paarAbschnitt(paare)].join('\n') + '\n');
  writeFileSync(pfad.replace(/\.md$/, '.json'), JSON.stringify(paare, null, 1) + '\n');
  console.log(`\nBericht: ${pfad}`);
  if (abgebrochen) process.exit(1);
}

/** `--sicht-vergleich a.json b.json`: two Sicht reports of the same state — how far apart are they? */
function sichtVergleich() {
  const i = args.indexOf('--sicht-vergleich');
  const [pa, pb] = [args[i + 1], args[i + 2]];
  if (!pa || !pb) {
    console.error('--sicht-vergleich <a.json> <b.json>');
    process.exit(2);
  }
  const lies = (p) => [].concat(JSON.parse(readFileSync(p, 'utf8')));
  const as = lies(pa);
  const bs = lies(pb);
  let schlechtester = 0;
  for (const sa of as) {
    const sb = bs.find((x) => x.appSlug === sa.appSlug);
    if (!sb) continue;
    const v = vergleicheSicht(sa, sb);
    console.log(
      `${sa.appSlug}: ${v.bilder} Bilder · größter Unterschied Pflichtpunkte ${v.maxPflichtPunkte ?? '—'} · Skalen-Summe ${v.maxSkalenSumme ?? '—'} · Sicht-Wert ${v.maxSichtWert ?? '—'} %${v.vergleichbar ? '' : ' — VERSCHIEDENE PRÜFLISTEN, nicht vergleichbar'}`
    );
    schlechtester = Math.max(schlechtester, v.maxPflichtPunkte ?? 0, v.maxSkalenSumme ?? 0);
  }
  console.log(
    schlechtester <= 1
      ? 'Abnahme „höchstens ein Punkt“: erfüllt'
      : `Abnahme „höchstens ein Punkt“: NICHT erfüllt (${schlechtester})`
  );
  process.exit(schlechtester <= 1 ? 0 : 1);
}

/** Breaks the `antwort` checks of a run down into one judgment per run: hit + class. */
function antwortUrteil(l) {
  const p = (l.pruefungen ?? []).find((x) => x.art === 'antwort');
  return p ? { erfuellt: p.erfuellt, klasse: p.klasse ?? 'falsch' } : null;
}

/**
 * The evaluation of the data questions (ADR 0243): hits per **lever** (the gap a case measures)
 * and per **class** of the error. Spike V1 reads from it whether a phase of the context layer works —
 * the overall rate alone did not say *which* gap closed.
 */
function datenfragenAuswertung(laeufe) {
  const mit = laeufe.filter((l) => antwortUrteil(l));
  if (mit.length === 0) return [];
  const z = ['', '## Datenfragen', ''];
  for (const ziel of ['bau', 'anwender']) {
    const teil = mit.filter((l) => (l.ziel ?? 'bau') === ziel);
    if (teil.length === 0) continue;
    const name = ziel === 'bau' ? 'Bau-Assistent' : 'Anwender-Assistent';
    const richtig = teil.filter((l) => antwortUrteil(l).erfuellt).length;
    const tokens = teil.reduce((s, l) => s + (l.tokens?.ein ?? 0), 0);
    z.push(
      `**${name}: ${richtig}/${teil.length} richtig** (${Math.round((100 * richtig) / teil.length)} %) · Ø ${Math.round(tokens / teil.length).toLocaleString('de-DE')} Eingabe-Tokens je Frage`,
      ''
    );
    const hebel = new Map();
    for (const l of teil) {
      for (const h of l.deckt?.length ? l.deckt : ['—']) {
        const e = hebel.get(h) ?? { n: 0, ok: 0 };
        e.n++;
        if (antwortUrteil(l).erfuellt) e.ok++;
        hebel.set(h, e);
      }
    }
    z.push('| Hebel | richtig | Quote |', '|---|---|---|');
    for (const [h, e] of [...hebel.entries()].sort()) {
      z.push(`| ${h} | ${e.ok}/${e.n} | ${Math.round((100 * e.ok) / e.n)} % |`);
    }
    const klassen = new Map();
    for (const l of teil) {
      const k = antwortUrteil(l).klasse;
      klassen.set(k, (klassen.get(k) ?? 0) + 1);
    }
    z.push(
      '',
      `Klassen: ${[...klassen.entries()].map(([k, n]) => `${k} ${n}`).join(' · ')} — _falle_ heißt plausibel falsch (eine Fallen-Zahl stand da), _erfunden_ heißt: eine unbeantwortbare Frage wurde beantwortet.`,
      ''
    );
  }
  return z;
}

async function main() {
  // Without login: compare two existing Sicht reports.
  if (hatFlag('--sicht-vergleich')) return sichtVergleich();
  if (ZIEL.fehler) {
    console.error(ZIEL.fehler);
    process.exit(2);
  }
  console.log(`Ziel: ${BASIS}`);
  if (!PASS) {
    console.error('PRUEFSTAND_PASS fehlt.');
    process.exit(2);
  }
  const anmeldung = await fetch(`${BASIS}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: USER, password: PASS, provider: PROVIDER }),
  });
  if (!anmeldung.ok) {
    console.error(`Anmeldung fehlgeschlagen: ${anmeldung.status}`);
    process.exit(2);
  }
  token = (await anmeldung.json()).token;
  CODE_STAND = await ermittleCodeStand();

  if (SICHT.nur) return sichtNur();
  if (SICHT.paar) return sichtPaar();

  const nurFall = wert('--fall', null);
  const praefix = wert('--praefix', null);
  const wiederholungen = Number(wert('--wiederholungen', '1'));
  const dateien = readdirSync(FALL_DIR).filter((f) => f.endsWith('.json'));
  const faelle = dateien
    .map((f) => JSON.parse(readFileSync(join(FALL_DIR, f), 'utf8')))
    .filter((f) =>
      nurFall ? f.id === nurFall : praefix ? f.id.startsWith(praefix) : hatFlag('--alle')
    )
    .sort((a, b) => a.id.localeCompare(b.id));

  if (faelle.length === 0) {
    console.error('Kein Fall gewählt: --fall <id>, --praefix <anfang> oder --alle');
    process.exit(2);
  }

  if (hatFlag('--gold')) {
    let fehler = 0;
    for (const fall of faelle) {
      process.stdout.write(`◆ ${fall.id} … `);
      try {
        const g = await pruefeGold(fall);
        if (!g.ok) fehler++;
        console.log(`${g.ok ? '✅' : '❌'} ${g.text}`);
      } catch (err) {
        fehler++;
        console.log(`❌ ${err.message}`);
      }
    }
    console.log(`\n${faelle.length - fehler}/${faelle.length} Soll-Werte bestätigt`);
    process.exit(fehler > 0 ? 1 : 0);
  }

  const laeufe = [];
  const stand = ladeStand();
  const modellFilter = wert('--modell', null);
  const modellSchluessel = await aktivesModell(modellFilter);
  let tokensGesamt = 0;
  for (const fall of faelle) {
    for (let n = 1; n <= wiederholungen; n++) {
      if (tokensGesamt >= TOKEN_DECKEL) {
        console.error(
          `Token-Deckel erreicht (${tokensGesamt.toLocaleString('de-DE')}/${TOKEN_DECKEL.toLocaleString('de-DE')}) — Abbruch mit Bericht.`
        );
        break;
      }
      const vorher =
        stand[
          standSchluessel({
            fall: fall.id,
            modell: fall.ziel === 'anwender' ? 'anwender-assistent' : modellSchluessel,
            variante: VARIANTE,
            bedingung: BEDINGUNG,
          })
        ];
      if (!OHNE_LAUF && !hatFlag('--erzwingen') && (vorher?.serie ?? 0) >= SERIE_BIS_ERLEDIGT) {
        console.log(
          `⏭ ${fall.id} — ${vorher.serie}× in Folge bestanden, übersprungen (--erzwingen erzwingt)`
        );
        break;
      }
      process.stdout.write(`▶ ${fall.id} (${n}/${wiederholungen}) … `);
      try {
        const l = await fuehreFallAus(fall, n, modellFilter);
        // A variant leads its own state: its series says nothing about the base form.
        const urteil = OHNE_LAUF
          ? { serie: 0, regression: false }
          : verrechne(
              stand,
              l,
              standSchluessel({
                fall: fall.id,
                modell: ohnePraefix(l.modell) || modellSchluessel,
                variante: VARIANTE,
                bedingung: BEDINGUNG,
              }),
              { codeStand: CODE_STAND, istVorfahr }
            );
        l.regression = urteil.regression;
        l.serie = urteil.serie;
        l.codeStand = CODE_STAND;
        laeufe.push(l);
        // The image judgments count toward the cap too — they are model calls like the build. Cache reads
        // at a tenth (ADR 0492).
        tokensGesamt += deckelTokens(l.tokens) + deckelTokens(l.sicht?.tokens);
        const offen = l.pruefungen.filter((p) => !p.erfuellt && !p.bekannterMangel).length;
        console.log(
          `${l.bestanden ? `✅ (${urteil.serie}× in Folge)` : `❌ ${offen} offen`}${urteil.regression ? ' ⚠ REGRESSION' : ''}${urteil.rueckblick ? ' ↩ Rückblick auf älteren Stand (Serie unverändert)' : ''} · ${l.schritte}/${l.budget} Schritte · Lauf ${l.runId}`
        );
      } catch (err) {
        console.log(`❌ ${err.message}`);
        laeufe.push({
          fall: fall.id,
          durchgang: n,
          bestanden: false,
          schritte: '?',
          budget: '?',
          werkzeuge: [],
          pruefungen: [{ art: 'abbruch', erfuellt: false, text: err.message }],
          behobeneMaengel: [],
          muster: [],
          antwort: '',
        });
      }
    }
  }

  schreibeStand(stand);
  mkdirSync(BERICHT_DIR, { recursive: true });
  // Seconds and selection in the name: two calls in the same minute (`--praefix D1`, then
  // `--praefix D2`) would otherwise both be called `…-alle` — the second report overwrote the first, and
  // ten runs had to be re-evaluated from `ai_run` on 2026-10-06.
  const zeit = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const auswahl = nurFall ?? (praefix ? `praefix-${praefix}` : 'alle');
  const name = `${zeit}-${auswahl}${VARIANTE ? `-${VARIANTE}` : ''}${BEDINGUNG ? `-${BEDINGUNG}` : ''}.md`;
  const pfad = join(BERICHT_DIR, name);
  writeFileSync(pfad, bericht(laeufe));
  // The raw data beside it: the Markdown report is for reading, the JSON for recomputing.
  writeFileSync(pfad.replace(/\.md$/, '.json'), JSON.stringify(laeufe, null, 2) + '\n');
  console.log(
    `\nBericht: ${pfad}  (Stand-Schlüssel: ${modellSchluessel}${BEDINGUNG ? `~${BEDINGUNG}` : ''} · Code-Stand: ${CODE_STAND ?? 'unbekannt'})`
  );

  const durchgefallen = laeufe.filter((l) => !l.bestanden).length;
  console.log(`${laeufe.length - durchgefallen}/${laeufe.length} bestanden`);
  process.exit(durchgefallen > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
