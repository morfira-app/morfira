import type { ContextTree } from '@morfira/types';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import type { Ansicht } from '../seitenrecht/ansicht.js';
import { sichtbareSeiten } from '../seitenrecht/sichtbar.js';
import { tabellenDerSeiten } from '../seitenrecht/tabellen.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import { renameAnchorsInCore, type AnchorFollow } from './anchor-follow.js';
import { ANCHOR_PROPERTY, appAnchor, fieldAnchor, parseAnchor, tableAnchor } from './anchors.js';
import { coreFehler, zugang } from './context.js';

/**
 * How much knowledge hangs on the tables, and which anchors point into nothing (Knowledge expansion M4b,
 * ADR 0350; Core ADR-063).
 *
 * The question needs both halves: **Core** knows the anchors (`data_ref` in the notes), **Apps**
 * knows the tables. Neither side alone can say whether `app:dach/auftrag` still means something. So
 * Apps asks Core for the count per anchor (`GET /notes/properties?key=data_ref`, over the
 * visible holdings of the human) and puts it next to its own inventory. Core stays unchanged for this,
 * and Apps sends its inventory nowhere where it could go stale.
 *
 * - **Coverage**: per table the notes on it, on its fields and on its records. Only tables
 *   that the human gets to see in their apps are counted (ADR 0166, 0332).
 * - **Dead anchors**: a value whose app, table or field does not exist, or that is not an anchor
 *   at all. It is reported at the **shortest** dead place: `app:alt/auftraege#A-1` and
 *   `app:alt/auftraege` are one finding, `app:alt`. A record is never reported as dead — a
 *   completed order is deleted, the knowledge about the customer is still correct.
 * - **Re-hanging**: a dead anchor arises mainly when Core was unreachable on renaming
 *   (carrying along is advisory, ADR 0349). An administrator hangs it here on an existing
 *   place of the same level — via the same route as renaming.
 */

/** What exists in Apps: per short code the tables, per table the fields. */
export interface Inventar {
  apps: Map<string, { id: number; name: string; tables: Map<string, Set<string>> }>;
}

export type DeadReason = 'app' | 'table' | 'field' | 'form';

/** The shortest dead place of a value — or `null` if it means something existing. */
export interface DeadRoot {
  anchor: string;
  reason: DeadReason;
}

export interface AnchorCount {
  value: string;
  count: number;
}

export interface TableCoverage {
  table: string;
  /** Notes with the table anchor (every note about a field or record carries it too). */
  notes: number;
  fieldCount: number;
  fields: Array<{ name: string; notes: number }>;
  /** Records on which at least one note hangs. */
  records: number;
}

export interface AppCoverage {
  slug: string;
  name: string;
  tables: TableCoverage[];
}

export interface DeadAnchor {
  anchor: string;
  reason: DeadReason;
  notes: Array<{ id: string; title: string }>;
  /** More notes than the list shows. */
  more: boolean;
  /** Existing places of the same level — only for those who may re-hang. */
  candidates?: string[];
}

export interface KnowledgeCoverage {
  configured: boolean;
  tables: number;
  withKnowledge: number;
  apps: AppCoverage[];
  dead: DeadAnchor[];
  /** More dead anchors than the list shows. */
  deadTruncated: boolean;
  canRetarget: boolean;
}

/** Nobody reads more findings in one go; the rest follow after the cleanup. */
const MAX_DEAD = 30;
/** Per finding this many values that are asked about notes (`app:alt/a`, `app:alt/b` …). */
const MAX_VALUES_PER_DEAD = 5;
const NOTES_PER_DEAD = 20;
const MAX_CANDIDATES = 200;

