import type { ContextTree } from '@morfira/types';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { knowledgeConfig } from '../assistant/knowledge-search.js';
import { connectorIdByName, requestHttpConnectorJson } from '../http-connectors/service.js';
import {
  ANCHOR_PROPERTY,
  anchorFrontmatter,
  anchorsFor,
  levelOf,
  recordAnchor,
  tableAnchor,
  type AnchorLevel,
  type AnchorTarget,
} from './anchors.js';

/**
 * Knowledge at the place of work (Knowledge expansion M4, ADR 0349; Core ADR-063): the notes about a table,
 * a field or a record — read and created **from within the business app**.
 *
 * Like the user assistant (ADR 0159) this is a **facade** over Core: the same connector,
 * the same scope (`WISSEN_CONNECTOR`, `WISSEN_COLLECTION`), the identity of the human travels along
 * (ADR 0156). What they see and may create is decided by Core; without the two variables there is
 * no knowledge at the place of work, and the element says so instead of silently staying empty.
 *
 * The address is built by **the server**: short code of the app from the database, table and field checked. A
 * request can thus only ask for the knowledge of its own app, never for `app:lohn/…`.
 */

export interface ContextNote {
  id: string;
  title: string;
  folder: string | null;
  /** How precisely the note hangs here: on the record, on a field or on the table. */
  level: AnchorLevel;
  /** The fields it hangs on (only `level: 'field'`). */
  fields: string[];
  visibility: 'shared' | 'private';
  reviewedAt: string | null;
  updatedAt: string | null;
}

export interface ContextNotes {
  /** `false`: the app has set up no knowledge (the two variables are missing). */
  configured: boolean;
  /** The address that a new note would get — for the display and the button. */
  anchor: string;
  notes: ContextNote[];
}

