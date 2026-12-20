import { createHash } from 'node:crypto';
import { pool } from '../db/pool.js';
import { writeVersionSnapshot } from './config-versioning.js';
import { compileStylesheet, StylesheetError } from './stylesheet-compile.js';

/**
 * Management of the released stylesheets (ADR 0095).
 *
 * The four operations are deliberately separate: **save** (compiles and stores),
 * **release** (switches live), **revoke**, **delete**. Saving is not releasing —
 * that is the whole difference between an artifact and an input field.
 */

export interface Stylesheet {
  id: number;
  appId: number | null;
  name: string;
  description: string | null;
  source: string;
  sourceHash: string;
  isActive: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

/** Row → object. `compiled` is deliberately left out: it is output, not editing state. */
function toStylesheet(row: Record<string, unknown>): Stylesheet {
  return {
    id: row['id'] as number,
    appId: (row['app_id'] as number | null) ?? null,
    name: row['name'] as string,
    description: (row['description'] as string | null) ?? null,
    source: row['source'] as string,
    sourceHash: row['source_hash'] as string,
    isActive: row['is_active'] as boolean,
    updatedAt: (row['updated_at'] as Date).toISOString(),
    updatedBy: (row['updated_by'] as string | null) ?? null,
  };
}

const SPALTEN =
  'id, app_id, name, description, source, source_hash, is_active, updated_at, updated_by';

export async function listStylesheets(appId: number | null): Promise<Stylesheet[]> {
  const res = await pool.query(
    appId === null
      ? `SELECT ${SPALTEN} FROM app.application_stylesheet WHERE app_id IS NULL ORDER BY name`
      : `SELECT ${SPALTEN} FROM app.application_stylesheet WHERE app_id = $1 ORDER BY name`,
    appId === null ? [] : [appId]
  );
  return res.rows.map(toStylesheet);
}

export async function getStylesheet(id: number): Promise<Stylesheet | null> {
  const res = await pool.query(`SELECT ${SPALTEN} FROM app.application_stylesheet WHERE id = $1`, [
    id,
  ]);
  return res.rows[0] ? toStylesheet(res.rows[0]) : null;
}

/** The slug of an app — the compiler needs it to form the scope. */
async function appSlug(appId: number | null): Promise<string | null> {
  if (appId === null) return null;
  const res = await pool.query<{ slug: string }>('SELECT slug FROM app.application WHERE id = $1', [
    appId,
  ]);
  const slug = res.rows[0]?.slug;
  if (!slug) throw new StylesheetError('App nicht gefunden');
  return slug;
}

export interface SpeicherEingabe {
  id?: number;
  appId: number | null;
  name: string;
  description?: string | null;
  source: string;
}

/**
 * Saves (and compiles) a stylesheet. **The release state stays untouched** — whoever edits a
 * live stylesheet does not want to ship immediately, and whoever edits a switched-off one
 * does not want to switch it on by accident.
 */
export async function saveStylesheet(
  eingabe: SpeicherEingabe,
  username?: string
): Promise<{ stylesheet: Stylesheet; warnings: string[] }> {
  const slug = await appSlug(eingabe.appId);
  const { compiled, sourceHash, warnings } = compileStylesheet(eingabe.source, slug);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let id = eingabe.id;
    if (id) {
      const res = await client.query(
        `UPDATE app.application_stylesheet
            SET name = $1, description = $2, source = $3, compiled = $4, source_hash = $5,
                updated_at = NOW(), updated_by = $6
          WHERE id = $7
          RETURNING ${SPALTEN}`,
        [
          eingabe.name,
          eingabe.description ?? null,
          eingabe.source,
          compiled,
          sourceHash,
          username ?? null,
          id,
        ]
      );
      if (res.rows.length === 0) throw new StylesheetError('Stylesheet nicht gefunden');
    } else {
      const res = await client.query(
        `INSERT INTO app.application_stylesheet
           (app_id, name, description, source, compiled, source_hash, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
         RETURNING ${SPALTEN}`,
        [
          eingabe.appId,
          eingabe.name,
          eingabe.description ?? null,
          eingabe.source,
          compiled,
          sourceHash,
          username ?? null,
        ]
      );
      id = res.rows[0]!['id'] as number;
    }

    // Snapshot in the same transaction (G4): "that looked different yesterday" stays answerable.
    await writeVersionSnapshot(
      client,
      'stylesheet',
      id as number,
      { source: eingabe.source, sourceHash, name: eingabe.name },
      // The snapshot requires an author. Via the route it is always there; the fallback
      // keeps the chain tight instead of letting the history fail on a missing name.
      username ?? 'system'
    );
    await client.query('COMMIT');
    const gespeichert = await getStylesheet(id!);
    return { stylesheet: gespeichert!, warnings };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Release or revoke. **A scope carries at most one live stylesheet** —
 * two active at the same time would be two opinions about the same surface, and which one wins would depend
 * on the order in the database.
 */
export async function setStylesheetActive(
  id: number,
  aktiv: boolean,
  username?: string
): Promise<Stylesheet | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const aktuell = await client.query<{ app_id: number | null }>(
      'SELECT app_id FROM app.application_stylesheet WHERE id = $1',
      [id]
    );
    if (aktuell.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    if (aktiv) {
      const appId = aktuell.rows[0]!.app_id;
      await client.query(
        appId === null
          ? 'UPDATE app.application_stylesheet SET is_active = false WHERE app_id IS NULL AND id <> $1'
          : 'UPDATE app.application_stylesheet SET is_active = false WHERE app_id = $2 AND id <> $1',
        appId === null ? [id] : [id, appId]
      );
    }
    const res = await client.query(
      `UPDATE app.application_stylesheet
          SET is_active = $2, updated_at = NOW(), updated_by = $3
        WHERE id = $1 RETURNING ${SPALTEN}`,
      [id, aktiv, username ?? null]
    );
    await client.query('COMMIT');
    return toStylesheet(res.rows[0]!);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export async function deleteStylesheet(id: number): Promise<boolean> {
  const res = await pool.query('DELETE FROM app.application_stylesheet WHERE id = $1', [id]);
  return (res.rowCount ?? 0) > 0;
}

/**
 * The shipped CSS for an app: first the instance default, then the app deviation —
 * the same order as in the token cascade, so that the app wins in case of doubt.
 *
 * **Only `compiled`** is shipped. The source text never leaves the server via this route.
 */
export async function getActiveCss(slug: string | null): Promise<{ css: string; etag: string }> {
  const res = await pool.query<{ compiled: string; app_id: number | null }>(
    `SELECT s.compiled, s.app_id
       FROM app.application_stylesheet s
       LEFT JOIN app.application a ON a.id = s.app_id
      WHERE s.is_active = true AND (s.app_id IS NULL OR a.slug = $1)
      ORDER BY s.app_id NULLS FIRST`,
    [slug]
  );
  const css = res.rows.map((r) => r.compiled).join('\n');
  return { css, etag: `"${createHash('sha256').update(css).digest('hex').slice(0, 32)}"` };
}

/** Does this scope carry a live stylesheet? The shell needs it for the frame of reference. */
export async function hasActiveStylesheet(slug: string | null): Promise<boolean> {
  const { css } = await getActiveCss(slug);
  return css.length > 0;
}
