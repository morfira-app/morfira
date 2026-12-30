/**
 * Generates a template module from a maintained app (ADR 0401, ADR 0493). Afterwards
 * `seed-templates.mjs --nur "<Name>"` for the next seed migration.
 *
 * For a **new** template. The five example apps came from here too, but their files have been corrected
 * since (ADR 0639): running this script over the app again would undo that.
 *
 *   MORFIRA_URL=https://morfira.example.com MORFIRA_TOKEN=<admin JWT> NODE_TLS_REJECT_UNAUTHORIZED=0 \
 *     node db/templates/vorlage-aus-app.mjs <appId> <slug> "<Name>" <exportName> <ziel.mjs> [<heute>] \
 *       [--festgeschrieben-versatz <Tage>] [--aus-verweis <tabelle>.<feld>=<verweisfeld>.<zielfeld>]…
 *
 * What the seed (`insertSampleRecords`) would silently swallow is reshaped here:
 * - Date fields become relative to `<heute>` (default: today) — `{ "$date": "today-1" }`.
 * - References to tables without `keyField` point to the seed keys `sample-<n>`; referenced
 *   tables come first.
 * - Auto values are dropped (the database assigns them on insert) — except an auto-numbered key field,
 *   which other rows point to; the trigger bumps the counter past the given value (ADR 0634).
 * - Mail domains end in `.example`.
 * - Queries do not name their own schema (they run in the schema of the new app).
 * - Jump targets into the app itself (`/laden/abschriften`) carry `/${app.APP_SLUG}/…` (ADR 0493):
 *   The new app has a different slug; the fixed one led into the source app or nowhere. If
 *   the slug appears anywhere other than at the start of a value (e.g. in a Markdown link), the run aborts.
 * - A reference to a Core workflow (`workflowId`, `workflowIds`) aborts the run: the workflow does not
 *   travel in the bundle, and its number belongs to this instance — in another one the same number is a
 *   different workflow or none (ADR 0634). Take the workflow out of the source app first.
 * - An action still named by its number (`…actionId`) aborts the run as well: the export names actions, so a
 *   number means it does not know that place yet, and the button would do nothing in the new app (ADR 0639).
 * - Sample rows that read like a trial (“Test …”) abort the run: delete them in the source app first.
 * - The variable `AGENT_TOOLS_ENABLED` stays behind: it is the operator's opt-in for agent access
 *   (MCP) to *this* app, not part of the app's design — a template must not carry it.
 * - A select field without `valueMeanings` takes over the labels its table columns show, so that a form
 *   does not print the stored code (`wertbedeutungen.mjs`).
 *
 * Two repairs of the source data, only on request (ADR 0634):
 * - `--festgeschrieben-versatz <Tage>`: `shift_demo_dates` moves every row except the locked ones
 *   (`schema.lock`), so after a shift the issued invoices lie that many days before their orders. The
 *   option moves the date fields of exactly those rows by the same number of days before they become
 *   relative. Give the days of the (single) shift the source app went through.
 * - `--aus-verweis <tabelle>.<feld>=<verweisfeld>.<zielfeld>` (repeatable): an empty `<feld>` takes the
 *   value `<zielfeld>` of the row that `<verweisfeld>` points to — e.g. the limit at the time of a
 *   cooling reading from the device, for readings written before the field existed and which an
 *   append-only table no longer lets anyone fill in. A row the filled value would put in breach of a
 *   rule of its table (`rules`: `when` true, `check` false) keeps its gap — it was recorded before the
 *   field existed, and the seed rejects a sample row that breaks a rule (the whole template with it).
 *
 * The source may also be a test environment (`MORFIRA_URL=http://127.0.0.1:<port>`): the rows are read
 * with the app's schema, not via the app role's search path.
 */
import { writeFileSync } from 'node:fs';
import { rechneFormel } from '../../packages/builder-shared/dist/index.js';
import { leftoverActionIds, trialRecords } from './bundle-checks.mjs';
import { ergaenzeWertbedeutungen } from './wertbedeutungen.mjs';