/** The inventory from the database: every app with its tables and their fields. */
export async function ladeInventar(): Promise<Inventar> {
  const { rows } = await pool.query<{
    id: number;
    slug: string;
    name: string;
    collection: string | null;
    fields: unknown;
  }>(
    `SELECT a.id, a.slug, a.name, s.collection, s.fields
       FROM app.application a
       LEFT JOIN app.application_record_schema s ON s.app_id = a.id
      ORDER BY a.name, s.collection`
  );
  const apps: Inventar['apps'] = new Map();
  for (const r of rows) {
    let app = apps.get(r.slug);
    if (!app) {
      app = { id: r.id, name: r.name, tables: new Map() };
      apps.set(r.slug, app);
    }
    if (!r.collection) continue;
    const felder = Array.isArray(r.fields) ? (r.fields as Array<{ name?: unknown }>) : [];
    app.tables.set(
      r.collection,
      new Set(felder.map((f) => (typeof f.name === 'string' ? f.name : '')).filter(Boolean))
    );
  }
  return { apps };
}

/** Where a value points into nothing — at the shortest place (pure). */
export function deadRoot(value: string, inv: Inventar): DeadRoot | null {
  const p = parseAnchor(value);
  if (!p) return { anchor: value.trim(), reason: 'form' };
  const app = inv.apps.get(p.slug);
  if (!app) return { anchor: appAnchor(p.slug), reason: 'app' };
  if (!p.table) return null;
  const felder = app.tables.get(p.table);
  if (!felder) return { anchor: tableAnchor({ slug: p.slug, table: p.table }), reason: 'table' };
  if (p.field && !felder.has(p.field)) {
    return { anchor: fieldAnchor({ slug: p.slug, table: p.table }, p.field), reason: 'field' };
  }
  return null;
}

const REASON_ORDER: Record<DeadReason, number> = { app: 0, table: 1, field: 2, form: 3 };

/** The dead anchors, per shortest dead place with the values that belong there (pure). */
export function deadGroups(
  counts: readonly AnchorCount[],
  inv: Inventar
): Array<DeadRoot & { values: string[] }> {
  const groups = new Map<string, DeadRoot & { values: string[] }>();
  for (const { value } of counts) {
    const root = deadRoot(value, inv);
    if (!root) continue;
    const g = groups.get(root.anchor) ?? { ...root, values: [] };
    // The value of the dead place itself first — it hits the most notes.
    if (value.trim() === root.anchor) g.values.unshift(value);
    else g.values.push(value);
    groups.set(root.anchor, g);
  }
  return [...groups.values()].sort(
    (a, b) => REASON_ORDER[a.reason] - REASON_ORDER[b.reason] || a.anchor.localeCompare(b.anchor)
  );
}

/** Which tables someone gets to see per app: `'all'` or the ones shown. */
export type Sichtbar = Map<string, 'all' | Set<string>>;

/** The coverage per table, only over what `sichtbar` allows (pure). */
export function coverageOf(
  counts: readonly AnchorCount[],
  inv: Inventar,
  sichtbar: Sichtbar
): { apps: AppCoverage[]; tables: number; withKnowledge: number } {
  const zahl = new Map<string, number>();
  for (const { value, count } of counts) zahl.set(value.trim(), (zahl.get(value.trim()) ?? 0) + count);
  const datensaetze = new Map<string, number>();
  for (const value of zahl.keys()) {
    const p = parseAnchor(value);
    if (!p?.table || !p.recordKey) continue;
    const t = tableAnchor({ slug: p.slug, table: p.table });
    datensaetze.set(t, (datensaetze.get(t) ?? 0) + 1);
  }

  const apps: AppCoverage[] = [];
  let tables = 0;
  let withKnowledge = 0;
  for (const [slug, app] of inv.apps) {
    const erlaubt = sichtbar.get(slug);
    if (!erlaubt) continue;
    const zeilen: TableCoverage[] = [];
    for (const [table, felder] of app.tables) {
      if (erlaubt !== 'all' && !erlaubt.has(table)) continue;
      const t = tableAnchor({ slug, table });
      const fields = [...felder]
        .map((name) => ({ name, notes: zahl.get(fieldAnchor({ slug, table }, name)) ?? 0 }))
        .filter((f) => f.notes > 0)
        .sort((a, b) => b.notes - a.notes || a.name.localeCompare(b.name));
      const zeile: TableCoverage = {
        table,
        notes: zahl.get(t) ?? 0,
        fieldCount: felder.size,
        fields,
        records: datensaetze.get(t) ?? 0,
      };
      tables += 1;
      // Even a handwritten note that names only the field is knowledge about the table.
      if (zeile.notes > 0 || zeile.fields.length > 0 || zeile.records > 0) withKnowledge += 1;
      zeilen.push(zeile);
    }
    if (zeilen.length > 0) apps.push({ slug, name: app.name, tables: zeilen });
  }
  return { apps, tables, withKnowledge };
}

