import type { TFunction } from 'i18next';
import { ApiClientError } from './api-client.js';

/**
 * An unconfirmed loss of values (ADR 0212): since a collection is a real table, a
 * removed field costs its values and a type change costs the values that do not fit. The server performs this
 * only with `confirmLoss: true` and otherwise answers with 409 and the tally — the same form when
 * saving the schema, when returning to a version and when resetting to factory state.
 */
export interface SchemaLoss {
  collection?: string;
  /** The field — for a rule (kinds `rule_removed`, `group_rule_removed`) its name. */
  field: string;
  kind: string;
  values: number;
}

/** The losses from a 409 response — or `null` if the error is something else. */
export function schemaLossOf(err: unknown): SchemaLoss[] | null {
  if (!(err instanceof ApiClientError) || err.status !== 409) return null;
  const details = err.details as { confirmLoss?: unknown; losses?: unknown } | undefined;
  if (details?.confirmLoss !== true || !Array.isArray(details.losses)) return null;
  return details.losses as SchemaLoss[];
}

/**
 * “filme.bewertung (12), Regel „massnahme_pflicht“ in „messungen“” — for a follow-up question. A rule has no
 * count: a version older than the rule does not know it, nor the field it reads (ADR 0642).
 */
export function formatSchemaLosses(losses: SchemaLoss[], t: TFunction): string {
  return losses
    .map((l) => {
      const regel = REGEL_TEXT[l.kind];
      if (regel) return t(regel, { name: l.field, table: l.collection ?? '' });
      return `${l.collection ? `${l.collection}.` : ''}${l.field} (${l.values})`;
    })
    .join(', ');
}

const REGEL_TEXT: Record<string, string> = {
  rule_removed: 'manageApps.versionRestoreLossRule',
  group_rule_removed: 'manageApps.versionRestoreLossRule',
  transition_removed: 'manageApps.versionRestoreLossChain',
};

/**
 * Saved queries that depend on a structure change (ADR 0219): the server never silently
 * takes them along, but answers with 409 and the list. `choose` says what is possible — `recreate` (after the
 * change, create anew from their SQL) and/or `drop` (remove).
 */
export interface DependentQueries {
  queries: Array<{ schema: string; name: string }>;
  choose: Array<'recreate' | 'drop'>;
}

/** The dependent queries from a 409 response — or `null` if the error is something else. */
export function dependentQueriesOf(err: unknown): DependentQueries | null {
  if (!(err instanceof ApiClientError) || err.status !== 409) return null;
  const details = err.details as { dependentQueries?: unknown; choose?: unknown } | undefined;
  if (!Array.isArray(details?.dependentQueries)) return null;
  const choose = Array.isArray(details.choose)
    ? (details.choose.filter((c) => c === 'recreate' || c === 'drop') as DependentQueries['choose'])
    : [];
  return {
    queries: details.dependentQueries as DependentQueries['queries'],
    choose,
  };
}