const positionen = [];
let versatzFestgeschrieben = 0;
/** `{ tabelle, feld, verweis, ziel }` per `--aus-verweis`. */
const ausVerweis = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--festgeschrieben-versatz' && /^-?\d+$/.test(process.argv[i + 1] ?? '')) {
    versatzFestgeschrieben = Number(process.argv[++i]);
  } else if (a === '--aus-verweis' && process.argv[i + 1]) {
    const m = /^(\w+)\.(\w+)=(\w+)\.(\w+)$/.exec(process.argv[++i]);
    if (!m) throw new Error(`--aus-verweis ${process.argv[i]}: erwartet <tabelle>.<feld>=<verweisfeld>.<zielfeld>`);
    ausVerweis.push({ tabelle: m[1], feld: m[2], verweis: m[3], ziel: m[4] });
  } else if (a.startsWith('--')) throw new Error(`Unbekannte Option: ${a}`);
  else positionen.push(a);
}
const [appIdArg, slug, name, exportName, ziel, heuteArg] = positionen;
const BASE = process.env.MORFIRA_URL;
const TOKEN = process.env.MORFIRA_TOKEN;
if (!appIdArg || !slug || !name || !exportName || !ziel || !BASE || !TOKEN) {
  console.error(
    'Aufruf: MORFIRA_URL=… MORFIRA_TOKEN=… node vorlage-aus-app.mjs <appId> <slug> <Name> <exportName> <ziel.mjs> [<heute>]'
  );
  process.exit(1);
}
const appId = Number(appIdArg);
const heute = heuteArg ?? new Date().toISOString().slice(0, 10);
const TAG = 86_400_000;

async function api(pfad, body) {
  const res = await fetch(BASE + pfad, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${TOKEN}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`${pfad}: ${res.status} ${await res.text()}`);
  return (await res.json()).data;
}

/**
 * All rows of a table — `test-query` truncates at 10 rows, `json_agg` returns one. With the
 * app's schema: without per-app roles (ADR 0216, e.g. in a test environment without
 * `APP_DB_ROLE_SECRET`) the probe runs as `app_reader` without the app's search path.
 */
async function zeilen(tabelle) {
  const d = await api('/api/admin/test-query', {
    appId,
    query: `SELECT json_agg(t ORDER BY t._erstellt, t.record_key) j FROM "${eigenesSchema}"."${tabelle}" t`,
  });
  const j = d.rows[0]?.j;
  return (typeof j === 'string' ? JSON.parse(j) : j) ?? [];
}

const relativ = (tage) => (tage === 0 ? 'today' : `today${tage > 0 ? '+' : ''}${tage}`);
const tageBis = (datum) => Math.round((Date.parse(datum.slice(0, 10)) - Date.parse(heute)) / TAG);
const FREEMAIL = new Set(['gmx.de', 'web.de', 't-online.de', 'gmail.com']);
const MAIL = /([\w.%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
/** `name@firma.de` → `name@firma.example`; one already reserved (`example.de`, `x.example.de`) does not double up. */
const exampleDomain = (domain) => {
  if (FREEMAIL.has(domain)) return 'mail.example';
  const ohneEndung = domain.replace(/\.[^.]+$/, '');
  if (ohneEndung === 'example') return 'mail.example';
  return ohneEndung.endsWith('.example') ? ohneEndung : `${ohneEndung}.example`;
};
const ohneEchteDomain = (text) =>
  text.replace(MAIL, (_, wer, domain) => `${wer}@${exampleDomain(domain)}`);

const bundle = await api(`/api/admin/apps/${appId}/export`);
// Queries run in the app's schema (search path); the new app gets a different one. A prefix of the
// own schema pointed there to the source app — an error under the app roles (ADR 0216).
// The schema is on the app (`dbSchema`), not on the probe's search path — which is missing without per-app roles.
const eigenesSchema = (await api('/api/admin/apps')).find((a) => a.id === appId)?.dbSchema;
if (!eigenesSchema || !/^[a-z_][a-z0-9_]*$/.test(eigenesSchema)) {
  throw new Error(`App ${appId}: kein gültiges Schema (${eigenesSchema})`);
}
const praefix = new RegExp(`\\b${eigenesSchema}\\.`, 'g');
(function ohneSchema(o) {
  if (Array.isArray(o)) o.forEach(ohneSchema);
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      if (k === 'query' && typeof v === 'string') o[k] = v.replace(praefix, '');
      else ohneSchema(v);
    }
  }
})(bundle);
// Jump targets into the app itself: `/laden/…` → `/${app.APP_SLUG}/…` (ADR 0493). The new app's slug
// is not fixed at creation; the placeholder holds under every one (as with `check_app`, rule
// `app_path`). Without it, tiles, header and row buttons of the template led into the source app.
const quellKuerzel = bundle.application.slug;
const amAnfang = new RegExp(`^/${quellKuerzel}(?=[/?#]|$)`);
const irgendwo = new RegExp(`/${quellKuerzel}(?=[/?#])`);
let umgeschrieben = 0;
(function eigeneSprungziele(o, pfad) {
  if (Array.isArray(o)) o.forEach((x, i) => eigeneSprungziele(x, `${pfad}[${i}]`));
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      if (k === 'query') continue;
      if (typeof v === 'string' && amAnfang.test(v)) {
        o[k] = v.replace(amAnfang, '/${app.APP_SLUG}');
        umgeschrieben++;
      } else if (typeof v === 'string' && irgendwo.test(v)) {
        throw new Error(`${pfad}.${k}: Kürzel „${quellKuerzel}" mitten im Wert — von Hand klären`);
      } else eigeneSprungziele(v, `${pfad}.${k}`);
    }
  }
})(bundle, 'bündel');
// A Core workflow is not part of the bundle; its id points into this instance (ADR 0634).
(function keinWorkflow(o, pfad) {
  if (Array.isArray(o)) o.forEach((x, i) => keinWorkflow(x, `${pfad}[${i}]`));
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      if ((k === 'workflowId' || k === 'workflowIds') && v !== null && v !== undefined) {
        throw new Error(`${pfad}.${k}: Verweis auf Workflow ${JSON.stringify(v)} dieser Instanz — erst aus der App nehmen`);
      }
      keinWorkflow(v, `${pfad}.${k}`);
    }
  }
})(bundle, 'bündel');
/** Stops with every place at once — fixing the source app one message at a time would take as many runs. */
const refuse = (places, reason) => {
  if (places.length) throw new Error(`${reason}\n  ${places.join('\n  ')}`);
};
refuse(
  leftoverActionIds(bundle),
  'Action ids of this instance are left in the export — teach the transfer these places (element-action-refs.ts):'
);
delete bundle.exportedAt;
// The operator's opt-in for agent access (MCP) belongs to the instance, not to the design of the app.
bundle.variables = (bundle.variables ?? []).filter((v) => v.key !== 'AGENT_TOOLS_ENABLED');
bundle.application.slug = slug;
bundle.application.name = name;

