import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * **Back to a version from before a table rule** (ADR 0642, finding BP28) — against a real, fully
 * migrated Postgres.
 *
 * A version without rules keeps today's (ADR 0405/0406/0499). If it is older than the rule, it also lacks
 * the field the rule reads: the field went, the rule stayed, and the return ended with a 500 (“field
 * 'grenzwert' is not declared”). Now the rule goes with its field — announced as a loss, only with
 * confirmation —, and everything that really is in the way is a 409 with a reason.
 *
 * Runs only with `TEST_PG_URL` (`scripts/pg-tests.mjs`: a throwaway database built like operation, roles
 * with the password `wegwerf`) and connects like operation, with separate roles: a row rule needs them.
 */

const URL_ADMIN = process.env['TEST_PG_URL'];
const PASSWORD = process.env['TEST_PG_ROLE_PASSWORD'] ?? 'wegwerf';

function urlAs(user: string): string {
  const u = new URL(URL_ADMIN!);
  u.username = user;
  u.password = PASSWORD;
  return u.toString();
}

if (URL_ADMIN) {
  process.env['DATABASE_URL'] = urlAs('app_rt');
  process.env['READ_DATABASE_URL'] = urlAs('app_reader');
  process.env['DDL_DATABASE_URL'] = urlAs('app_owner');
  process.env['BACKUP_DATABASE_URL'] = urlAs('morfira_backup');
  process.env['APP_DB_ROLE_SECRET'] = 'return-test-secret-0123456789abcdef';
}

const { importApp } = await import('../services/app-transfer.js');
const { createAppVersion, restoreAppVersion } = await import('../services/app-versioning.js');
const { applyCollectionSchema, SchemaLossError } = await import('../services/records/ddl.js');

const actor = { username: 'tester', via: 'admin' as const };

const ALT = [
  { name: 'temperatur', type: 'number' },
  { name: 'massnahme', type: 'text' },
];
const NEU = [...ALT, { name: 'grenzwert', type: 'number' }];
const REGEL = {
  name: 'massnahme_bei_ueberschreitung',
  when: 'temperatur > grenzwert',
  check: 'NICHT(ISTLEER(massnahme))',
  message: 'Über dem Grenzwert gehört eine Maßnahme dazu.',
};

function buendel(slug: string, fields: unknown[] = ALT): AppBundle {
  return {
    morfiraExport: 1,
    exportedAt: '2026-12-30T00:00:00.000Z',
    application: { slug, name: `Rückkehr ${slug}`, meta: {} },
    recordSchemas: [{ collection: 'messungen', fields }],
    pages: [{ slug: 'start', parentSlug: null, meta: { title: 'Start' }, elements: [] }],
  } as unknown as AppBundle;
}

