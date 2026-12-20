import { isPiiType, PII_TYPES, type PiiType } from '@morfira/builder-shared';
import { pool } from '../../db/pool.js';
import { getInstanceSetting } from '../instance-settings.js';
import {
  AI_USAGE_DAYS,
  AI_USAGE_HEUTE_SQL as HEUTE,
  AI_USAGE_TIMEZONE_KEY,
  AI_USAGE_VON_SQL as VON,
  validTimezone,
} from './ai-usage.js';
import { piiMeasureFailures } from './pii-messung.js';
import type { PiiSchutzAktion } from './pii-schutz.js';

const SCHUTZ_AKTIONEN = new Set<string>(['measure', 'pseudonymize', 'redact', 'block']);

/**
 * The report “Personal data to external connections” in the “AI usage” tab
 * (ADR 0186): what did the **measuring mode** count — today and in the last 30 days, per type, per
 * app, per kind and per connection, how many calls had hits and how many files (images, PDFs) went
 * out.
 *
 * One source, the same as the rest of the view (`ai_usage`), the same instance day. Counts only —
 * the table does not hold values at all. For admins only (`/api/admin/operations/…` sits behind
 * `requireAdmin`): app names and kinds show where personal data turns up in operation.
 */

export interface AiPiiZahlen {
  /** Untersuchte Aufrufe an externe Verbindungen. */
  calls: number;
  /** Of those, with at least one hit. */
  callsWithHits: number;
  /** Hits in total (all types). */
  hits: number;
  /** Image and PDF blocks to external connections. */
  files: number;
  /** Calls whose measurement stayed incomplete (error or upper limit). */
  incomplete: number;
}

export interface AiPiiEimer extends AiPiiZahlen {
  key: string;
  label: string;
  /** Hits per type in the period (only types with hits). */
  byType: Partial<Record<PiiType, number>>;
  today: AiPiiZahlen;
}

export interface AiPiiTyp {
  type: PiiType;
  hits: number;
  /** Calls in which this type occurred. */
  calls: number;
  todayHits: number;
}

export interface AiPiiOverview {
  /**
   * What happened to the **most recent** inspected call: `protect` — pseudonymized, redacted, or
   * rejected (ADR 0255); `measure` — only counted (ADR 0186) or none yet. The interface then
   * says whether the content goes out unchanged — never a safety that does not exist.
   */
  mode: 'measure' | 'protect';
  /** Inspected calls in the period per applied action. */
  modes: Partial<Record<PiiSchutzAktion, number>>;
  timezone: string;
  days: number;
  /** First inspected call in the period — the start of the measuring week; `null` = none yet. */
  measuredSince: string | null;
  /** All calls in the period or today — the denominator for “share external”. */
  allCalls: { period: number; today: number };
  total: AiPiiEimer;
  byType: AiPiiTyp[];
  byApp: AiPiiEimer[];
  byKind: AiPiiEimer[];
  byConnection: AiPiiEimer[];
  /** Failed measurements since the process started (metric like S-14). */
  measureFailures: number;
}

type Zahl = string | number | null;
const zahl = (v: unknown): number => (v == null ? 0 : Number(v));

interface GruppenZeile {
  app_key: string;
  app_label: string;
  kind: string;
  connection: string;
  calls: Zahl;
  calls_with_hits: Zahl;
  files: Zahl;
  incomplete: Zahl;
  today_calls: Zahl;
  today_calls_with_hits: Zahl;
  today_files: Zahl;
  today_incomplete: Zahl;
}

interface TypZeile {
  app_key: string;
  kind: string;
  connection: string;
  type: string;
  hits: Zahl;
  calls: Zahl;
  today_hits: Zahl;
}

// Only inspected rows: `pii_mode` is set exactly for calls to external connections
// (CHECK in migration 157); rows from before the measurement were never inspected and do not count as “without hits”.
const UNTERSUCHT = `u.created_at >= ${VON} AND u.pii_mode IS NOT NULL`;
const TREFFER = `u.pii_counts IS NOT NULL AND u.pii_counts <> '{}'::jsonb`;

const leer = (): AiPiiZahlen => ({ calls: 0, callsWithHits: 0, hits: 0, files: 0, incomplete: 0 });
const eimer = (key: string, label: string): AiPiiEimer => ({
  key,
  label,
  ...leer(),
  byType: {},
  today: leer(),
});

function dazu(ziel: AiPiiZahlen, r: GruppenZeile, heute: boolean): void {
  ziel.calls += zahl(heute ? r.today_calls : r.calls);
  ziel.callsWithHits += zahl(heute ? r.today_calls_with_hits : r.calls_with_hits);
  ziel.files += zahl(heute ? r.today_files : r.files);
  ziel.incomplete += zahl(heute ? r.today_incomplete : r.incomplete);
}

/** Folds the group rows (app × kind × connection) onto one dimension. */
function falten(
  gruppen: GruppenZeile[],
  typen: TypZeile[],
  schluessel: (r: { app_key: string; kind: string; connection: string }) => string,
  beschriftung: (r: GruppenZeile) => string
): AiPiiEimer[] {
  const je = new Map<string, AiPiiEimer>();
  for (const r of gruppen) {
    const key = schluessel(r);
    const b = je.get(key) ?? eimer(key, beschriftung(r));
    dazu(b, r, false);
    dazu(b.today, r, true);
    je.set(key, b);
  }
  for (const t of typen) {
    const b = je.get(schluessel(t));
    if (!b || !isPiiType(t.type)) continue;
    b.byType[t.type] = (b.byType[t.type] ?? 0) + zahl(t.hits);
    b.hits += zahl(t.hits);
    b.today.hits += zahl(t.today_hits);
  }
  return [...je.values()].sort((x, y) => y.hits - x.hits || y.calls - x.calls);
}

