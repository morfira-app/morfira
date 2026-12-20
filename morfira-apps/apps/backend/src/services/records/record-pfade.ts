import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  fieldMap,
  recordSource,
  resolveCollectionTable,
  type CollectionTable,
} from './collection-table.js';
import type { ReferenceLabel } from './reference-lookups.js';

/**
 * **Paths along references** (ADR 0430).
 *
 * “Which customer has the highest open amount?” lies two hops away from the invoices:
 * invoice → order → customer. A path like `auftrag.kd.name` follows **only** fields that a human has created in the
 * data model as a reference (`type: 'reference'`) — at most {@link MAX_SPRUENGE} hops,
 * no free join. Every table on the way must be readable for the caller.
 *
 * A source is built in the **same shape** as `recordSource` (`record_key, data, …`): the
 * path values appear as additional fields with the path as name in `data`. With that, the building blocks
 * from `record-page.ts` filter, group, calculate and sort over a path as over a field of their own —
 * no second query path.
 */

export const MAX_SPRUENGE = 2;

export interface PfadInfo {
  name: string;
  /** Is there a personal field on the way or at the target? Then no group, no metric. */
  personal: boolean;
  /** Field type at the target (for hints). */
  typ: string;
}

/** A text literal for a field name — field names are identifiers according to the schema rule. */
function lit(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/** Is this a path (with a dot) rather than a field? */
export const istPfad = (feld: string): boolean => feld.includes('.');

/**
 * Builds the source with the named paths. `darfLesen` decides per table on the way — for the agent
 * of a person the tables its pages show (ADR 0423). An invalid path is an **error**
 * with a reason, not an empty field: a silently empty path would give a group “without value” over everything.
 */
export async function quelleMitPfaden(
  appId: number,
  collection: string,
  pfade: string[],
  darfLesen: (collection: string) => boolean
): Promise<{ source: string; pfade: PfadInfo[] }> {
  const basis = await resolveCollectionTable(pool, appId, collection, 'read');
  if (!basis) {
    throw new AppError(404, 'NOT_FOUND', `Table "${collection}" does not exist.`).withMessageKey(
      'serverErrors.recordPfade.tableMissing',
      { collection }
    );
  }

  /** One join per way prefix (`auftrag`, `auftrag.kd`) — shared prefixes share it. */
  const joins = new Map<string, { alias: string; table: CollectionTable; sql: string }>();
  const felder: string[] = [];
  const infos: PfadInfo[] = [];

  for (const pfad of [...new Set(pfade)]) {
    const teile = pfad.split('.');
    if (teile.length < 2 || teile.length > MAX_SPRUENGE + 1 || teile.some((t) => !t)) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `Path "${pfad}": at most ${MAX_SPRUENGE} references and one field, e.g. auftrag.kd.name.`
      ).withMessageKey('serverErrors.recordPfade.pathTooLong', { path: pfad, max: MAX_SPRUENGE });
    }
    let aktuell = basis;
    let alias = 'r';
    let personal = false;
    for (let i = 0; i < teile.length - 1; i++) {
      const name = teile[i]!;
      const f = fieldMap(aktuell).get(name);
      const ziel = f?.type === 'reference' ? f.reference?.collection : undefined;
      if (!f || !ziel) {
        const verweise = [...fieldMap(aktuell).values()]
          .filter((x) => x.type === 'reference')
          .map((x) => x.name)
          .join(', ');
        throw new AppError(
          400,
          'BAD_REQUEST',
          `Path "${pfad}": "${name}" is not a reference in "${aktuell.collection}". References: ${
            verweise || '(none)'
          }.`
        ).withMessageKey(
          verweise
            ? 'serverErrors.recordPfade.notReference'
            : 'serverErrors.recordPfade.notReferenceNone',
          verweise
            ? { path: pfad, name, collection: aktuell.collection, references: verweise }
            : { path: pfad, name, collection: aktuell.collection }
        );
      }
      if ((f as { sensitivity?: unknown }).sensitivity === 'personal') personal = true;
      // In a foreign table (grant, ADR 0236) references name tables of their owner.
      const zielName =
        aktuell.appId !== appId && !ziel.includes('.') ? `${aktuell.dbSchema}.${ziel}` : ziel;
      const praefix = teile.slice(0, i + 1).join('.');
      let j = joins.get(praefix);
      if (!j) {
        const t = await resolveCollectionTable(pool, appId, zielName, 'read');
        if (!t) {
          throw new AppError(
            400,
            'BAD_REQUEST',
            `Path "${pfad}": table "${zielName}" does not exist.`
          ).withMessageKey('serverErrors.recordPfade.targetMissing', {
            path: pfad,
            table: zielName,
          });
        }
        if (!darfLesen(zielName)) {
          throw new AppError(
            403,
            'FORBIDDEN',
            `Path "${pfad}": you may not read the table "${zielName}".`
          ).withMessageKey('serverErrors.recordPfade.targetForbidden', {
            path: pfad,
            table: zielName,
          });
        }
        const neu = `j${joins.size + 1}`;
        j = {
          alias: neu,
          table: t,
          sql: `LEFT JOIN ${recordSource(t)} ${neu} ON ${neu}.record_key = ${alias}.data->>${lit(name)}`,
        };
        joins.set(praefix, j);
      }
      aktuell = j.table;
      alias = j.alias;
    }
    const feld = teile.at(-1)!;
    const zielFeld = fieldMap(aktuell).get(feld);
    if (feld !== 'record_key' && !zielFeld) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `Path "${pfad}": "${aktuell.collection}" has no field "${feld}". Fields: ${[
          ...fieldMap(aktuell).keys(),
        ].join(', ')}.`
      ).withMessageKey('serverErrors.recordPfade.noField', {
        path: pfad,
        collection: aktuell.collection,
        field: feld,
        fields: [...fieldMap(aktuell).keys()].join(', '),
      });
    }
    if ((zielFeld as { sensitivity?: unknown } | undefined)?.sensitivity === 'personal') {
      personal = true;
    }
    felder.push(
      `${lit(pfad)}, ${feld === 'record_key' ? `to_jsonb(${alias}.record_key)` : `${alias}.data->${lit(feld)}`}`
    );
    infos.push({ name: pfad, personal, typ: zielFeld?.type ?? 'text' });
  }

  const source =
    `(SELECT r.record_key, r.data || jsonb_build_object(${felder.join(', ')}) AS data, ` +
    `r.created_at, r.updated_at FROM ${recordSource(basis)} r ` +
    `${[...joins.values()].map((j) => j.sql).join(' ')})`;
  return { source, pfade: infos };
}