/** Existing places of the same level as `root` — the selection when re-hanging (pure). */
export function candidatesFor(root: DeadRoot, inv: Inventar): string[] {
  const out: string[] = [];
  if (root.reason === 'app') {
    for (const slug of inv.apps.keys()) out.push(appAnchor(slug));
  } else if (root.reason === 'table') {
    // First the tables of the same app: usually the rename happened there.
    const eigene = parseAnchor(root.anchor)?.slug;
    const alle: string[] = [];
    for (const [slug, app] of inv.apps) {
      for (const table of app.tables.keys()) {
        (slug === eigene ? out : alle).push(tableAnchor({ slug, table }));
      }
    }
    out.push(...alle);
  } else if (root.reason === 'field') {
    const p = parseAnchor(root.anchor);
    const felder = p?.table ? inv.apps.get(p.slug)?.tables.get(p.table) : undefined;
    for (const f of felder ?? []) out.push(fieldAnchor({ slug: p!.slug, table: p!.table! }, f));
  }
  return out.slice(0, MAX_CANDIDATES);
}

export type Auth = { isAdmin: boolean; username: string; ansicht?: Ansicht | undefined };

/**
 * What someone gets to see per app: the global admin everything; otherwise only apps in which they have a
 * role, and there the tables that one of their visible pages shows — whoever sees all pages
 * (app manager) all. A table that the business role hides from them is not here.
 */
export async function sichtbareTabellen(auth: Auth, inv: Inventar): Promise<Sichtbar> {
  const out: Sichtbar = new Map();
  if (auth.isAdmin) {
    for (const slug of inv.apps.keys()) out.set(slug, 'all');
    return out;
  }
  const { rows } = await pool.query<{ app_id: number }>(
    'SELECT app_id FROM app.application_user_role WHERE username = $1',
    [auth.username]
  );
  const mitRolle = new Set(rows.map((r) => r.app_id));
  for (const [slug, app] of inv.apps) {
    if (!mitRolle.has(app.id) || app.tables.size === 0) continue;
    const sicht = await sichtbareSeiten(app.id, auth);
    out.set(slug, sicht === 'alle' ? 'all' : (await tabellenDerSeiten(app.id, sicht)).gezeigt);
  }
  return out;
}

