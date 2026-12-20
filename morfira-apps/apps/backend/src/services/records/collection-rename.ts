import { renameSchemaInSql } from './sql-schema-rename.js';
import { renameTableInSql } from './sql-table-rename.js';

/**
 * Where a configuration carries the name of a collection — and how it moves along on renaming
 * (ADR 0235). **Pure**: the service `renameCollection` fetches
 * the configurations, this module rewrites them, and the same logic translates a bundle with the old name
 * when a version is rolled back (E5b-1).
 *
 * The name sits at places that can be recognized by their **shape**, no matter how deep they lie
 * (data sources also exist in field option sources, steps also in `for_each`/`try`):
 *
 * | Shape | Place |
 * |---|---|
 * | Data source `type: 'record'` | `collection` |
 * | Steps `upsert_record`, `delete_record`, `query_records`, `import_file` | `collection` |
 * | Entry in `lookups` | `collection` |
 * | Field reference `reference` | `collection` |
 * | Table write target (ADR 0228) | `targetCollection` |
 * | Element `record-form`, `record-history`, `knowledge-context` | `config.collection` |
 * | Element `search` | `config.collections` (comma list) |
 * | Data source `type: 'sql'`, steps `query`/`write`, elements `sql-editor`/`sql-builder` | SQL text |
 * | Element `sql-builder` | `config.model` (query designer) |
 *
 * **Which app is meant:** a name without a schema means the collection of the app that the
 * configuration belongs to; a workflow step names it with `targetAppId`. Only there is an
 * unqualified name renamed — in every other app only the schema-qualified reference
 * (`kino.filme`, via a grant: in SQL as well as a collection name, ADR 0236). SQL against an
 * external connection stays untouched.
 *
 * **Schema instead of table (ADR 0269):** with a `SchemaRenameTarget` the qualifier of an
 * app moves along — `kino.filme` → `lichtspiel.filme` as a collection name as well as in SQL, `schema` in the
 * query designer — in every app. Unqualified names stay as they are: they mean the own
 * table via the search path, and that follows the new schema.
 */

export interface RenameTarget {
  appId: number;
  /** DB schema of the app (`application.db_schema`). */
  schema: string;
  from: string;
  to: string;
}

/** An app schema gets a new name (ADR 0269). */
export interface SchemaRenameTarget {
  kind: 'schema';
  appId: number;
  from: string;
  to: string;
}

export type AnyRenameTarget = RenameTarget | SchemaRenameTarget;

const isSchemaTarget = (t: AnyRenameTarget): t is SchemaRenameTarget =>
  'kind' in t && t.kind === 'schema';

/** `kino.filme` → `lichtspiel.filme`; `null` if the name is not in the old schema. */
function requalify(value: string, t: SchemaRenameTarget): string | null {
  const dot = value.indexOf('.');
  if (dot <= 0 || value.slice(0, dot).toLowerCase() !== t.from.toLowerCase()) return null;
  return `${t.to}${value.slice(dot)}`;
}

export interface RenameFinding {
  /** Path in the configuration, e.g. `config.fields[2].reference.collection`. */
  path: string;
  /**
   * `rewritten` — rewritten; `blocked` — SQL cannot be provably rewritten (O4: the renaming
   * does not happen); `token` — the name only arises at runtime (`${…}`), only reported (E5b-2).
   */
  kind: 'rewritten' | 'blocked' | 'token';
  reason?: 'parse' | 'ambiguous';
  sql?: boolean;
}

export interface RewriteResult<T> {
  value: T;
  changed: boolean;
  findings: RenameFinding[];
}

const RECORD_STEPS = new Set([
  'upsert_record',
  'delete_record',
  'query_records',
  'import_file',
  'db_transfer',
]);
const COLLECTION_ELEMENTS = new Set(['record-form', 'record-history', 'knowledge-context']);
const SQL_ELEMENTS = new Set(['sql-editor', 'sql-builder']);

type Obj = Record<string, unknown>;

