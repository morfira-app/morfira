import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The latest deliveries to a webhook (ADR 0441) against a **real** Postgres with the migrated table
 * `app.application_event`: a dummy checks neither `payload->>'actionId'` against a number in the
 * JSON nor the cast of `bodyVerified`. Plus the path of a rejection into the table
 * (`protokolliereAblehnung` → `persistEvent`).
 *
 * Runs only with `TEST_PG_URL` (via `pnpm test:pg`, which creates a migrated database per file).
 */

const URL = process.env['TEST_PG_URL'];

const halter = vi.hoisted(() => ({ db: null as pg.Pool | null }));
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => (halter.db as pg.Pool).query(...(a as [string])) },
}));

const { letzteZustellungen, protokolliereAblehnung, protokolliereHandshake } =
  await import('../services/actions/webhook-eingang.js');

describe.skipIf(!URL)('Webhook-Zustellungen (Postgres)', () => {
  beforeAll(async () => {
    halter.db = new pg.Pool({ connectionString: URL });
    const name = (await halter.db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!
      .n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    await halter.db.query(
      `INSERT INTO app.application_event (name, app_id, payload, created_at) VALUES
        ('webhook:received', 7, '{"appId":7,"actionId":5,"bodyVerified":true,"bodyBytes":3}', now() - interval '3 min'),
        ('webhook:received', 7, '{"appId":7,"actionId":6,"bodyVerified":false}', now() - interval '2 min'),
        ('webhook:received', 8, '{"appId":8,"actionId":5,"bodyVerified":false}', now() - interval '2 min'),
        ('action:completed', 7, '{"appId":7,"actionId":5,"runId":1}', now() - interval '1 min')`
    );
  });
  afterAll(async () => {
    await halter.db?.end();
  });

  it('liest nur die Webhook-Ereignisse dieser Aktion in dieser App, neueste zuerst', async () => {
    await protokolliereAblehnung(7, 5, 'signature_mismatch');
    await protokolliereHandshake(7, 5, true);
    const z = await letzteZustellungen(7, 5);
    expect(z.map((r) => [r.name, r.reason, r.bodyVerified])).toEqual([
      ['webhook:handshake', null, true],
      ['webhook:rejected', 'signature_mismatch', null],
      ['webhook:received', null, true],
    ]);
    expect(Number.isNaN(Date.parse(z[0]!.createdAt))).toBe(false);
  });

  it('begrenzt die Zahl', async () => {
    expect(await letzteZustellungen(7, 5, 1)).toHaveLength(1);
  });
});
