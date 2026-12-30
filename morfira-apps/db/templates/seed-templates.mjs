/**
 * Source of the **factory templates** (ADR 0067) — and the generator of their seed migration.
 *
 * Why a generator: a template bundle is a large JSON object. As a single-quoted
 * literal in a `.sql` it is practically unmaintainable (78 KB in one line per template) and passes
 * through no compiler gate — exactly there four silently ineffective
 * configuration errors arose at the first build (`op: 'eq'` instead of `'=='`, `headerFilter: 'text'` instead of
 * `filter: { type: 'text' }`, `footerAggregate` instead of `footer`, a `date` formatter that does not
 * exist). The collection stands readable in `katalog.mjs`; here each bundle gets its translations
 * (`shipped.mjs`; a stale text or a gap in the table of its content stops the run), is validated against
 * `templateBundleSchema` and, flattened to German and to English, against `appBundleSchema`, and the
 * guard `seed-template-configs.test.ts` checks the generated migration against the real renderer
 * vocabularies.
 *
 * Usage — generates the **next** seed migration (applied migrations are never edited):
 *
 *   pnpm turbo run build --filter='./packages/*'
 *   node db/templates/seed-templates.mjs db/migrations/<nnn>_seed_app_templates.sql
 *   node db/templates/seed-templates.mjs db/migrations/<nnn>_seed_app_templates_<x>.sql --nur "<Name>"
 *
 * `--nur` (repeatable) writes only the named templates. That is the normal case for a
 * **new** template. Later migrations once changed shipped templates directly in the database
 * (migration 112: “Sammlung” → “Tabelle”, migration 315: umlauts in the descriptions); since
 * Mehrsprachigkeit AP5d (migration 317) the source carries that state again. A migration that changes
 * a shipped template belongs here, not in SQL — otherwise the next run reverts it.
 *
 * The migration is idempotent: INSERT only if the name is missing, then an UPDATE that lifts an
 * existing factory template (`created_by = 'system'`) to the current state. Templates saved by the customer
 * are never touched.
 *
 * **Replace a shipped template** (ADR 0493) — `--ersetzt "<Name>=<md5>"` (repeatable,
 * selects the template at the same time):
 *
 *   node db/templates/seed-templates.mjs db/migrations/<nnn>_seed_app_templates_<x>.sql \
 *     --ersetzt "Dorfladen=<md5 of the previous bundle>"
 *
 * `<md5>` is `md5(bundle::text)` of the factory template, as the earlier seed migration left it
 * (query on an instance with this state). The block lifts only a template that carries exactly this
 * state: it does not recreate a deleted one, it leaves an otherwise changed one in place — and
 * reports both in the migration's log (NOTICE/WARNING) instead of silently overwriting.
 */
import { writeFileSync } from 'node:fs';
import {
  appBundleSchema,
  templateBundleSchema,
} from '../../packages/zod-schemas/dist/index.js';
import {
  checkContentTable,
  localizeTemplateData,
} from '../../packages/builder-shared/dist/index.js';
import { TEMPLATES as QUELLE } from './katalog.mjs';
import { shipped } from './shipped.mjs';

// ── The translations: texts (Mehrsprachigkeit AP5d) and content (ADR 0640) ───
let failed = false;
const TEMPLATES = QUELLE.map((t) => {
  const { bundle, refused } = shipped(t);
  for (const r of refused) {
    failed = true;
    console.error(`✗ ${t.name}: Übersetzung ${r.pointer} abgelehnt (${r.reason})`);
  }
  if (bundle.translations) {
    const { missing, unused, broken } = checkContentTable(bundle, bundle.translations.to.en);
    for (const [grund, texte] of [
      ['fehlt', missing.map((c) => c.text)],
      ['wird nicht mehr gebraucht', unused],
      ['leer oder Platzhalter verloren', broken],
    ]) {
      for (const text of texte) {
        failed = true;
        console.error(`✗ ${t.name}: Inhalt „${text}“ — ${grund} (i18n/content/${t.slug}.json)`);
      }
    }
  }
  return { ...t, bundle };
});