/**
 * **The labels of resolved references as fields** (ADR 0601). `resolveReferences` writes
 * `<field>_label` only after the query, onto the rows of the page (`applyReferenceLabels`) — so a
 * filter, sort, group or metric over the label went against a field that does not exist in the table and
 * silently found nothing. This source joins the display value in, in the same shape as
 * `recordSource`, so that the building blocks of `record-page.ts` treat the label like a field of its own.
 *
 * Only the labels the caller names: every join costs, and a page that only shows the label does not need
 * it in SQL. A target table that cannot be resolved contributes nothing — its label is empty anyway,
 * as on the read path. `null` if there is nothing to join.
 */
export async function quelleMitLabels(
  appId: number,
  collection: string,
  labels: Array<Pick<ReferenceLabel, 'to' | 'ref' | 'collection' | 'field'>>
): Promise<string | null> {
  if (labels.length === 0) return null;
  const basis = await resolveCollectionTable(pool, appId, collection, 'read');
  if (!basis) return null;
  const joins: string[] = [];
  const felder: string[] = [];
  for (const label of labels) {
    // In a foreign table (grant, ADR 0236) references name tables of their owner — as with paths.
    const zielName =
      basis.appId !== appId && !label.collection.includes('.')
        ? `${basis.dbSchema}.${label.collection}`
        : label.collection;
    const ziel = await resolveCollectionTable(pool, appId, zielName, 'read');
    if (!ziel) continue;
    const alias = `l${joins.length + 1}`;
    joins.push(
      `LEFT JOIN ${recordSource(ziel)} ${alias} ON ${alias}.record_key = r.data->>${lit(label.ref)}`
    );
    felder.push(
      `${lit(label.to)}, ${
        label.field === 'record_key'
          ? `to_jsonb(${alias}.record_key)`
          : `${alias}.data->${lit(label.field)}`
      }`
    );
  }
  if (felder.length === 0) return null;
  return (
    `(SELECT r.record_key, r.data || jsonb_build_object(${felder.join(', ')}) AS data, ` +
    `r.created_at, r.updated_at FROM ${recordSource(basis)} r ${joins.join(' ')})`
  );
}
