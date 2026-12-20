import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Guard for ADR 0174 (finding 3): the deletion obligation cannot be switched off per record.
 *
 * Three layers, each checked on its own:
 * 1. On write, the field type `date` accepts only calendar days (`2024-13-45` is rejected).
 * 2. In the runner, the cast only reaches values that Postgres accepts as a point in time; legacy
 * data or a schemaless field with nonsense drops out of the due set instead of aborting the policy.
 * 3. If a policy fails anyway, the operations alert reports it, not just the container log.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { getRecordFieldType } = await import('../services/records/field-types/index.js');
const { buildRecordDueQuery } = await import('../services/retention/runner.js');
const { getOpsStatus } = await import('../services/ops/status.js');
const { evaluateOpsAlerts, DEFAULT_BACKUP_ALERT_HOURS, DEFAULT_DISK_ALERT_PERCENT } =
  await import('../services/ops/alerts.js');

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

const feld = (type: string) => ({ name: 'stichtag', type }) as never;

describe('Feldtyp date/datetime: nur Kalendertage', () => {
  const date = getRecordFieldType('date')!;
  const datetime = getRecordFieldType('datetime')!;

  it('weist Tage ab, die es nicht gibt', () => {
    for (const wert of ['2024-13-45', '2023-02-29', '2024-04-31', '2024-00-10']) {
      expect(date.coerce(wert, feld('date')).ok, wert).toBe(false);
    }
  });

  it('nimmt echte Tage an, auch den Schalttag', () => {
    for (const wert of ['2024-02-29', '2025-12-31', '2026-01-01']) {
      expect(date.coerce(wert, feld('date')), wert).toEqual({ ok: true, value: wert });
    }
  });

  it('datetime: Date.parse allein rollt den 30. Februar weiter — das Datum zählt', () => {
    expect(datetime.coerce('2024-02-30T10:00:00Z', feld('datetime')).ok).toBe(false);
    expect(datetime.coerce('2024-02-29T10:00:00Z', feld('datetime')).ok).toBe(true);
  });
});

describe('Runner: der Cast steht hinter einer Gültigkeitsprüfung', () => {
  it('jeder ::timestamptz-Cast eines Datenfelds liegt im THEN-Zweig nach pg_input_is_valid', () => {
    const due = buildRecordDueQuery(
      { date_field: 'stichtag', action: 'delete' },
      new Date('2026-01-01T00:00:00Z'),
      '"buchhaltung"."belege"'
    );
    // Since ADR 0211 the runner reads the projection of the collection table; the field is $1.
    const casts = [...due.sql.matchAll(/\(data ->> \$1\)::timestamptz/g)];
    expect(casts.length).toBeGreaterThan(0);
    for (const c of casts) {
      const davor = due.sql.slice(0, c.index);
      // The last CASE before the cast checks the value, and the cast sits in its THEN branch.
      const caseStart = davor.lastIndexOf('CASE WHEN');
      expect(caseStart, 'Cast ohne umgebendes CASE').toBeGreaterThanOrEqual(0);
      const bedingung = davor.slice(caseStart);
      expect(bedingung).toContain("pg_input_is_valid(data ->> $1, 'timestamptz')");
      expect(bedingung.trimEnd().endsWith('THEN')).toBe(true);
    }
  });
});

describe('Betriebs-Alarm bei scheiternder Lösch-Policy', () => {
  it('getOpsStatus meldet nur Policies, deren letzter Lauf scheiterte', async () => {
    queryMock.mockImplementation((sql: string) => {
      if (sql.includes('FROM app.retention_run')) {
        return {
          rows: [
            {
              policy_id: 5,
              status: 'error',
              error: 'invalid input syntax for type timestamp',
              finished_at: '2026-09-20T02:00:00Z',
              target_kind: 'records',
              app_id: 3,
              collection: 'belege',
              system_table: null,
            },
            {
              policy_id: 6,
              status: 'success',
              error: null,
              finished_at: '2026-09-20T02:00:00Z',
              target_kind: 'system',
              app_id: null,
              collection: null,
              system_table: 'app.audit_log',
            },
          ],
          rowCount: 2,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const status = await getOpsStatus();
    expect(status.retention.failing).toEqual([
      {
        policyId: 5,
        target: 'App 3 / belege',
        error: 'invalid input syntax for type timestamp',
        finishedAt: '2026-09-20T02:00:00Z',
      },
    ]);

    const alerts = evaluateOpsAlerts(status, {
      diskAlertPercent: DEFAULT_DISK_ALERT_PERCENT,
      backupAlertHours: DEFAULT_BACKUP_ALERT_HOURS,
    });
    const alarm = alerts.find((a) => a.key === 'retention:5');
    expect(alarm).toBeDefined();
    expect(alarm!.message).toContain('invalid input syntax');
    expect(alerts.some((a) => a.key === 'retention:6')).toBe(false);
  });
});