describe.skipIf(!URL_ADMIN)(
  'Rückkehr zu einer Version von vor einer Tabellenregel (Postgres)',
  () => {
    let admin: pg.Pool;
    const sql = (text: string, params: unknown[] = []) => admin.query(text, params);

    beforeAll(() => {
      if (!/test|wegwerf/.test(URL_ADMIN ?? ''))
        throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
      admin = new pg.Pool({ connectionString: URL_ADMIN, max: 4 });
    });
    afterAll(async () => {
      await admin?.end();
    });

    /** An app whose stored version is older than what `danach` then adds to the table. */
    async function appMitAlterVersion(slug: string, danach: Record<string, unknown>, vorher = ALT) {
      const { appId } = await importApp(buendel(slug, vorher), { username: 'tester' });
      const { id } = await createAppVersion(appId, 'davor', null, 'tester');
      await applyCollectionSchema(appId, 'messungen', danach as never, { actor });
      const schema = (await sql('SELECT db_schema FROM app.application WHERE id = $1', [appId]))
        .rows[0].db_schema as string;
      return { appId, versionId: Number(id), tabelle: `${schema}.messungen` };
    }

    const versionen = async (appId: number) =>
      Number(
        (await sql('SELECT count(*) AS n FROM app.application_version WHERE app_id = $1', [appId]))
          .rows[0].n
      );

    const stand = async (appId: number, tabelle: string) => {
      const row = (
        await sql(
          `SELECT fields, meta FROM app.application_record_schema WHERE app_id = $1 AND collection = 'messungen'`,
          [appId]
        )
      ).rows[0] as { fields: Array<{ name: string }>; meta: Record<string, unknown> | null };
      const checks = (
        await sql(
          `SELECT count(*)::int AS n FROM pg_constraint
          WHERE conrelid = $1::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%temperatur%'`,
          [tabelle]
        )
      ).rows[0].n as number;
      return { felder: row.fields.map((f) => f.name), meta: row.meta ?? {}, checks };
    };

    const fehlerVon = async (p: Promise<unknown>) =>
      p.then(
        () => {
          throw new Error('hätte scheitern müssen');
        },
        (e: unknown) => e as Error & Record<string, unknown>
      );

    it('fragt nach Regel und Werten und kehrt nach der Bestätigung zurück', async () => {
      const { appId, versionId, tabelle } = await appMitAlterVersion('rk-regel', {
        fields: NEU,
        rules: [REGEL],
      });
      await sql(
        `INSERT INTO ${tabelle} (record_key, temperatur, massnahme, grenzwert) VALUES ('m1', 9, 'umgeräumt', 7)`
      );

      const err = await fehlerVon(restoreAppVersion(appId, versionId, 'tester', 'Sicherung'));
      expect(err).toBeInstanceOf(SchemaLossError);
      expect(err['losses']).toEqual([
        { collection: 'messungen', field: 'grenzwert', kind: 'field_removed', values: 1 },
        {
          collection: 'messungen',
          field: 'massnahme_bei_ueberschreitung',
          kind: 'rule_removed',
          values: 0,
        },
      ]);
      // Nothing happened, no backup version is left behind.
      expect(await versionen(appId)).toBe(1);
      expect(await stand(appId, tabelle)).toMatchObject({
        felder: ['temperatur', 'massnahme', 'grenzwert'],
        checks: 1,
      });

      await restoreAppVersion(appId, versionId, 'tester', 'Sicherung', true);
      const danach = await stand(appId, tabelle);
      expect(danach.felder).toEqual(['temperatur', 'massnahme']);
      expect(danach.meta['rules']).toBeUndefined();
      expect(danach.checks).toBe(0);
      expect(await versionen(appId)).toBe(2);
      const spur = await sql(
        `SELECT after FROM app.audit_log WHERE app_id = $1 AND object_type = 'application_record_schema'
        ORDER BY id DESC LIMIT 1`,
        [appId]
      );
      expect(spur.rows[0].after).toMatchObject({ rulesRemoved: ['massnahme_bei_ueberschreitung'] });
    });

    it('eine Regel, deren Felder die Version kennt, bleibt ohne Rückfrage (ADR 0499)', async () => {
      const { appId, versionId, tabelle } = await appMitAlterVersion('rk-bleibt', {
        fields: ALT,
        rules: [{ ...REGEL, when: 'temperatur > 7' }],
      });
      await restoreAppVersion(appId, versionId, 'tester');
      const danach = await stand(appId, tabelle);
      expect(danach.meta['rules']).toHaveLength(1);
      expect(danach.checks).toBe(1);
    });

    it('ebenso Statusfolge und Regel über mehrere Zeilen; ein leeres Feld kostet keine Werte', async () => {
      const { appId, versionId, tabelle } = await appMitAlterVersion('rk-kette', {
        fields: [
          ...ALT,
          { name: 'status', type: 'select', options: ['offen', 'fertig'] },
          { name: 'geraet', type: 'text' },
        ],
        transitions: { status: { offen: ['fertig'] } },
        groupRules: [
          {
            name: 'einmal_je_geraet',
            kind: 'unique',
            groupBy: ['geraet'],
            message: 'Schon erfasst.',
          },
        ],
      });
      const err = await fehlerVon(restoreAppVersion(appId, versionId, 'tester'));
      expect(err['losses']).toEqual([
        { collection: 'messungen', field: 'status', kind: 'transition_removed', values: 0 },
        {
          collection: 'messungen',
          field: 'einmal_je_geraet',
          kind: 'group_rule_removed',
          values: 0,
        },
      ]);
      await restoreAppVersion(appId, versionId, 'tester', undefined, true);
      const danach = await stand(appId, tabelle);
      expect(danach.felder).toEqual(['temperatur', 'massnahme']);
      expect(danach.meta).not.toHaveProperty('transitions');
      expect(danach.meta).not.toHaveProperty('groupRules');
      await sql(`INSERT INTO ${tabelle} (record_key, temperatur) VALUES ('m1', 3)`);
    });

    it('nur ergänzbare Zeilen: der Schutz gilt weiter, auch bestätigt — und keine Sicherung bleibt liegen', async () => {
      const { appId, versionId, tabelle } = await appMitAlterVersion('rk-schutz', {
        fields: NEU,
        rules: [REGEL],
        appendOnly: true,
      });
      await sql(
        `INSERT INTO ${tabelle} (record_key, temperatur, massnahme, grenzwert) VALUES ('m1', 9, 'umgeräumt', 7)`
      );
      for (const bestaetigt of [false, true]) {
        const err = await fehlerVon(
          restoreAppVersion(appId, versionId, 'tester', 'Sicherung', bestaetigt)
        );
        expect(err).toMatchObject({
          statusCode: 409,
          code: 'RECORD_PROTECTED',
          messageKey: 'serverErrors.versions.protectedRows',
          messageParams: { table: 'messungen', n: '1' },
          details: { reason: 'protected_rows', field: 'grenzwert' },
        });
      }
      expect(await versionen(appId)).toBe(1);
      expect((await stand(appId, tabelle)).felder).toContain('grenzwert');
    });

    it('passen heutige Daten nicht zur Version, nennt die Ablehnung Tabelle und Grund', async () => {
      const { appId, versionId, tabelle } = await appMitAlterVersion(
        'rk-pflicht',
        { fields: ALT },
        [
          { name: 'temperatur', type: 'number', required: true },
          { name: 'massnahme', type: 'text' },
        ] as typeof ALT
      );
      await sql(`INSERT INTO ${tabelle} (record_key, massnahme) VALUES ('m1', 'keine Messung')`);
      const err = await fehlerVon(restoreAppVersion(appId, versionId, 'tester', 'Sicherung'));
      expect(err).toMatchObject({
        statusCode: 409,
        code: 'CONFLICT',
        messageKey: 'serverErrors.versions.doesNotFit',
        messageParams: { table: 'messungen' },
        details: {
          reason: 'version_mismatch',
          record: {
            issues: [expect.objectContaining({ field: 'temperatur', code: 'required_gap' })],
          },
        },
      });
      expect(await versionen(appId)).toBe(1);
    });

    it('eine Zeilenregel fällt nie still: ohne ihr Feld lehnt die Rückkehr ab', async () => {
      const { appId, versionId, tabelle } = await appMitAlterVersion('rk-zeilen', {
        fields: [...ALT, { name: 'login', type: 'text' }],
        rowAccess: { see: { own: { field: 'login' } } },
      });
      for (const bestaetigt of [false, true]) {
        const err = await fehlerVon(
          restoreAppVersion(appId, versionId, 'tester', undefined, bestaetigt)
        );
        expect(err).toMatchObject({
          statusCode: 409,
          details: { record: { issues: [expect.objectContaining({ code: 'row_access' })] } },
        });
      }
      const danach = await stand(appId, tabelle);
      expect(danach.felder).toContain('login');
      expect(danach.meta['rowAccess']).toBeDefined();
    });

    it('wer ein Feld selbst entfernt, bekommt die Regel genannt — sie geht nicht mit (ADR 0405)', async () => {
      const { appId } = await appMitAlterVersion('rk-selbst', {
        fields: [...NEU, { name: 'geraet', type: 'text' }],
        rules: [REGEL],
        groupRules: [
          {
            name: 'einmal_je_geraet',
            kind: 'unique',
            groupBy: ['geraet'],
            message: 'Schon erfasst.',
          },
        ],
      });
      const err = await fehlerVon(
        applyCollectionSchema(appId, 'messungen', { fields: ALT } as never, {
          actor,
          confirmLoss: true,
        })
      );
      expect(err.message).toContain("rule 'massnahme_bei_ueberschreitung'");
      expect(err.message).toContain(
        "group rule 'einmal_je_geraet': field 'geraet' is not declared"
      );
    });
  }
);
