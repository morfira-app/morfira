#!/usr/bin/env node
/**
 * The variant “vorgeschlagen” (suggested) of the test bench (ADR 0246, spike V2 of the AI context layer).
 *
 * Question: is the meaning that the AI **suggests** worth as much as the one a human maintains?
 * The variant “gepflegt” (maintained) (ADR 0245) is handwritten and complete. This one arises
 * from real suggestions of the instance — applied with the **same** rule as in the editor
 * (`mergeBedeutungsVorschlag`: fill only empty ones) and **without** a human reviewing them. That is the
 * worst case: someone clicks “Bedeutung vorschlagen” (suggest meaning) and saves unread.
 *
 * Since ADR 0247 this rule applies **no** value meanings and no confidentiality any more — they
 * wait for confirmation in the editor, so saved unread means: without them. `--belegte` replays the
 * bulk button “Belegte übernehmen” (apply filled ones) (value meanings that the app description explains). The
 * variants from spike V2 (before ADR 0247) still contain everything the model suggested.
 *
 * Flow: throwaway app from the base bundle including data (so the profile has real counts) →
 * per table `POST …/meaning-suggestions` with the schema → apply suggestion to the base bundle →
 * write `pruefstand/buendel/elektro-sommer-vorgeschlagen.json` → delete app. The raw suggestions
 * land next to it in `pruefstand/berichte/` (to read afterwards what the model wrote).
 *
 * Invocation: node scripts/pruefstand-vorschlag.mjs [--modell <id>] [--belegte]   (access from pruefstand/.env)
 *
 * Without `--modell` the default model of the function `generate` suggests — what the button in the editor
 * uses. With `--modell` `elektro-sommer-vorgeschlagen-<modell>.json` is created, measurable with
 * `--variante vorgeschlagen-<modell>`: that way one can compare whether a stronger model invents less.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeBedeutungsVorschlag } from '../packages/zod-schemas/dist/bedeutung.js';
import { pruefstandZiel } from './pruefstand-serie.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));
const WURZEL = resolve(HIER, '..');
const GRUND = join(WURZEL, 'pruefstand/buendel/elektro-sommer.json');
const DATEN = join(WURZEL, 'pruefstand/daten/elektro-sommer.json');
const MODELL = (() => {
  const i = process.argv.indexOf('--modell');
  return i > 0 ? process.argv[i + 1] : undefined;
})();
/** `anthropic/claude-sonnet-5` → `claude-sonnet-5` — short enough for file and variant names. */
const MODELL_KURZ = MODELL?.split('/')
  .pop()
  .replace(/[^a-z0-9.-]/gi, '-');
const BELEGTE = process.argv.includes('--belegte');
const VARIANTE = ['vorgeschlagen', MODELL_KURZ, BELEGTE ? 'belegte' : null]
  .filter(Boolean)
  .join('-');
const ZIEL = join(WURZEL, `pruefstand/buendel/elektro-sommer-${VARIANTE}.json`);

function ladeEnv() {
  const pfad = join(WURZEL, 'pruefstand/.env');
  if (!existsSync(pfad)) return;
  for (const zeile of readFileSync(pfad, 'utf8').split('\n')) {
    const t = zeile.trim();
    const i = t.indexOf('=');
    if (!t || t.startsWith('#') || i < 1) continue;
    const name = t.slice(0, i).trim();
    if (process.env[name] === undefined)
      process.env[name] = t
        .slice(i + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
  }
}
ladeEnv();
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
// No target without a specification (ADR 0500, G4a) — like the test bench itself.
const INSTANZ = pruefstandZiel(process.env);
if (INSTANZ.fehler) {
  console.error(INSTANZ.fehler);
  process.exit(2);
}
const BASIS = INSTANZ.basis;
let token = null;

async function api(pfad, opts = {}) {
  const res = await fetch(`${BASIS}${pfad}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const text = await res.text();
  if (!res.ok)
    throw new Error(`${opts.method ?? 'GET'} ${pfad} → ${res.status}: ${text.slice(0, 300)}`);
  const js = text ? JSON.parse(text) : null;
  return js?.data ?? js;
}

async function main() {
  const login = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      username: process.env.PRUEFSTAND_USER ?? 'admin',
      password: process.env.PRUEFSTAND_PASS ?? '',
      provider: process.env.PRUEFSTAND_PROVIDER ?? 'local',
    }),
  });
  token = login.token;

  const grund = JSON.parse(readFileSync(GRUND, 'utf8'));
  const marke = `vorschlag-${Date.now()}`;
  const importiert = await api('/api/admin/apps/import', {
    method: 'POST',
    body: JSON.stringify({
      ...grund,
      application: {
        ...grund.application,
        name: `⏱ Prüfstand ${marke}`,
        slug: `pruefstand-${marke}`,
      },
    }),
  });
  const appId = importiert.appId ?? importiert.id;
  const roh = {};
  try {
    for (const satz of JSON.parse(readFileSync(DATEN, 'utf8'))) {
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
    const variante = structuredClone(grund);
    variante.application = {
      ...variante.application,
      slug: `pruefstand-elektro-sommer-${VARIANTE}`,
    };
    variante.recordSchemas = [];
    for (const rs of grund.recordSchemas) {
      process.stdout.write(`◆ ${rs.collection} … `);
      const vorschlag = await api(
        `/api/admin/apps/${appId}/records/schemas/${rs.collection}/meaning-suggestions`,
        {
          method: 'POST',
          body: JSON.stringify({
            fields: rs.fields,
            keyField: rs.keyField,
            ...(MODELL ? { model: MODELL } : {}),
          }),
        }
      );
      roh[rs.collection] = vorschlag;
      const { schema, felder, tabelle, offen } = mergeBedeutungsVorschlag(rs, vorschlag);
      let belegte = 0;
      const fields = schema.fields.map((f) => {
        const b = Object.entries(offen[f.name]?.valueMeanings ?? {}).filter(([, v]) => v.belegt);
        if (!BELEGTE || b.length === 0) return f;
        belegte += b.length;
        const neu = Object.fromEntries(b.map(([wert, v]) => [wert, v.bedeutung]));
        return { ...f, valueMeanings: { ...f.valueMeanings, ...neu } };
      });
      variante.recordSchemas.push({ ...schema, fields });
      const wartend = Object.values(offen).reduce(
        (n, o) => n + Object.keys(o.valueMeanings ?? {}).length + (o.sensitivity ? 1 : 0),
        0
      );
      console.log(
        `${felder.length} Felder${tabelle ? ' + Tabelle' : ''}` +
          `${BELEGTE ? `, ${belegte} belegte Werte übernommen` : ''}, ${wartend} offen`
      );
    }
    writeFileSync(ZIEL, JSON.stringify(variante, null, 2) + '\n');
    mkdirSync(join(WURZEL, 'pruefstand/berichte'), { recursive: true });
    const bericht = join(
      WURZEL,
      `pruefstand/berichte/${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${VARIANTE.replace('vorgeschlagen', 'vorschlag')}.json`
    );
    writeFileSync(bericht, JSON.stringify(roh, null, 2) + '\n');
    console.log(`\nVariante: ${ZIEL}\nRohvorschläge: ${bericht}`);
  } finally {
    await api(`/api/admin/apps/${appId}`, { method: 'DELETE' }).catch((e) =>
      console.error(`  ! Wegwerf-App ${appId} nicht gelöscht: ${e.message}`)
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
