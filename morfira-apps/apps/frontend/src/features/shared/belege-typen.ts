/**
 * The evidence below an answer (Apps ADR 0600) — as the thread keeps it and as a reading returns it.
 * Shared by the personal assistant and the user assistant of an app.
 */

/** One reading of a run, as the thread keeps it (ADR 0600). */
export interface Beleg {
  tool: 'apps_query_view' | 'apps_query_records';
  args: Record<string, unknown>;
  total: number | null;
  fingerprint: string | null;
  /** Calendar day of the answer (`YYYY-MM-DD`). */
  day: string;
}

/** A column of the evidence table — as on the page, where there is one. */
export interface BelegSpalte {
  field: string;
  title: string;
  type?: string;
  unit?: string;
  align?: 'left' | 'right' | 'center';
  formatter?: { type: string; params?: Record<string, unknown> };
}

/** A piece of evidence read again with today's permissions. */
export interface BelegLesung {
  ok: true;
  tool: Beleg['tool'];
  app: string;
  target: string;
  title: string;
  link: { appSlug: string; pageSlug: string } | null;
  columns: BelegSpalte[];
  rows: Array<Record<string, unknown>>;
  total: number;
  truncated: boolean;
  aggregates: Record<string, number | null> | null;
  groups: Array<{ key: string | null; count: number }> | null;
  filters: Array<{ field: string; title: string; op: string; value?: unknown; values?: unknown[] }>;
  sort: { field: string; title: string; dir: 'asc' | 'desc' } | null;
  day: string;
  totalThen: number | null;
  changed: boolean;
}

/** Why a piece of evidence cannot be shown today. */
export interface BelegNichtLesbar {
  ok: false;
  reason: 'no-access' | 'not-readable';
  detail?: string;
}
