import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The log of connector calls (ADR 0446, migration 264) against a **real** Postgres: columns and
 * checks of the table, who sees what in oversight (agents for the person who vouches for them; an admin
 * with "all" additionally sees every writing/deleting one), the filters, the overview at the connector including polling
 * from its own log, retention, survival of the app and the reader role.
 *
 * Läuft nur mit `TEST_PG_URL` (über `pnpm test:pg`, das je Datei eine migrierte Datenbank anlegt).
 */

const URL_PG = process.env['TEST_PG_URL'];

const halter = vi.hoisted(() => ({ db: null as pg.Pool | null }));
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (...a: unknown[]) => (halter.db as pg.Pool).query(...(a as [string])),
    connect: () => (halter.db as pg.Pool).connect(),
  },
}));

const { protokolliereAufruf, protokollGeschrieben, raeumeAlteAufrufeAb } =
  await import('../services/http-connectors/aufruf-protokoll.js');
const { aufrufeFuerAufsicht, connectorUebersicht } =
  await import('../services/http-connectors/aufruf-sicht.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');
const { getSystemTarget } = await import('../services/retention/targets.js');

type Ausfuehrend =
  | 'mensch'
  | 'bau-assistent'
  | 'anwender-assistent'
  | 'mcp'
  | 'workflow'
  | 'system';