// ── Auswahl (`--nur <Name>`) ──────────────────────────────────────────────────
const [ziel, ...rest] = process.argv.slice(2);
const nur = [];
/** Name → md5 of the bundle that may be replaced (`--ersetzt`, ADR 0493). */
const ersetzt = new Map();
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--nur' && rest[i + 1]) nur.push(rest[++i]);
  else if (rest[i] === '--ersetzt' && /^.+=[0-9a-f]{32}$/.test(rest[i + 1] ?? '')) {
    const arg = rest[++i];
    const name = arg.slice(0, arg.lastIndexOf('='));
    ersetzt.set(name, arg.slice(arg.lastIndexOf('=') + 1));
    nur.push(name);
  } else {
    console.error(`Unbekanntes Argument: ${rest[i]}`);
    process.exit(1);
  }
}
const unbekannt = nur.filter((n) => !TEMPLATES.some((t) => t.name === n));
if (!ziel || unbekannt.length > 0) {
  console.error(unbekannt.length ? `Keine Vorlage namens: ${unbekannt.join(', ')}` : 'Ziel-Datei fehlt.');
  process.exit(1);
}
const AUSWAHL = nur.length ? TEMPLATES.filter((t) => nur.includes(t.name)) : TEMPLATES;

// ── Validieren + SQL erzeugen ────────────────────────────────────────────────
for (const t of TEMPLATES) {
  // The template as stored (data model may be bilingual), and the app it becomes in either language.
  const res = [
    templateBundleSchema.safeParse(t.bundle),
    appBundleSchema.safeParse(localizeTemplateData(t.bundle, 'de')),
    appBundleSchema.safeParse(localizeTemplateData(t.bundle, 'en')),
  ].find((r) => !r.success);
  if (res) {
    failed = true;
    console.error(`✗ ${t.name}:`, JSON.stringify(res.error.issues, null, 2));
  } else {
    const n = (t.bundle.sampleRecords ?? []).reduce((a, x) => a + x.rows.length, 0);
    console.log(`✓ ${t.name} — ${t.bundle.pages.length} Seiten, ${n} Beispieldatensätze`);
  }
}
if (failed) process.exit(1);

