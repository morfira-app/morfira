import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Guard for ADR 0144/0146: **the diagnostic queries name only columns that exist.**
 *
 * The occasion is a bug from operations, not from theory. The thread endpoint
 * (`/api/admin/diagnostics/requests/:id`) answered with 500 on a production instance:
 * `column "created_at" does not exist`. The table `ai_run` calls its times `started_at` and
 * `finished_at` (migration 135) — the four logs that the thread merges simply do **not** name
 * their columns consistently.
 *
 * Nobody would have noticed: backend tests mock `db/pool.js` (the fixed convention of this
 * project, and it is right — otherwise every test would need a database). A mocked
 * query, however, checks **only the caller**, never the query. Every typo in a column name
 * falls into exactly this gap.
 *
 * This test closes it for the diagnostic modules without needing a database: it reads the
 * columns from the **migrations** (the only truth about the schema) and compares them with
 * the identifiers in the queries. Honest limit: it does not understand SQL, but
 * checks the column lists and `ORDER BY` names — exactly the places where the bug arose.
 */

const WURZEL = resolve(import.meta.dirname, '../../../..');
const MIGRATIONEN = join(WURZEL, 'db/migrations');

/** The modules checked: everything that reads the thread's logs. */
const MODULE = [
  'src/services/diagnostics/error-buffer.ts',
  'src/services/ai/tools-diagnostics.ts',
];

/** SQL words that may appear in a column list without being a column. */
const KEINE_SPALTE = new Set([
  'select',
  'distinct',
  'as',
  'case',
  'when',
  'then',
  'else',
  'end',
  'null',
  'true',
  'false',
  'and',
  'or',
  'asc',
  'desc',
  'count',
  'left',
  'coalesce',
  'jsonb_array_length',
]);

/** Columns per table from the migrations — `CREATE TABLE` bodies plus every `ADD COLUMN`. */
function spaltenAusMigrationen(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const merke = (tabelle: string, spalte: string) => {
    const key = tabelle.replace(/^app\./, '');
    if (!out.has(key)) out.set(key, new Set());
    out.get(key)!.add(spalte);
  };

  for (const datei of readdirSync(MIGRATIONEN).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(MIGRATIONEN, datei), 'utf8');

    for (const treffer of sql.matchAll(
      /CREATE TABLE (?:IF NOT EXISTS )?(app\.[a-z_]+)\s*\(([\s\S]*?)\n\s*\);/gi
    )) {
      const tabelle = treffer[1]!;
      for (const zeile of (treffer[2] ?? '').split('\n')) {
        const sauber = zeile.trim().replace(/^--.*/, '');
        const spalte = /^([a-z_]+)\s+[A-Za-z]/.exec(sauber);
        // Table constraints begin with a keyword, not with a column name.
        if (spalte && !/^(constraint|primary|unique|foreign|check|exclude)$/i.test(spalte[1]!)) {
          merke(tabelle, spalte[1]!);
        }
      }
    }

    for (const treffer of sql.matchAll(
      /ALTER TABLE (app\.[a-z_]+)\s+ADD COLUMN (?:IF NOT EXISTS )?([a-z_]+)/gi
    )) {
      merke(treffer[1]!, treffer[2]!);
    }
  }
  return out;
}

/**
 * Strip comment lines before searching.
 *
 * They appear both as a JS comment above a query and as `--` inside it — and they
 * contain prose **and backticks** on which the search would otherwise get stuck. Whole lines, not
 * line remnants: a `//` in the middle of a URL is not a comment.
 */
function ohneKommentare(quelle: string): string {
  return quelle
    .split('\n')
    .filter((z) => !/^\s*(\/\/|--)/.test(z))
    .join('\n');
}

/** The queries of a module: text between `SELECT` and `FROM app.<table>`, plus `ORDER BY`. */
interface Abfrage {
  tabelle: string;
  spalten: string[];
}

function abfragen(roh: string): Abfrage[] {
  const quelle = ohneKommentare(roh);
  const out: Abfrage[] = [];

  /**
   * The search is in **template literals that begin with `SELECT`** — not in the whole module.
   *
   * The first attempt searched freely for `SELECT … FROM app.…` and promptly found the description
   * of a tool that contains an example `SELECT`. A guard that mistakes prose for SQL
   * reports nonsense — and is switched off after the second false alarm.
   */
  for (const literal of quelle.match(/`[^`]*`/g) ?? []) {
    const sql = literal.slice(1, -1);
    if (!/^\s*SELECT/i.test(sql)) continue;
    const teile = /^\s*SELECT([\s\S]*?)FROM\s+(app\.[a-z_]+)([\s\S]*)$/i.exec(sql);
    if (!teile) continue;

    const spalten = new Set<string>();
    for (const stueck of (teile[1] ?? '').split(',')) {
      // Take out aliases (`… AS foo`) and function arguments: what is checked is the identifier on the left.
      const ohneAlias = stueck.split(/\bAS\b/i)[0] ?? '';
      for (const wort of ohneAlias.match(/[a-z_]+/gi) ?? []) {
        if (!KEINE_SPALTE.has(wort.toLowerCase())) spalten.add(wort.toLowerCase());
      }
    }

    const orderBy = /ORDER BY\s+([a-z_]+)/i.exec(teile[3] ?? '');
    if (orderBy) spalten.add(orderBy[1]!.toLowerCase());

    out.push({ tabelle: teile[2]!.replace(/^app\./, ''), spalten: [...spalten] });
  }
  return out;
}

describe('Diagnose-Abfragen ↔ Migrationen', () => {
  const schema = spaltenAusMigrationen();

  it('liest die Migrationen überhaupt (Annahme des Tests intakt)', () => {
    // If reading breaks, the test is silently worthless — hence the counter-check first.
    expect(schema.get('ai_run')).toBeDefined();
    expect([...(schema.get('ai_run') ?? [])]).toEqual(
      expect.arrayContaining(['started_at', 'finished_at', 'request_id'])
    );
    expect(schema.get('diagnostic_error')?.has('at')).toBe(true);
  });

  it('kennt den Fehler, der diesen Test ausgelöst hat: `ai_run` hat kein `created_at`', () => {
    expect(schema.get('ai_run')?.has('created_at')).toBe(false);
    // …while `application_event` has exactly this column. That is the reason for the 500:
    // dieselbe Abfrage-Vorlage, zwei verschiedene Tabellen-Konventionen.
    expect(schema.get('application_event')?.has('created_at')).toBe(true);
  });

  it.each(MODULE)('%s nennt nur Spalten, die es gibt', (modul) => {
    const quelle = readFileSync(join(WURZEL, 'apps/backend', modul), 'utf8');
    const gefunden = abfragen(quelle);
    expect(gefunden.length, `keine Abfrage in ${modul} erkannt`).toBeGreaterThan(0);

    const verstoesse: string[] = [];
    for (const a of gefunden) {
      const bekannt = schema.get(a.tabelle);
      if (!bekannt) {
        verstoesse.push(`${a.tabelle}: Tabelle nicht in den Migrationen`);
        continue;
      }
      for (const spalte of a.spalten) {
        if (!bekannt.has(spalte)) verstoesse.push(`${a.tabelle}.${spalte}`);
      }
    }
    expect(verstoesse).toEqual([]);
  });
});