const schemas = new Map(bundle.recordSchemas.map((s) => [s.collection, s]));
const reihenfolge = [];
const besucht = new Set();
function besuche(c) {
  if (besucht.has(c)) return;
  besucht.add(c);
  for (const f of schemas.get(c).fields) {
    const z = f.type === 'reference' ? f.reference?.collection : undefined;
    if (z && z !== c && schemas.has(z)) besuche(z);
  }
  reihenfolge.push(c);
}
[...schemas.keys()].sort().forEach(besuche);

const roh = new Map();
for (const c of reihenfolge) roh.set(c, await zeilen(c));

/** The first rule of the table the row breaks (`when` true and `check` false), or `undefined`. */
function verletzteRegel(schema, zeile) {
  const werte = Object.fromEntries(
    Object.entries(zeile).filter(([, v]) => v === null || ['number', 'string', 'boolean'].includes(typeof v))
  );
  for (const regel of schema.rules ?? []) {
    const wenn = regel.when ? rechneFormel(regel.when, werte) : { ok: true, wert: true };
    if (!wenn.ok || wenn.wert !== true) continue;
    const pruefung = rechneFormel(regel.check, werte);
    if (pruefung.ok && pruefung.wert === false) return regel.name;
  }
  return undefined;
}

for (const r of ausVerweis) {
  const s = schemas.get(r.tabelle);
  const f = s?.fields.find((x) => x.name === r.verweis);
  const zielTabelle = f?.type === 'reference' ? f.reference?.collection : undefined;
  if (!s?.fields.some((x) => x.name === r.feld) || !zielTabelle || !roh.has(zielTabelle)) {
    throw new Error(`--aus-verweis ${r.tabelle}.${r.feld}=${r.verweis}.${r.ziel}: kein Feld oder kein Verweis`);
  }
  const kf = schemas.get(zielTabelle).keyField;
  const finde = (v) => roh.get(zielTabelle).find((z) => z.record_key === v || (kf && z[kf] === v));
  let gefuellt = 0;
  let gelassen = 0;
  for (const z of roh.get(r.tabelle)) {
    if (z[r.feld] !== null && z[r.feld] !== undefined && z[r.feld] !== '') continue;
    const wert = finde(z[r.verweis])?.[r.ziel];
    if (wert === null || wert === undefined || wert === '') continue;
    z[r.feld] = wert;
    if (verletzteRegel(s, z)) {
      z[r.feld] = null;
      gelassen++;
      continue;
    }
    gefuellt++;
  }
  console.log(
    `${r.tabelle}.${r.feld}: ${gefuellt} leere Werte aus ${zielTabelle}.${r.ziel} übernommen` +
      (gelassen ? `, ${gelassen} leer gelassen (sonst Regelverstoß)` : '')
  );
}