interface Ctx {
  /** App to which an unqualified name belongs (`null`: none — global configuration). */
  app: number | null;
  /** Key under which the object stands (for array entries, that of the array). */
  parentKey: string | null;
  /** Element type if the object is the `config` of an element. */
  elementType: string | null;
}

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Does the object's SQL run against an external connection? (In the bundle the name stands instead of the ID.) */
function external(o: Obj): boolean {
  return o.connectionId != null || o.connectorId != null || o._connectorName != null;
}

class Rewriter {
  findings: RenameFinding[] = [];
  changed = false;
  constructor(private readonly t: AnyRenameTarget) {}

  private note(f: RenameFinding): void {
    this.findings.push(f);
    if (f.kind === 'rewritten') this.changed = true;
  }

  private name(value: string, path: string, own: boolean): string {
    if (isSchemaTarget(this.t)) {
      const next = requalify(value, this.t);
      if (next === null) return value;
      this.note({ path, kind: 'rewritten' });
      return next;
    }
    // Qualified (`kino.filme`, ADR 0236), the name means exactly this table — in every app.
    if (value === `${this.t.schema}.${this.t.from}`) {
      this.note({ path, kind: 'rewritten' });
      return `${this.t.schema}.${this.t.to}`;
    }
    if (!own) return value;
    if (value === this.t.from) {
      this.note({ path, kind: 'rewritten' });
      return this.t.to;
    }
    if (value.includes('${')) this.note({ path, kind: 'token' });
    return value;
  }

  private nameList(value: string, path: string, own: boolean): string {
    const t = this.t;
    if (isSchemaTarget(t)) {
      let moved = false;
      const out = value
        .split(',')
        .map((part) => {
          const next = requalify(part.trim(), t);
          if (next === null) return part;
          moved = true;
          return part.replace(part.trim(), next);
        })
        .join(',');
      if (moved) this.note({ path, kind: 'rewritten' });
      return out;
    }
    if (!own) return value;
    let hit = false;
    const out = value
      .split(',')
      .map((part) => {
        if (part.trim() !== this.t.from) return part;
        hit = true;
        return part.replace(this.t.from, this.t.to);
      })
      .join(',');
    if (hit) this.note({ path, kind: 'rewritten' });
    return out;
  }

  private sql(value: string, path: string, own: boolean): string {
    const res = isSchemaTarget(this.t)
      ? renameSchemaInSql(value, this.t.from, this.t.to)
      : renameTableInSql(value, {
          schema: this.t.schema,
          from: this.t.from,
          to: this.t.to,
          qualifiedOnly: !own,
        });
    if (res.status === 'rewritten') {
      this.note({ path, kind: 'rewritten', sql: true });
      return res.sql;
    }
    if (res.status === 'blocked')
      this.note({ path, kind: 'blocked', reason: res.reason, sql: true });
    return value;
  }

  /**
   * Query designer: rename table references. A reference without an alias gets the **old name
   * as alias** — expressions, conditions and layout keys use `alias || table` as the
   * qualifier and thus stay correct unchanged (`FROM kinofilme filme`).
   */
  private model(value: Obj, path: string, own: boolean): Obj {
    const st = this.t;
    if (isSchemaTarget(st)) {
      // The designer names the schema as its own field — only there does it move along.
      let moved = false;
      const move = (ref: unknown): unknown => {
        if (!isObj(ref) || typeof ref.schema !== 'string') return ref;
        if (ref.schema.toLowerCase() !== st.from.toLowerCase()) return ref;
        moved = true;
        return { ...ref, schema: st.to };
      };
      const out: Obj = { ...value, from: move(value.from), into: move(value.into) };
      if (value.from === undefined) delete out.from;
      if (value.into === undefined) delete out.into;
      if (Array.isArray(value.joins)) out.joins = value.joins.map(move);
      if (!moved) return value;
      this.note({ path, kind: 'rewritten' });
      return out;
    }
    const hits = (ref: unknown): ref is Obj =>
      isObj(ref) &&
      ref.table === st.from &&
      (typeof ref.schema === 'string' ? ref.schema === st.schema : own);
    const rename = (ref: Obj, keepQualifier: boolean): Obj => {
      const next: Obj = { ...ref, table: st.to };
      if (keepQualifier && !ref.alias) next.alias = st.from;
      return next;
    };
    let hit = false;
    const out: Obj = { ...value };
    if (hits(value.from)) {
      out.from = rename(value.from, true);
      hit = true;
    }
    if (Array.isArray(value.joins)) {
      out.joins = value.joins.map((j: unknown) => {
        if (!hits(j)) return j;
        hit = true;
        return rename(j, true);
      });
    }
    // The target of an append query has no qualifier — the columns are target columns.
    if (hits(value.into)) {
      out.into = rename(value.into, false);
      hit = true;
    }
    if (!hit) return value;
    this.note({ path, kind: 'rewritten' });
    return out;
  }