describe.skipIf(!URL_PG)('Protokoll der Connector-Aufrufe (Postgres)', () => {
  let appId = 0;
  let wegApp = 0;
  const CONNECTOR = 41;

  const aufruf = (
    wer: { bearer: string; verantwortlich: string | null; ausfuehrend: Ausfuehrend },
    e: {
      operation: string;
      wirkung: 'read' | 'write' | 'delete';
      ergebnis?: 'ok' | 'fehler';
      app?: number;
    }
  ) =>
    runWithCostBearer(wer, () =>
      protokolliereAufruf({
        appId: e.app ?? appId,
        connectorId: CONNECTOR,
        connector: 'jira',
        operation: e.operation,
        wirkung: e.wirkung,
        methode: e.wirkung === 'read' ? 'GET' : e.wirkung === 'delete' ? 'DELETE' : 'POST',
        herkunft: { quelle: 'schritt' },
        ergebnis: e.ergebnis ?? 'ok',
        ...(e.ergebnis === 'fehler'
          ? { fehlerArt: 'connector_status', status: 500 }
          : { status: 200 }),
        dauerMs: 12,
        zeilen: 3,
        ergebnisArt: 'zeilen',
      })
    );

  beforeAll(async () => {
    halter.db = new pg.Pool({ connectionString: URL_PG });
    const db = halter.db;
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    const app = async (slug: string) =>
      (
        await db.query<{ id: number }>(
          "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, $1, '{}', $2) RETURNING id",
          [slug, `${slug}_daten`]
        )
      ).rows[0]!.id;
    appId = await app('service');
    wegApp = await app('wegwerf_app');
    // An old entry — the cleanup cycle takes it (retention 90 days).
    await db.query(
      `INSERT INTO app.connector_aufruf (zeit, app_id, connector_id, connector, operation, wirkung,
         methode, quelle, ergebnis, dauer_ms)
       VALUES (now() - interval '100 days', $1, $2, 'jira', 'alt', 'read', 'GET', 'schritt', 'ok', 1)`,
      [appId, CONNECTOR]
    );
    await aufruf(
      { bearer: 'mcp:claude#4', verantwortlich: 'anna', ausfuehrend: 'mcp' },
      { operation: 'vorgaenge', wirkung: 'read' }
    );
    await aufruf(
      { bearer: 'ben', verantwortlich: 'ben', ausfuehrend: 'bau-assistent' },
      { operation: 'anlegen', wirkung: 'write' }
    );
    await aufruf(
      { bearer: 'carla', verantwortlich: 'carla', ausfuehrend: 'mensch' },
      { operation: 'loeschen', wirkung: 'delete', ergebnis: 'fehler' }
    );
    await aufruf(
      { bearer: 'workflow:3', verantwortlich: 'chefin', ausfuehrend: 'workflow' },
      { operation: 'vorgaenge', wirkung: 'read' }
    );
    await aufruf(
      { bearer: 'mcp:claude#4', verantwortlich: 'anna', ausfuehrend: 'mcp' },
      { operation: 'vorgaenge', wirkung: 'read', app: wegApp }
    );
    // Polling writes to its own log — the overview at the connector reads it in addition.
    const wf = (
      await db.query<{ id: number }>(
        `INSERT INTO app.workflow (name, trigger_type, config, created_by)
         VALUES ('Takt', 'poll', '{"nodes":[],"edges":[]}', 'chefin') RETURNING id`
      )
    ).rows[0]!.id;
    await db.query(
      `INSERT INTO app.workflow_abfrage_protokoll
         (workflow_id, begonnen, dauer_ms, connector_id, connector, operation, seiten, elemente, ergebnis)
       VALUES ($1, now(), 30, $2, 'jira', 'neue', 1, 7, 'ok'),
              ($1, now(), 0, $2, 'jira', 'neue', 0, 0, 'uebersprungen')`,
      [wf, CONNECTOR]
    );
    // The log writes decoupled (ADR 0446) — wait here for the triggered entries.
    await protokollGeschrieben();
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  const ANNA = { username: 'anna', roles: [], isAdmin: false };
  const ADMIN = { username: 'admin', roles: [], isAdmin: true };

  it('die Spalten tragen, wer rief — aus dem Kontext', async () => {
    const { rows } = await halter.db!.query(
      `SELECT ausfuehrend, ausloeser, verantwortlich, wirkung, methode, status, ergebnis, zeilen,
              ergebnis_art, anzahl FROM app.connector_aufruf WHERE operation = 'anlegen'`
    );
    expect(rows).toEqual([
      {
        ausfuehrend: 'bau-assistent',
        ausloeser: 'ben',
        verantwortlich: 'ben',
        wirkung: 'write',
        methode: 'POST',
        status: 200,
        ergebnis: 'ok',
        zeilen: 3,
        ergebnis_art: 'zeilen',
        anzahl: 1,
      },
    ]);
  });

  it('Aufsicht: eine Person sieht die Aufrufe ihrer Agenten — nicht die anderer, nicht die von Menschen', async () => {
    const r = await aufrufeFuerAufsicht(ANNA);
    expect(r.zeilen.map((z) => `${z.ausfuehrend}:${z.operation}:${z.verantwortlich}`)).toEqual([
      'mcp:vorgaenge:anna',
      'mcp:vorgaenge:anna',
    ]);
    // "alle" (all) only takes effect for admins.
    expect((await aufrufeFuerAufsicht(ANNA, { alle: true })).zeilen).toHaveLength(2);
  });

  it('Aufsicht, Admin mit „alle“: Agenten und jeder schreibende/löschende — lesende von Menschen und Workflows nicht', async () => {
    const r = await aufrufeFuerAufsicht(ADMIN, { alle: true });
    const ops = r.zeilen.map((z) => `${z.ausfuehrend}:${z.operation}`).sort();
    expect(ops).toEqual([
      'bau-assistent:anlegen',
      'mcp:vorgaenge',
      'mcp:vorgaenge',
      'mensch:loeschen',
    ]);
    expect(r.connectoren).toEqual(['jira']);
    expect(r.operationen).toEqual(['anlegen', 'loeschen', 'vorgaenge']);
    // Without "alle" (all), even an admin only sees what they vouch for.
    expect((await aufrufeFuerAufsicht(ADMIN)).zeilen).toEqual([]);
  });

  it('filtert nach Wirkung, Auslöser, Connector und Operation', async () => {
    const f = async (filter: Parameters<typeof aufrufeFuerAufsicht>[1]) =>
      (await aufrufeFuerAufsicht(ADMIN, { alle: true, ...filter })).zeilen.map((z) => z.operation);
    expect(await f({ filter: { wirkung: 'delete' } })).toEqual(['loeschen']);
    expect((await f({ filter: { ausloeser: 'agent' } })).sort()).toEqual([
      'anlegen',
      'vorgaenge',
      'vorgaenge',
    ]);
    expect(await f({ filter: { ausloeser: 'mensch' } })).toEqual(['loeschen']);
    expect(await f({ filter: { operation: 'anlegen' } })).toEqual(['anlegen']);
    expect(await f({ filter: { connector: 'anderer' } })).toEqual([]);
  });

  it('Übersicht am Connector: alle Aufrufe samt Abruf im Takt, Fehler, durch Agenten — Übersprungenes nicht', async () => {
    const u = await connectorUebersicht(CONNECTOR);
    expect(u).toMatchObject({ tage: 7, aufrufe: 6, fehler: 1, durchAgenten: 3 });
    expect(u.letzte.map((z) => z.quelle)).toContain('abruf');
    const abruf = u.letzte.find((z) => z.quelle === 'abruf')!;
    expect(abruf).toMatchObject({ ausfuehrend: 'system', operation: 'neue', zeilen: 7 });
  });

  it('Aufbewahrung: der Eintrag älter als 90 Tage wird abgeräumt (Takt, nicht beim Schreiben); das Systemziel gibt es', async () => {
    const alt = async () =>
      (await halter.db!.query("SELECT 1 FROM app.connector_aufruf WHERE operation = 'alt'")).rows
        .length;
    // Writing alone does not clean up.
    expect(await alt()).toBe(1);
    expect(await raeumeAlteAufrufeAb()).toBe(1);
    expect(await alt()).toBe(0);
    expect(getSystemTarget('connector_calls')).toMatchObject({
      table: 'app.connector_aufruf',
      dateColumn: 'zeit',
    });
  });

  it('freier Pfad (ohne Operation) und abgewiesener Versuch: gespeichert; die Übersicht zählt nur Gesendetes', async () => {
    const eintrag = {
      appId,
      connectorId: 77,
      connector: 'frei',
      operation: '',
      wirkung: 'read' as const,
      methode: 'GET',
      dauerMs: 5,
    };
    runWithCostBearer({ bearer: 'mcp:x#1', verantwortlich: 'anna', ausfuehrend: 'mcp' }, () => {
      protokolliereAufruf({
        ...eintrag,
        herkunft: { quelle: 'freier_pfad', werkzeug: 'apps_call_http_connector' },
        ergebnis: 'ok',
      });
      protokolliereAufruf({
        ...eintrag,
        operation: 'anlegen',
        wirkung: 'write',
        methode: 'POST',
        herkunft: { quelle: 'schritt' },
        ergebnis: 'abgewiesen',
        fehlerArt: 'connector_not_read',
      });
    });
    await protokollGeschrieben();
    const u = await connectorUebersicht(77);
    expect(u.aufrufe).toBe(1);
    expect(u.letzte.map((z) => `${z.quelle}:${z.ergebnis}`).sort()).toEqual([
      'freier_pfad:ok',
      'schritt:abgewiesen',
    ]);
    // The free path is not a filter value of the operation.
    expect((await aufrufeFuerAufsicht(ANNA)).operationen).not.toContain('');
  });

  it('nur Namen und Zahlen: eine unbekannte Wirkung oder Quelle lehnt die Tabelle ab', async () => {
    await expect(
      halter.db!.query(
        `INSERT INTO app.connector_aufruf (connector, operation, wirkung, methode, quelle, ergebnis, dauer_ms)
         VALUES ('x', 'y', 'peek', 'GET', 'schritt', 'ok', 1)`
      )
    ).rejects.toThrow(/check/i);
    await expect(
      halter.db!.query(
        `INSERT INTO app.connector_aufruf (connector, operation, wirkung, methode, quelle, ergebnis, dauer_ms)
         VALUES ('x', 'y', 'read', 'GET', 'irgendwas', 'ok', 1)`
      )
    ).rejects.toThrow(/check/i);
  });

  it('der Eintrag überlebt das Löschen seiner App (app_id wird leer)', async () => {
    await halter.db!.query('DELETE FROM app.application WHERE id = $1', [wegApp]);
    const { rows } = await halter.db!.query(
      "SELECT app_id FROM app.connector_aufruf WHERE verantwortlich = 'anna' AND connector_id = 41 ORDER BY id"
    );
    expect(rows.map((r) => r['app_id'])).toEqual([appId, null]);
  });

  it('die Leserolle für verfasstes SQL sieht das Protokoll nicht', async () => {
    const r = await halter.db!.query<{ da: boolean; liest: boolean | null }>(
      `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') AS da,
              CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader')
                   THEN has_table_privilege('app_reader', 'app.connector_aufruf', 'SELECT') END AS liest`
    );
    expect(r.rows[0]).toEqual({ da: true, liest: false });
  });
});
