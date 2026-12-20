import { extractTokenRefs } from '@morfira/token-resolver';
import type { DataSource } from '@morfira/types';

/**
 * The release check of the user assistant.
 *
 * Pure and shared because it must give the same answer in **two** places: the editor shows live what
 * stands in the way of a release, and the save route rejects an inadmissible release. Two copies
 * would at some point only be almost the same — the same lesson as with the linter rules of the
 * “Problems” panel (ADR 0087).
 *
 * It checks against the **silent** failure cases measured in the spike: a token without a value
 * stays as a literal and returns 0 rows instead of an error; a missing field list makes the column
 * whitelist of the paging path hit nothing, where an unknown filter is discarded without a comment
 * and the **unfiltered total** comes back.
 */

/** Scopes that have a value in the assistant context (measured at the resolver). */
const RESOLVABLE_SCOPES = ['user', 'app', 'sys'];

/** Data source types that the paging path can read (`runPagedRecordQuery` & co.). */
const READABLE_TYPES = ['sql', 'external', 'record', 'api'];

/** Types that apply filter and sorting on the server side. `api` leaves that to the remote end. */
const PUSHDOWN_TYPES = ['sql', 'external', 'record'];

/** Why a view cannot be released. The UI translates, the server names. */
export type ViewBlockerCode =
  | 'source-not-readable'
  | 'unresolved-tokens'
  | 'purpose-missing'
  | 'fields-unknown';

export interface ViewBlocker {
  code: ViewBlockerCode;
  /** Affected token paths (only for `unresolved-tokens`). */
  tokens?: string[];
}

export interface ViewInspection {
  tokens: string[];
  /** Tokens with a value in the assistant context (`user.*`, `app.*`, `sys.*`). */
  resolvable: string[];
  /** Tokens without a value — to be declared as required, otherwise no release. */
  unresolved: string[];
  /** Davon bereits deklariert. */
  declared: string[];
  readable: boolean;
  /** Without server-side filtering the view is only readable as a whole. */
  filterPushdown: boolean;
  /** The guaranteed field limit (from the release or the element's columns). */
  fields: string[];
  /** Leer ⇒ freigebbar. */
  blockers: ViewBlocker[];
}

function scopeOf(token: string): string {
  const dot = token.indexOf('.');
  return dot === -1 ? '' : token.slice(0, dot);
}

/** All string leaves of a JSON structure — tokens sit in queries, filters, addresses, headers. */
function stringLeaves(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(stringLeaves);
  if (node && typeof node === 'object') return Object.values(node).flatMap(stringLeaves);
  return [];
}

/** The column whitelist of the paging path — the same derivation as in the paging route. */
export function columnFields(config: Record<string, unknown> | null | undefined): string[] {
  const columns = config?.['columns'];
  if (!Array.isArray(columns)) return [];
  return columns
    .map((c) => (c as { field?: unknown } | null)?.field)
    .filter((f): f is string => typeof f === 'string');
}

/** Checks a data source against the release conditions. */
export function inspectViewSource(
  dataSource: DataSource | null | undefined,
  config?: Record<string, unknown> | null
): ViewInspection {
  const assistant = dataSource?.assistant;
  const tokens = [...new Set(stringLeaves(dataSource ?? {}).flatMap((s) => extractTokenRefs(s)))];
  const resolvable = tokens.filter((t) => RESOLVABLE_SCOPES.includes(scopeOf(t)));
  const unresolved = tokens.filter((t) => !resolvable.includes(t));
  const declared = (assistant?.params ?? []).map((p) => p.token);
  const missing = unresolved.filter((t) => !declared.includes(t));

  const type = dataSource?.type;
  const readable = !!type && READABLE_TYPES.includes(type);
  const filterPushdown = !!type && PUSHDOWN_TYPES.includes(type);
  const fields = assistant?.fields?.length ? assistant.fields : columnFields(config);

  const blockers: ViewBlocker[] = [];
  if (!readable) blockers.push({ code: 'source-not-readable' });
  if (missing.length > 0) blockers.push({ code: 'unresolved-tokens', tokens: missing });
  if (!assistant?.purpose?.trim()) blockers.push({ code: 'purpose-missing' });
  if (fields.length === 0) blockers.push({ code: 'fields-unknown' });

  return {
    tokens,
    resolvable,
    unresolved,
    declared: declared.filter((t) => unresolved.includes(t)),
    readable,
    filterPushdown,
    fields,
    blockers,
  };
}

/** Is the view actually released — switched on **and** without an open blocker? */
export function isReleased(
  dataSource: DataSource | null | undefined,
  config?: Record<string, unknown> | null
): boolean {
  if (!dataSource?.assistant?.enabled) return false;
  return inspectViewSource(dataSource, config).blockers.length === 0;
}