  walk(node: unknown, path: string, ctx: Ctx): unknown {
    if (Array.isArray(node)) {
      return node.map((item, i) => this.walk(item, `${path}[${i}]`, ctx));
    }
    if (!isObj(node)) return node;

    const app = typeof node.targetAppId === 'number' ? node.targetAppId : ctx.app;
    const own = app === this.t.appId;
    const type = typeof node.type === 'string' ? node.type : null;
    const elementType =
      typeof node.element_type === 'string'
        ? node.element_type
        : typeof node.elementType === 'string'
          ? node.elementType
          : null;
    const at = (key: string) => (path ? `${path}.${key}` : key);

    const holdsCollection =
      type === 'record' ||
      (type !== null && RECORD_STEPS.has(type)) ||
      ctx.parentKey === 'lookups' ||
      ctx.parentKey === 'reference' ||
      (ctx.elementType !== null && COLLECTION_ELEMENTS.has(ctx.elementType));
    const holdsSql =
      !external(node) &&
      (type === 'sql' ||
        type === 'query' ||
        type === 'write' ||
        (ctx.elementType !== null && SQL_ELEMENTS.has(ctx.elementType)));

    const out: Obj = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === 'collection' && typeof value === 'string' && holdsCollection) {
        out[key] = this.name(value, at(key), own);
      } else if (key === 'targetCollection' && typeof value === 'string') {
        out[key] = this.name(value, at(key), own);
      } else if (
        key === 'collections' &&
        typeof value === 'string' &&
        ctx.elementType === 'search'
      ) {
        out[key] = this.nameList(value, at(key), own);
      } else if (key === 'query' && typeof value === 'string' && holdsSql) {
        out[key] = this.sql(value, at(key), own);
      } else if (
        key === 'model' &&
        isObj(value) &&
        ctx.elementType === 'sql-builder' &&
        !external(node)
      ) {
        out[key] = this.model(value, at(key), own);
      } else {
        out[key] = this.walk(value, at(key), {
          app,
          parentKey: key,
          elementType: key === 'config' && elementType !== null ? elementType : null,
        });
      }
    }
    return out;
  }
}

/**
 * Rewrites a configuration. `ownerAppId` is the app it belongs to (`null` for workflows —
 * there each step names its target app). For the `config` of an element pass `elementType`;
 * elements in fragments, templates and bundles (`{ element_type, config }`) are recognized by the run itself.
 */
export function rewriteCollectionName<T>(
  value: T,
  target: AnyRenameTarget,
  opts: { ownerAppId: number | null; elementType?: string; path?: string }
): RewriteResult<T> {
  const r = new Rewriter(target);
  const out = r.walk(value, opts.path ?? '', {
    app: opts.ownerAppId,
    parentKey: null,
    elementType: opts.elementType ?? null,
  }) as T;
  return { value: r.changed ? out : value, changed: r.changed, findings: r.findings };
}

/** The parts of an app bundle that carry collection names (excerpt of `AppBundle`). */
interface BundleLike {
  recordSchemas?:
    | Array<{ collection: string; fields: unknown[]; keyField?: string | undefined }>
    | undefined;
  savedQueries?: Array<{ name: string; sql: string }> | undefined;
  pages?: unknown[] | undefined;
  actions?: unknown[] | undefined;
  reports?: unknown[] | undefined;
  fragments?: unknown[] | undefined;
}

