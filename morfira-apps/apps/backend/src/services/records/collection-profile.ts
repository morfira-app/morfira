import { pool } from '../../db/pool.js';
import { feldSicht } from '../ai/app-sicht.js';
import { columnIdent, type CollectionTable } from './collection-table.js';

/**
 * Profile of a collection (ADR 0245): per field, how many records fill it, and for choice fields
 * the count per value. **Facts, no interpretation** — they apply without approval (E3). Values exist only
 * for choice fields (their values are in the schema anyway) and never for confidential fields (E8).
 */
export async function feldProfil(
  table: Pick<CollectionTable, 'ident'>,
  fields: unknown
): Promise<Record<string, { filled: number; values?: Record<string, number> }>> {
  const felder = feldSicht(fields);
  if (felder.length === 0) return {};
  const zaehl = felder.map((f, i) => `count(${columnIdent(f.name)}) AS c${i}`).join(', ');
  const gefuellt = (await pool.query(`SELECT ${zaehl} FROM ${table.ident}`)).rows[0] ?? {};
  const auswahl = felder.filter((f) => f.type === 'select' && !f.sensitivity);
  const verteilungen = await Promise.all(
    auswahl.map((f) =>
      pool.query<{ v: string; n: string }>(
        `SELECT ${columnIdent(f.name)}::text AS v, count(*) AS n FROM ${table.ident}
          WHERE ${columnIdent(f.name)} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 25`
      )
    )
  );
  const profil: Record<string, { filled: number; values?: Record<string, number> }> = {};
  felder.forEach((f, i) => {
    profil[f.name] = { filled: Number((gefuellt as Record<string, unknown>)[`c${i}`] ?? 0) };
  });
  auswahl.forEach((f, i) => {
    profil[f.name]!.values = Object.fromEntries(
      (verteilungen[i]?.rows ?? []).map((r) => [r.v, Number(r.n)])
    );
  });
  return profil;
}
