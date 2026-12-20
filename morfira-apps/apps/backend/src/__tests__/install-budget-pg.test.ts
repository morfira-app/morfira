import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  applyInstallBudget,
  INSTALL_BUDGET_ACTOR,
  parseInstallBudget,
} from '../services/ai/install-budget.js';

/**
 * The daily token limit stated at installation (ADR 0613, README limitation “the AI quota of the
 * instance only warns”, fixed 2026-12): the backend applies it at startup to the instance rule —
 * and leaves a rule alone that a person has edited.
 *
 * Against a fully migrated Postgres: the factory rule of migration 154 is what is being changed.
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

describe('parseInstallBudget', () => {
  it('liest nur ganze Zahlen — alles andere ist keine Angabe', () => {
    expect(parseInstallBudget(undefined)).toBeNull();
    expect(parseInstallBudget('')).toBeNull();
    expect(parseInstallBudget('viel')).toBeNull();
    expect(parseInstallBudget('-5')).toBeNull();
    expect(parseInstallBudget('1.5')).toBeNull();
    expect(parseInstallBudget('0')).toBe(0);
    expect(parseInstallBudget(' 10000000 ')).toBe(10_000_000);
  });
});

describe.skipIf(!URL)('Tagesgrenze aus der Installation gegen Postgres', () => {
  let db: pg.Pool;
  const regel = async () =>
    (
      await db.query<{ limit_tokens: string; enforce: boolean; updated_by: string; note: string }>(
        "SELECT limit_tokens, enforce, updated_by, note FROM app.ai_budget WHERE scope = 'instance'"
      )
    ).rows[0];

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL });
    const da = await db.query("SELECT to_regclass('app.ai_budget') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  });

  // The factory state of migration 154: measures and warns, never blocks.
  beforeEach(async () => {
    await db.query("DELETE FROM app.ai_budget WHERE scope = 'instance'");
    await db.query(
      `INSERT INTO app.ai_budget (scope, scope_ref, limit_tokens, warn_percent, enforce, active,
                                  note, created_by, updated_by, last_alert_state, last_alert_day)
       VALUES ('instance', NULL, 10000000, 80, false, true, 'ab Werk', 'system', 'system',
               'warning', current_date)`
    );
  });

  afterAll(async () => {
    await db?.end();
  });

  it('ohne Angabe bleibt die Regel ab Werk', async () => {
    expect(await applyInstallBudget(undefined, db)).toBe('unset');
    expect(await regel()).toMatchObject({
      limit_tokens: '10000000',
      enforce: false,
      updated_by: 'system',
    });
  });

  it('eine Grenze sperrt — und setzt die Meldung des Tages zurück', async () => {
    expect(await applyInstallBudget('2000000', db)).toBe('applied');
    const r = await regel();
    expect(r).toMatchObject({
      limit_tokens: '2000000',
      enforce: true,
      updated_by: INSTALL_BUDGET_ACTOR,
    });
    expect(r!.note).toMatch(/2[.,]000[.,]000/);
    const alarm = await db.query(
      "SELECT last_alert_state FROM app.ai_budget WHERE scope = 'instance'"
    );
    expect(alarm.rows[0].last_alert_state).toBeNull();
  });

  it('ein Neustart mit derselben Angabe schreibt nichts', async () => {
    await applyInstallBudget('2000000', db);
    await db.query(
      "UPDATE app.ai_budget SET last_alert_state = 'exhausted', last_alert_day = current_date WHERE scope = 'instance'"
    );
    expect(await applyInstallBudget('2000000', db)).toBe('unchanged');
    // Otherwise the same overrun would be reported again after every restart.
    const alarm = await db.query(
      "SELECT last_alert_state FROM app.ai_budget WHERE scope = 'instance'"
    );
    expect(alarm.rows[0].last_alert_state).toBe('exhausted');
  });

  it('eine geänderte Angabe in der .env gilt, solange niemand die Regel bearbeitet hat', async () => {
    await applyInstallBudget('2000000', db);
    expect(await applyInstallBudget('5000000', db)).toBe('applied');
    expect(await regel()).toMatchObject({ limit_tokens: '5000000', enforce: true });
  });

  it('0 misst nur — die Grenze der Regel bleibt', async () => {
    await applyInstallBudget('2000000', db);
    expect(await applyInstallBudget('0', db)).toBe('applied');
    expect(await regel()).toMatchObject({ limit_tokens: '2000000', enforce: false });
  });

  it('eine von einer Person bearbeitete Regel bleibt, wie sie ist', async () => {
    await db.query(
      "UPDATE app.ai_budget SET limit_tokens = 777, enforce = false, updated_by = 'chefin' WHERE scope = 'instance'"
    );
    expect(await applyInstallBudget('2000000', db)).toBe('unchanged');
    expect(await regel()).toMatchObject({
      limit_tokens: '777',
      enforce: false,
      updated_by: 'chefin',
    });
  });

  it('eine gelöschte Regel wird nicht neu angelegt', async () => {
    await db.query("DELETE FROM app.ai_budget WHERE scope = 'instance'");
    expect(await applyInstallBudget('2000000', db)).toBe('unchanged');
    expect(await regel()).toBeUndefined();
  });
});