/**
 * Translates a bundle that still carries a collection under its old name (E5b-1) — for the
 * rollback of a version that arose before the renaming. SQL that cannot be provably rewritten stays
 * and is reported: the rollback restores an old state, it must not fail because of that.
 */
export function renameInBundle<B extends BundleLike>(
  bundle: B,
  target: RenameTarget
): { bundle: B; findings: RenameFinding[] } {
  const findings: RenameFinding[] = [];
  const part = <T>(value: T, path: string): T => {
    const r = rewriteCollectionName(value, target, { ownerAppId: target.appId, path });
    findings.push(...r.findings);
    return r.value;
  };
  const out: B = { ...bundle };
  if (bundle.recordSchemas) {
    out.recordSchemas = bundle.recordSchemas.map((rs, i) => ({
      ...rs,
      collection: rs.collection === target.from ? target.to : rs.collection,
      fields: part(rs.fields, `recordSchemas[${i}].fields`),
    }));
  }
  if (bundle.savedQueries) {
    out.savedQueries = bundle.savedQueries.map((q, i) => {
      const res = renameTableInSql(q.sql, target);
      const path = `savedQueries[${i}].sql`;
      if (res.status === 'rewritten') {
        findings.push({ path, kind: 'rewritten', sql: true });
        return { ...q, sql: res.sql };
      }
      if (res.status === 'blocked')
        findings.push({ path, kind: 'blocked', reason: res.reason, sql: true });
      return q;
    });
  }
  for (const key of ['pages', 'actions', 'reports', 'fragments'] as const) {
    const value = bundle[key];
    if (value) out[key] = part(value, key);
  }
  return { bundle: out, findings };
}

/**
 * Translates a bundle from the schema of its source app into that of the new app (demo finding EL10).
 *
 * An app whose queries name its own schema (`arch.projekte`) got a new schema on import under a
 * different abbreviation — the SQL kept pointing to the old one and failed under the new app's
 * role (ADR 0216) with `permission denied for schema arch`, on every SQL page. The same path
 * as when renaming an app (ADR 0269): replace, then prove. Unqualified names stay as they
 * are; SQL that cannot be provably rewritten stays and is reported — the import
 * does not fail because of it, it says so.
 */
export function renameSchemaInBundle<B extends BundleLike>(
  bundle: B,
  target: { from: string; to: string }
): { bundle: B; findings: RenameFinding[] } {
  const findings: RenameFinding[] = [];
  if (target.from.toLowerCase() === target.to.toLowerCase()) return { bundle, findings };
  const schemaTarget: SchemaRenameTarget = { kind: 'schema', appId: 0, ...target };
  const part = <T>(value: T, path: string): T => {
    const r = rewriteCollectionName(value, schemaTarget, { ownerAppId: null, path });
    findings.push(...r.findings);
    return r.value;
  };
  const out: B = { ...bundle };
  if (bundle.recordSchemas) {
    out.recordSchemas = bundle.recordSchemas.map((rs, i) => ({
      ...rs,
      fields: part(rs.fields, `recordSchemas[${i}].fields`),
    }));
  }
  if (bundle.savedQueries) {
    out.savedQueries = bundle.savedQueries.map((q, i) => {
      const res = renameSchemaInSql(q.sql, target.from, target.to);
      const path = `savedQueries[${i}].sql`;
      if (res.status === 'rewritten') {
        findings.push({ path, kind: 'rewritten', sql: true });
        return { ...q, sql: res.sql };
      }
      if (res.status === 'blocked')
        findings.push({ path, kind: 'blocked', reason: res.reason, sql: true });
      return q;
    });
  }
  for (const key of ['pages', 'actions', 'reports', 'fragments'] as const) {
    const value = bundle[key];
    if (value) out[key] = part(value, key);
  }
  return { bundle: out, findings };
}
