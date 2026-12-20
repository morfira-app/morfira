import { createRequire } from 'node:module';

import { nenntIdentitaet } from '@morfira/token-resolver';

import type { SeitenElement } from '../seitenrecht/elemente.js';

/**
 * **Which tables a query source shows** — for the "Neu" (New) part of the "Heute" (Today) page (ADR 0556).
 *
 * Many pages do not show their tables through a data source of kind `record`, but through a
 * query (`sql`): a list with references resolved, an overview with totals. Until now such tables were
 * missing in "Neu" (measured 2026-11-29: Dachdeckerei 9 of 13, Dorfladen 3 of 7).
 *
 * **Only for "Neu", not for a person's agent.** `personenTabellenAus` (ADR 0423) stays as it
 * is: what an agent may read with `apps_query_records` does not grow through a query. "Neu"
 * shows only numbers per table, never a record.
 *
 * Three limits, all on the safe side:
 *
 * - **Only the own database.** A query over a connection (`connectionId`) reads a foreign
 *   database; a table of another schema (share of another app) does not count here.
 * - **A query with identity contributes nothing** (`${user.…}`): it may show the person only
 *   their own rows, and a number over the whole table would reveal how much happens with the others. But it
 *   does not take anything away either — the identity often only looks up the person themselves (`mitarbeitende`), and
 *   another page may show the same table unfiltered.
 * - **What the parser does not understand does not count.** No guessing from the text.
 */

const require = createRequire(import.meta.url);
const { Parser } = require('node-sql-parser/build/postgresql') as {
  Parser: new () => {
    astify: (sql: string, opt?: object) => unknown;
    tableList: (sql: string, opt?: object) => string[];
  };
};
const parser = new Parser();
const OPT = { database: 'PostgresQL' };

/** This many queries stay remembered — the daily summary asks the same ones for each person. */
const MERKEN = 500;
const gemerkt = new Map<string, readonly string[] | null>();

/** `${…}` tokens as neutral identifiers — the parser does not know them (like `sql-table-rename.ts`). */
function maskiere(sql: string): string {
  let n = 0;
  return sql.replace(/\$\{[^}]*\}/g, () => `__tok_${n++}__`);
}

/** The names of all `WITH` parts, at any depth — they are named like tables but are not. */
function hilfsNamen(ast: unknown): Set<string> {
  const namen = new Set<string>();
  const besuche = (knoten: unknown, tiefe: number) => {
    if (tiefe > 64 || !knoten || typeof knoten !== 'object') return;
    if (Array.isArray(knoten)) {
      for (const k of knoten) besuche(k, tiefe + 1);
      return;
    }
    const obj = knoten as Record<string, unknown>;
    if (Array.isArray(obj['with'])) {
      for (const w of obj['with'] as Array<{ name?: { value?: unknown } }>) {
        const name = w?.name?.value;
        if (typeof name === 'string') namen.add(name.toLowerCase());
      }
    }
    for (const v of Object.values(obj)) besuche(v, tiefe + 1);
  };
  besuche(ast, 0);
  return namen;
}

/**
 * The tables of the schema `schema` that a query reads (pure) — unqualified or with this
 * schema, without `WITH` parts, lowercase like the tables of the app. `null`: the parser does not
 * understand the query.
 */
export function tabellenDerAbfrage(sql: string, schema: string): readonly string[] | null {
  const schluessel = `${schema}\u0000${sql}`;
  if (gemerkt.has(schluessel)) return gemerkt.get(schluessel) ?? null;

  let tabellen: string[] | null;
  try {
    const text = maskiere(sql);
    const hilfe = hilfsNamen(parser.astify(text, OPT));
    tabellen = [];
    for (const eintrag of parser.tableList(text, OPT)) {
      const [art, db, name] = eintrag.split('::');
      if (art !== 'select' || !name) continue;
      const tabelle = name.toLowerCase();
      const fremd = db !== undefined && db !== 'null' && db.toLowerCase() !== schema.toLowerCase();
      if (fremd || ((db === 'null' || db === undefined) && hilfe.has(tabelle))) continue;
      if (!tabellen.includes(tabelle)) tabellen.push(tabelle);
    }
  } catch {
    tabellen = null;
  }
  if (gemerkt.size >= MERKEN) {
    const aelteste = gemerkt.keys().next().value;
    if (aelteste !== undefined) gemerkt.delete(aelteste);
  }
  gemerkt.set(schluessel, tabellen);
  return tabellen;
}

/**
 * Per element of a visible page, which tables its query shows (pure). Only queries against
 * the own database and without identity; an element without such tables is missing.
 */
export function abfrageTabellen(
  elemente: readonly SeitenElement[],
  schema: string
): Map<SeitenElement, readonly string[]> {
  const out = new Map<SeitenElement, readonly string[]>();
  for (const e of elemente) {
    const ds = e.dataSource;
    if (ds?.['type'] !== 'sql' || ds['connectionId'] != null) continue;
    const sql = ds['query'] ?? ds['connectionQuery'];
    if (typeof sql !== 'string' || sql.trim() === '') continue;
    if (nenntIdentitaet(JSON.stringify(ds))) continue;
    const tabellen = tabellenDerAbfrage(sql, schema);
    if (tabellen && tabellen.length > 0) out.set(e, tabellen);
  }
  return out;
}