export async function getAiPiiOverview(): Promise<AiPiiOverview> {
  const tz = validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY));
  const [gruppen, typen, alle, jeAktion] = await Promise.all([
    pool.query<GruppenZeile>(
      `SELECT COALESCE(u.app_id::text, '') AS app_key, COALESCE(MAX(a.name), '') AS app_label,
              u.kind, COALESCE(u.connection_slug, '') AS connection,
              COUNT(*) AS calls,
              COUNT(*) FILTER (WHERE ${TREFFER}) AS calls_with_hits,
              SUM(COALESCE(u.pii_files, 0)) AS files,
              COUNT(*) FILTER (WHERE u.pii_incomplete) AS incomplete,
              COUNT(*) FILTER (WHERE u.created_at >= ${HEUTE}) AS today_calls,
              COUNT(*) FILTER (WHERE u.created_at >= ${HEUTE} AND ${TREFFER}) AS today_calls_with_hits,
              SUM(COALESCE(u.pii_files, 0)) FILTER (WHERE u.created_at >= ${HEUTE}) AS today_files,
              COUNT(*) FILTER (WHERE u.created_at >= ${HEUTE} AND u.pii_incomplete) AS today_incomplete
         FROM app.ai_usage u LEFT JOIN app.application a ON a.id = u.app_id
        WHERE ${UNTERSUCHT}
        GROUP BY 1, 3, 4`,
      [tz]
    ),
    pool.query<TypZeile>(
      `SELECT COALESCE(u.app_id::text, '') AS app_key, u.kind,
              COALESCE(u.connection_slug, '') AS connection, t.key AS type,
              SUM(t.value::int) AS hits, COUNT(*) AS calls,
              SUM(t.value::int) FILTER (WHERE u.created_at >= ${HEUTE}) AS today_hits
         FROM app.ai_usage u CROSS JOIN LATERAL jsonb_each_text(u.pii_counts) t
        WHERE ${UNTERSUCHT} AND u.pii_counts IS NOT NULL
        GROUP BY 1, 2, 3, 4`,
      [tz]
    ),
    pool.query<{ period: Zahl; today: Zahl; since: string | null; last_mode: string | null }>(
      `SELECT COALESCE(SUM(u.calls), 0) AS period,
              COALESCE(SUM(u.calls) FILTER (WHERE u.created_at >= ${HEUTE}), 0) AS today,
              MIN(u.created_at) FILTER (WHERE u.pii_mode IS NOT NULL) AS since,
              (array_agg(u.pii_mode ORDER BY u.created_at DESC)
                 FILTER (WHERE u.pii_mode IS NOT NULL))[1] AS last_mode
         FROM app.ai_usage u
        WHERE u.created_at >= ${VON} AND u.source = 'apps'`,
      [tz]
    ),
    pool.query<{ mode: string; calls: Zahl }>(
      `SELECT u.pii_mode AS mode, COUNT(*) AS calls
         FROM app.ai_usage u
        WHERE ${UNTERSUCHT}
        GROUP BY u.pii_mode`,
      [tz]
    ),
  ]);

  const g = gruppen.rows;
  const t = typen.rows;
  const total =
    falten(
      g,
      t,
      () => 'all',
      () => 'all'
    )[0] ?? eimer('all', 'all');

  const jeTyp = new Map<PiiType, AiPiiTyp>();
  for (const r of t) {
    if (!isPiiType(r.type)) continue;
    const e = jeTyp.get(r.type) ?? { type: r.type, hits: 0, calls: 0, todayHits: 0 };
    e.hits += zahl(r.hits);
    e.calls += zahl(r.calls);
    e.todayHits += zahl(r.today_hits);
    jeTyp.set(r.type, e);
  }
  // Fixed order of the types (precedence of detection) — a list that jumps around by day reads
  // worse than one in which a type always stays in its place.
  const byType = PII_TYPES.flatMap((typ) => {
    const e = jeTyp.get(typ);
    return e ? [e] : [];
  });

  const zeile = alle.rows[0];
  const since = zeile?.since ?? null;
  const modes: Partial<Record<PiiSchutzAktion, number>> = {};
  for (const r of jeAktion.rows) {
    if (SCHUTZ_AKTIONEN.has(r.mode)) modes[r.mode as PiiSchutzAktion] = zahl(r.calls);
  }
  const schuetzend = new Set<string>(['pseudonymize', 'redact', 'block']);
  return {
    mode: zeile?.last_mode && schuetzend.has(zeile.last_mode) ? 'protect' : 'measure',
    modes,
    timezone: tz,
    days: AI_USAGE_DAYS,
    measuredSince: since === null ? null : new Date(since).toISOString(),
    allCalls: { period: zahl(zeile?.period), today: zahl(zeile?.today) },
    total,
    byType,
    byApp: falten(
      g,
      t,
      (r) => r.app_key,
      (r) => r.app_label
    ),
    byKind: falten(
      g,
      t,
      (r) => r.kind,
      (r) => r.kind
    ),
    byConnection: falten(
      g,
      t,
      (r) => r.connection,
      (r) => r.connection
    ),
    measureFailures: piiMeasureFailures(),
  };
}