/** The coverage and the dead anchors — over the visible holdings of the human in Core. */
export async function knowledgeCoverage(
  appId: number,
  context: ContextTree,
  auth: Auth
): Promise<KnowledgeCoverage> {
  const leer: KnowledgeCoverage = {
    configured: false,
    tables: 0,
    withKnowledge: 0,
    apps: [],
    dead: [],
    deadTruncated: false,
    canRetarget: false,
  };
  const z = await zugang(appId, context);
  if (!z) return leer;

  const res = await requestHttpConnectorJson(appId, z.connectorId, {
    path:
      `/api/v1/notes/properties?collection=${encodeURIComponent(z.collection)}` +
      `&key=${encodeURIComponent(ANCHOR_PROPERTY)}`,
    headers: endUserHeaders(),
  });
  if (res.status !== 200) throw coreFehler(res.status, res.data, 'Wissen konnte nicht geladen werden');
  const counts: AnchorCount[] = (Array.isArray(res.data) ? (res.data as unknown[]) : [])
    .map((row) => row as Record<string, unknown>)
    .filter((row) => typeof row['value'] === 'string' && row['value'].trim() !== '')
    .map((row) => ({ value: String(row['value']), count: Number(row['count'] ?? 0) || 0 }));

  const inv = await ladeInventar();
  const { apps, tables, withKnowledge } = coverageOf(counts, inv, await sichtbareTabellen(auth, inv));

  const groups = deadGroups(counts, inv);
  const dead: DeadAnchor[] = [];
  for (const g of groups.slice(0, MAX_DEAD)) {
    const gesehen = new Map<string, string>();
    let more = false;
    for (const value of g.values.slice(0, MAX_VALUES_PER_DEAD)) {
      const liste = await requestHttpConnectorJson(appId, z.connectorId, {
        path:
          `/api/v1/notes?collection=${encodeURIComponent(z.collection)}` +
          `&property=${encodeURIComponent(`${ANCHOR_PROPERTY}=${value}`)}&limit=${NOTES_PER_DEAD}`,
        headers: endUserHeaders(),
      });
      if (liste.status !== 200) {
        throw coreFehler(liste.status, liste.data, 'Wissen konnte nicht geladen werden');
      }
      const zeilen = Array.isArray(liste.data) ? (liste.data as Record<string, unknown>[]) : [];
      if (zeilen.length >= NOTES_PER_DEAD) more = true;
      for (const row of zeilen) {
        const id = String(row['id'] ?? '');
        if (id && !gesehen.has(id)) gesehen.set(id, String(row['title'] ?? ''));
      }
    }
    if (g.values.length > MAX_VALUES_PER_DEAD) more = true;
    const notes = [...gesehen]
      .map(([id, title]) => ({ id, title }))
      .sort((a, b) => a.title.localeCompare(b.title, 'de'))
      .slice(0, NOTES_PER_DEAD);
    dead.push({
      anchor: g.anchor,
      reason: g.reason,
      notes,
      more: more || gesehen.size > NOTES_PER_DEAD,
      ...(auth.isAdmin && g.reason !== 'form' ? { candidates: candidatesFor(g, inv) } : {}),
    });
  }

  return {
    configured: true,
    tables,
    withKnowledge,
    apps,
    dead,
    deadTruncated: groups.length > MAX_DEAD,
    canRetarget: auth.isAdmin,
  };
}

/**
 * Hang a dead anchor on an existing place of the same level — in **every** note, via the
 * Core connection of the instance (like renaming, ADR 0349). Only a dead anchor: a living one
 * is carried along by the rename itself, and here it could otherwise be bent past every rename.
 */
export async function retargetAnchor(from: string, to: string): Promise<AnchorFollow> {
  const inv = await ladeInventar();
  const alt = from.trim();
  const neu = to.trim();
  const root = deadRoot(alt, inv);
  if (!root || root.anchor !== alt || root.reason === 'form') {
    throw new AppError(409, 'CONFLICT', `'${alt}' is not a dead anchor`);
  }
  const ziel = parseAnchor(neu);
  if (!ziel || ziel.recordKey || deadRoot(neu, inv) !== null) {
    throw new AppError(400, 'BAD_REQUEST', `'${neu}' is not an existing app, table or field`);
  }
  const ebene = (p: { table?: string; field?: string }) => (p.field ? 2 : p.table ? 1 : 0);
  if (ebene(parseAnchor(alt)!) !== ebene(ziel)) {
    throw new AppError(400, 'BAD_REQUEST', 'An anchor moves only to the same level');
  }
  const result = await renameAnchorsInCore(alt, neu);
  if (result.status === 'no-core') {
    throw new AppError(409, 'CONFLICT', 'No connection to Morfira Core is set up');
  }
  if (result.status === 'failed') {
    throw new AppError(
      502,
      'CONNECTOR_ERROR',
      `Morfira Core did not move the anchor (${result.reason})`
    );
  }
  return result;
}