/** Whether a row is locked (`schema.lock`) — the rows `shift_demo_dates` leaves where they are. */
const festgeschrieben = (s, r) =>
  !!s.lock && r[s.lock.field] !== null && r[s.lock.field] !== undefined &&
  s.lock.values.map(String).includes(String(r[s.lock.field]));
const plusTage = (wert, tage) =>
  new Date(Date.parse(String(wert).length === 10 ? `${wert}T12:00:00Z` : String(wert)) + tage * TAG)
    .toISOString();
if (versatzFestgeschrieben !== 0) {
  for (const [c, rows] of roh) {
    const s = schemas.get(c);
    const datumsfelder = s.fields.filter((f) => f.type === 'date' || f.type === 'datetime');
    let n = 0;
    for (const r of rows) {
      if (!festgeschrieben(s, r)) continue;
      for (const f of datumsfelder) {
        if (r[f.name] === null || r[f.name] === undefined || r[f.name] === '') continue;
        const neu = plusTage(r[f.name], versatzFestgeschrieben);
        r[f.name] = f.type === 'date' ? neu.slice(0, 10) : neu;
      }
      n++;
    }
    if (n) console.log(`${c}: ${n} festgeschriebene Zeilen um ${versatzFestgeschrieben} Tage nachgezogen`);
  }
}

const schluessel = new Map();
for (const [c, rows] of roh) {
  const kf = schemas.get(c).keyField;
  schluessel.set(
    c,
    new Map(
      rows.map((r, i) => [
        r.record_key,
        kf && r[kf] != null && r[kf] !== '' ? String(r[kf]) : `sample-${i + 1}`,
      ])
    )
  );
}

bundle.sampleRecords = reihenfolge.map((c) => {
  const s = schemas.get(c);
  const rows = roh.get(c).map((r) => {
    const out = {};
    for (const f of s.fields) {
      let v = r[f.name];
      // An auto value goes (the new app counts itself) — except the key field: the rows of other tables
      // point to it, and a value the trigger drew anew would not be the one they name (a yearly
      // format like `A-{YYYY}-{000}` not even the same year). Given explicitly, `collection_auto` bumps
      // the counter past it, so the first real record of the new app follows the samples (ADR 0634).
      if (v === null || v === undefined || v === '' || (f.auto && f.name !== s.keyField)) continue;
      if (f.type === 'date') v = { $date: relativ(tageBis(String(v))) };
      else if (f.type === 'datetime') {
        const ort = new Date(v).toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' });
        v = { $datetime: `${relativ(tageBis(ort))} ${ort.slice(11, 16)}` };
      } else if (f.type === 'reference' && schluessel.has(f.reference?.collection)) {
        const ziele = schluessel.get(f.reference.collection);
        if (ziele.has(v)) v = ziele.get(v);
        else if (![...ziele.values()].includes(v)) {
          console.error(`! ${c}.${f.name}: Verweis ${v} ins Leere — weggelassen`);
          continue;
        }
      } else if (typeof v === 'string') v = ohneEchteDomain(v);
      out[f.name] = v;
    }
    return out;
  });
  return { collection: c, ...(s.keyField ? { keyField: s.keyField } : {}), rows };
});

refuse(trialRecords(bundle), 'Sample rows look like trial entries — delete them in the source app first:');

const beschriftet = ergaenzeWertbedeutungen(bundle);
if (beschriftet.length) console.log(`Wertbeschriftungen aus den Spalten übernommen: ${beschriftet.join(', ')}`);

const zusatz = [
  versatzFestgeschrieben ? `locked rows moved by ${versatzFestgeschrieben} days` : '',
  ...ausVerweis.map((r) => `${r.tabelle}.${r.feld} filled from ${r.verweis}.${r.ziel}`),
].filter(Boolean);
const kopf = `/**
 * Factory template “${name}” (ADR 0401, ADR 0493, ADR 0634) — generated by db/templates/vorlage-aus-app.mjs from
 * app ${appId}, cutoff date ${heute}${zusatz.length ? ` (${zusatz.join('; ')})` : ''}: a date of the app that
 * was “yesterday” on the cutoff date is called \`today-1\` here. Dates relative to the day of creation,
 * references to \`sample-<n>\` or the key field, no auto values except the key field, jump targets via
 * \`\${app.APP_SLUG}\`.
 * Regenerate instead of changing by hand: the source is the app, not this file.
 */
`;
writeFileSync(ziel, `${kopf}export const ${exportName} = ${JSON.stringify(bundle, null, 2)};\n`);
console.log(
  `${name}: ${bundle.pages.length} Seiten, ${umgeschrieben} Sprungziele auf \${app.APP_SLUG}, Beispieldaten: ` +
    bundle.sampleRecords.map((s) => `${s.collection} ${s.rows.length}`).join(', ')
);