const q = (s) => s.replace(/'/g, "''");

/**
 * Replace instead of create (ADR 0493): only a factory template with exactly the previous state, never
 * create anew, and every result into the migration's log.
 */
const ersetzBlock = (t, vorher) => {
  const json = JSON.stringify(t.bundle);
  if (json.includes('$ersetzen$')) throw new Error(`${t.name}: Bündel enthält $ersetzen$`);
  return `-- ${t.name}
-- Replaces the factory template if it still carries the state ${vorher} (md5 of the bundle) (ADR 0493).
-- Apps that were created from it are copies and remain unchanged.
DO $ersetzen$
DECLARE
  ersetzt integer;
  vorhanden integer;
BEGIN
  UPDATE app_template
     SET description = '${q(t.description)}',
         category    = 'mittelstand',
         bundle      = '${q(json)}'::jsonb
   WHERE name = '${q(t.name)}' AND created_by = 'system' AND md5(bundle::text) = '${vorher}';
  GET DIAGNOSTICS ersetzt = ROW_COUNT;
  SELECT count(*) INTO vorhanden FROM app_template WHERE name = '${q(t.name)}' AND created_by = 'system';
  IF ersetzt > 0 THEN
    RAISE NOTICE 'Ab-Werk-Vorlage "%" ersetzt (ADR 0493) - Apps aus der alten Fassung bleiben unverändert.', '${q(t.name)}';
  ELSIF vorhanden = 0 THEN
    RAISE NOTICE 'Ab-Werk-Vorlage "%" fehlt - nicht neu angelegt (ADR 0493).', '${q(t.name)}';
  ELSE
    RAISE WARNING 'Ab-Werk-Vorlage "%" weicht vom ausgelieferten Stand ab - nicht ersetzt (ADR 0493).', '${q(t.name)}';
  END IF;
END
$ersetzen$;`;
};

const blocks = AUSWAHL.map((t) =>
  ersetzt.has(t.name)
    ? ersetzBlock(t, ersetzt.get(t.name))
    : `-- ${t.name}
INSERT INTO app_template (name, description, category, bundle, created_by)
SELECT '${q(t.name)}', '${q(t.description)}', 'mittelstand',
  '${q(JSON.stringify(t.bundle))}'::jsonb, 'system'
WHERE NOT EXISTS (SELECT 1 FROM app_template WHERE name = '${q(t.name)}');

-- Lift the factory template to this state (only 'system' — a template of the same name that a
-- customer saved stays untouched).
UPDATE app_template
   SET description = '${q(t.description)}',
       category    = 'mittelstand',
       bundle      = '${q(JSON.stringify(t.bundle))}'::jsonb
 WHERE name = '${q(t.name)}' AND created_by = 'system';`
).join('\n\n');

const KOPF_AUSWAHL = ersetzt.size
  ? `-- ${ziel.split('/').pop()}
-- Generated by db/templates/seed-templates.mjs ${AUSWAHL.map((t) => (ersetzt.has(t.name) ? `--ersetzt "${t.name}=${ersetzt.get(t.name)}"` : `--nur "${t.name}"`)).join(' ')}
-- (ADR 0067, ADR 0493). Only the named templates.
--
-- Only a factory template (created_by = 'system') is replaced, whose bundle still carries exactly the
-- shipped state (md5). A deleted one is not recreated, a changed one stays
-- in place; the migration reports both. Templates saved by the customer remain untouched, and apps
-- that were created from the old version are copies — they do not change.
`
  : `-- ${ziel.split('/').pop()}
-- Generated by db/templates/seed-templates.mjs --nur ${AUSWAHL.map((t) => `"${t.name}"`).join(' ')}
-- (ADR 0067). Only the named templates — the others are in the earlier seed migrations
-- and were partly changed there directly afterwards (mig. 112).
--
-- Idempotent: INSERT only if the name is missing; the UPDATE lifts an existing factory template
-- (created_by = 'system') to this state. Templates saved by the customer remain untouched.
`;

const sql = nur.length ? `${KOPF_AUSWAHL}\n${blocks}\n` : `-- 110_seed_substantial_app_templates.sql
-- Ab-Werk-Vorlagen mit Substanz (ADR 0067).
--
-- Die bisherigen Seeds (052/072) waren Hüllen: Das ausgelieferte „KPI-Dashboard" bestand aus einer
-- kpi-Kachel und einem chart — BEIDE OHNE DATENQUELLE, ohne Layout, ohne Collection. Wer eine
-- solche Vorlage instanziierte, sah zwei leere Kästen und konnte nicht unterscheiden, ob er etwas
-- falsch gemacht hatte oder das Produkt nichts kann. Genau an dieser Stelle entsteht der erste
-- Eindruck der Plattform.
--
-- Jede Vorlage hier bringt mit: typisiertes Collection-Schema, Grid-Layout, konfigurierte Tabelle
-- (Spalten, Formatter, Filter, Summen, bedingte Zeilenfarben), ein Anlage-Formular,
-- Endnutzer-Seitenhilfe (meta.help) und kuratierte Beispieldaten (sampleRecords, ADR 0067) —
-- damit die App vom ersten Klick an etwas zeigt.
--
-- Idempotent: INSERT nur, wenn der Name fehlt; das anschließende UPDATE hebt eine bereits
-- vorhandene Ab-Werk-Vorlage (created_by = 'system') auf den aktuellen Stand. Vom Kunden
-- gespeicherte Vorlagen werden nie angefasst.
--
-- Die drei dünnen Vorlagen aus 052 werden NICHT gelöscht: Eine Instanz kann Apps aus ihnen
-- erzeugt haben, und ein Seed darf keine Bibliothek beschneiden, in der jemand arbeitet.
-- Ersetzt werden nur die gleichnamigen (Kontaktverwaltung).

${blocks}
`;

writeFileSync(ziel, sql, 'utf8');
console.log(`\n→ ${ziel} geschrieben (${(sql.length / 1024).toFixed(1)} KB)`);