const NAME = /^[a-z][a-z0-9_]{0,62}$/;
/** A record key without line break and without `#` (Core ADR-063). */
const RECORD_KEY = /^[^#\r\n]{1,200}$/;
/** No page margin shows more; a table with a hundred notes is a case for the Knowledge app. */
const MAX_NOTES = 50;

/**
 * The address for table, field and record — with the short code of the app that owns the table.
 * `stammdaten.kunden` (table of another app via a grant, ADR 0217) hangs on that app.
 */
export async function resolveTarget(
  appId: number,
  collection: string,
  field?: string,
  recordKey?: string
): Promise<AnchorTarget> {
  const [qualifier, name] = collection.includes('.')
    ? (collection.split('.', 2) as [string, string])
    : [null, collection];
  if (!NAME.test(name) || (qualifier !== null && !NAME.test(qualifier))) {
    throw new AppError(400, 'BAD_REQUEST', `'${collection}' is not a table name`);
  }
  if (field !== undefined && !NAME.test(field)) {
    throw new AppError(400, 'BAD_REQUEST', `'${field}' is not a field name`);
  }
  if (recordKey !== undefined && !RECORD_KEY.test(recordKey)) {
    throw new AppError(400, 'BAD_REQUEST', 'The record key cannot be used as an address');
  }
  const res = await pool.query<{ slug: string }>(
    qualifier === null
      ? 'SELECT slug FROM app.application WHERE id = $1'
      : 'SELECT slug FROM app.application WHERE db_schema = $1',
    [qualifier ?? appId]
  );
  const slug = res.rows[0]?.slug;
  if (!slug) throw new AppError(404, 'NOT_FOUND', `No app owns the table '${collection}'`);
  return {
    slug,
    table: name,
    ...(field ? { field } : {}),
    ...(recordKey ? { recordKey } : {}),
  };
}

export function coreFehler(status: number, data: unknown, fallback: string): AppError {
  const body = (data ?? {}) as Record<string, unknown>;
  const message = typeof body['message'] === 'string' ? body['message'] : fallback;
  if (status === 403) return new AppError(403, 'FORBIDDEN', message);
  if (status === 404) return new AppError(404, 'NOT_FOUND', message);
  if (status === 409) return new AppError(409, 'CONFLICT', message);
  return new AppError(400, 'CONNECTOR_ERROR', `${message} (HTTP ${status})`);
}

export async function zugang(
  appId: number,
  context: ContextTree
): Promise<{ connectorId: number; collection: string } | null> {
  const cfg = knowledgeConfig(context);
  if (!cfg) return null;
  return { connectorId: await connectorIdByName(appId, cfg.connector), collection: cfg.collection };
}

const RANG: Record<AnchorLevel, number> = { record: 0, field: 1, table: 2 };

/** The notes about `target` — on the record first, then on the field, then on the table. */
export async function contextNotes(
  appId: number,
  context: ContextTree,
  target: AnchorTarget
): Promise<ContextNotes> {
  const naechste = anchorsFor(target).at(-1) ?? tableAnchor(target);
  const z = await zugang(appId, context);
  if (!z) return { configured: false, anchor: naechste, notes: [] };

  const anker = [tableAnchor(target)];
  if (target.recordKey) anker.unshift(recordAnchor(target, target.recordKey));
  const gesehen = new Map<string, ContextNote>();
  for (const a of anker) {
    const pfad =
      `/api/v1/notes?collection=${encodeURIComponent(z.collection)}` +
      `&property=${encodeURIComponent(`${ANCHOR_PROPERTY}=${a}`)}&limit=${MAX_NOTES}`;
    const res = await requestHttpConnectorJson(appId, z.connectorId, {
      path: pfad,
      headers: endUserHeaders(),
    });
    if (res.status !== 200) throw coreFehler(res.status, res.data, 'Wissen konnte nicht geladen werden');
    for (const row of Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : []) {
      const id = String(row['id'] ?? '');
      const stufe = levelOf(row['properties'], target);
      if (!id || !stufe || gesehen.has(id)) continue;
      gesehen.set(id, {
        id,
        title: String(row['title'] ?? ''),
        folder: typeof row['folder'] === 'string' ? row['folder'] : null,
        level: stufe.level,
        fields: stufe.fields,
        visibility: row['visibility'] === 'private' ? 'private' : 'shared',
        reviewedAt: typeof row['reviewed_at'] === 'string' ? row['reviewed_at'] : null,
        updatedAt: typeof row['updated_at'] === 'string' ? row['updated_at'] : null,
      });
    }
  }
  const zumFeld = (n: ContextNote) => (target.field && n.fields.includes(target.field) ? 0 : 1);
  const notes = [...gesehen.values()]
    .sort(
      (a, b) =>
        RANG[a.level] - RANG[b.level] ||
        zumFeld(a) - zumFeld(b) ||
        a.title.localeCompare(b.title, 'de')
    )
    .slice(0, MAX_NOTES);
  return { configured: true, anchor: naechste, notes };
}

/**
 * The text for reading at the place of work: without frontmatter (the anchors are technical) and without a first
 * heading that merely repeats the title — it is already in the line above.
 */
export function readableBody(body: string, title: string): string {
  const m = /^---\s*\n[\s\S]*?\n---\s*(?:\n|$)/.exec(body);
  const text = (m ? body.slice(m[0].length) : body).replace(/^\s+/, '');
  const h1 = /^#\s+(.+?)\s*(?:\n|$)/.exec(text);
  const wiederholt = h1 !== null && (h1[1] ?? '').trim() === title.trim();
  return wiederholt ? text.slice(h1[0].length).replace(/^\s+/, '') : text;
}

/**
 * A note for reading at the place of work — but only if it belongs to `target`. Otherwise the
 * route could deliver every visible note, and the mask (ADR 0166) would stand only at the element.
 */
export async function readContextNote(
  appId: number,
  context: ContextTree,
  target: AnchorTarget,
  noteId: string
): Promise<{ id: string; title: string; bodyMd: string; updatedAt: string | null }> {
  if (!/^[0-9a-f-]{36}$/i.test(noteId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid note id');
  const z = await zugang(appId, context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const res = await requestHttpConnectorJson(appId, z.connectorId, {
    path: `/api/v1/notes/${noteId}`,
    headers: endUserHeaders(),
  });
  if (res.status !== 200) throw coreFehler(res.status, res.data, 'Notiz konnte nicht geladen werden');
  const row = (res.data ?? {}) as Record<string, unknown>;
  if (!levelOf(row['properties'], target)) {
    throw new AppError(404, 'NOT_FOUND', 'This note does not belong here');
  }
  const title = String(row['title'] ?? '');
  return {
    id: noteId,
    title,
    bodyMd: readableBody(String(row['body_md'] ?? ''), title),
    updatedAt: typeof row['updated_at'] === 'string' ? row['updated_at'] : null,
  };
}

/** A new note about `target` — with all anchors in the frontmatter and the title as heading. */
export async function createContextNote(
  appId: number,
  context: ContextTree,
  target: AnchorTarget,
  title: string
): Promise<{ id: string; title: string }> {
  const titel = title.trim();
  if (!titel || titel.length > 200) throw new AppError(400, 'BAD_REQUEST', 'A title is required');
  const z = await zugang(appId, context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const res = await requestHttpConnectorJson(appId, z.connectorId, {
    method: 'POST',
    path: '/api/v1/notes',
    body: {
      collection: z.collection,
      title: titel,
      body_md: `${anchorFrontmatter(anchorsFor(target))}# ${titel}\n\n`,
      visibility: 'shared',
    },
    headers: endUserHeaders(),
  });
  if (res.status !== 201 && res.status !== 200) {
    throw coreFehler(res.status, res.data, 'Notiz konnte nicht angelegt werden');
  }
  const row = (res.data ?? {}) as Record<string, unknown>;
  return { id: String(row['id'] ?? ''), title: String(row['title'] ?? titel) };
}
