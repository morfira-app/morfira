/**
 * Generates a template module from a maintained app (ADR 0401, ADR 0493) — the source of
 * `dorfladen.mjs` and `architekturbuero.mjs`. Afterwards `seed-templates.mjs --nur "<Name>"` for the
 * next seed migration.
 *
 *   MORFIRA_URL=https://morfira.example.com MORFIRA_TOKEN=<admin JWT> NODE_TLS_REJECT_UNAUTHORIZED=0 \
 *     node db/templates/vorlage-aus-app.mjs <appId> <slug> "<Name>" <exportName> <ziel.mjs> [<heute>]
 *
 * What the seed (`insertSampleRecords`) would silently swallow is reshaped here:
 * - Date fields become relative to `<heute>` (default: today) — `{ "$date": "today-1" }`.
 * - References to tables without `keyField` point to the seed keys `sample-<n>`; referenced
 *   tables come first.
 * - Auto values are dropped (the database assigns them on insert).
 * - Mail domains end in `.example`.
 * - Queries do not name their own schema (they run in the schema of the new app).
 * - Jump targets into the app itself (`/laden/abschriften`) carry `/${app.APP_SLUG}/…` (ADR 0493):
 *   The new app has a different slug; the fixed one led into the source app or nowhere. If
 *   the slug appears anywhere other than at the start of a value (e.g. in a Markdown link), the run aborts.
 *
 * The source may also be a test environment (`MORFIRA_URL=http://127.0.0.1:<port>`): the rows are read
 * with the app's schema, not via the app role's search path.
 */
import { writeFileSync } from 'node:fs';

const [appIdArg, slug, name, exportName, ziel, heuteArg] = process.argv.slice(2);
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
const ohneEchteDomain = (text) =>
  text.replace(
    MAIL,
    (_, wer, domain) =>
      `${wer}@${FREEMAIL.has(domain) ? 'mail' : domain.replace(/\.[^.]+$/, '')}.example`
  );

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
delete bundle.exportedAt;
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
      if (v === null || v === undefined || v === '' || f.auto) continue;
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

const kopf = `/**
 * Ab-Werk-Vorlage „${name}" (ADR 0401, ADR 0493) — erzeugt von db/templates/vorlage-aus-app.mjs aus
 * App ${appId}, Stichtag ${heute}: Ein Datum der App, das am Stichtag „gestern" war, heißt hier
 * \`today-1\`. Daten relativ zum Tag des Anlegens, Verweise auf \`sample-<n>\`, keine Auto-Werte,
 * Sprungziele über \`\${app.APP_SLUG}\`.
 * Neu erzeugen statt von Hand ändern: Die Quelle ist die App, nicht diese Datei.
 */
`;
writeFileSync(ziel, `${kopf}export const ${exportName} = ${JSON.stringify(bundle, null, 2)};\n`);
console.log(
  `${name}: ${bundle.pages.length} Seiten, ${umgeschrieben} Sprungziele auf \${app.APP_SLUG}, Beispieldaten: ` +
    bundle.sampleRecords.map((s) => `${s.collection} ${s.rows.length}`).join(', ')
);
