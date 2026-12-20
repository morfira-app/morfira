import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Skill seam `http-connector` (ADR 0449) — the **lifecycle** against a real, fully migrated
 * Postgres and through the real administration routes: installing creates no connector, only
 * activating makes the template selectable (external, with origin “from skill …”); a human creates one from it
 * (switched off, origin on the connector); an update of the skill does not touch the connector; deactivating
 * and removing take the template out of the selection and leave the connector in place — the list shows
 * that the skill is missing. In addition: a template that fails the format is missing from the selection, is listed beside it with
 * a reason, creates nothing — and its skill stays removable.
 *
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { getCatalogEntry } = await import('../services/skills/catalog.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

const app = createApp();
const admin = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: [],
  isAdmin: true,
  isSuperAdmin: false,
});
const get = (pfad: string) => request(app).get(pfad).set('Authorization', `Bearer ${admin}`);
const post = (pfad: string, body: object = {}) =>
  request(app).post(pfad).set('Authorization', `Bearer ${admin}`).send(body);
const put = (pfad: string, body: object) =>
  request(app).put(pfad).set('Authorization', `Bearer ${admin}`).send(body);
const del = (pfad: string) => request(app).delete(pfad).set('Authorization', `Bearer ${admin}`);

const sql = <T extends pg.QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
) => halter.db!.query<T>(text, params);

const QUELLE = { skill: { key: 'beispiel-konnektor', vorlage: 'beispiel-auftraege' } };
const WERTE = { rechner: 'auftraege.firma.example', api_token: 'AUFTRAEGE_API_TOKEN' };

type Manifest = {
  meta: Record<string, unknown>;
  provides: Array<{ seam: string; content: Record<string, unknown> }>;
  requires: string[];
};
const beispiel = (): Manifest =>
  JSON.parse(JSON.stringify(getCatalogEntry('beispiel-konnektor')!.manifest)) as Manifest;

interface ListenZeile {
  id: number;
  name: string;
  is_active: boolean;
  config: Record<string, unknown>;
  herkunft: Record<string, unknown> | null;
  herkunft_skill: {
    id: number;
    status: string;
    version: string;
    name: string;
    source: string;
    vorlageDa: boolean;
  } | null;
}
const liste = async (): Promise<ListenZeile[]> =>
  (await get('/api/admin/global/http-connectors')).body.data as ListenZeile[];

describe.skipIf(!URL)('Skill-Seam http-connector (Postgres)', () => {
  let skillId = 0;
  let connectorId = 0;
  let configNachAnlegen = '';

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 3 });
    const da = await halter.db.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'application_http_connector' AND column_name = 'herkunft'"
    );
    if (da.rowCount === 0)
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
  }, 240_000);

  afterAll(async () => {
    await halter.db?.end();
  });

  it('Installieren (Entwurf) legt nichts an und bietet nichts an — die Skill-Ansicht nennt Rechner und Wirkung', async () => {
    const vorher = (await sql('SELECT count(*)::int AS n FROM app.application_http_connector'))
      .rows[0]!['n'];
    const res = await post('/api/admin/skill-catalog/beispiel-konnektor/install');
    expect(res.status).toBe(201);
    skillId = res.body.data.id as number;
    expect(res.body.data.status).toBe('draft');

    const auswahl = (await get('/api/admin/connector-templates')).body;
    expect(
      (auswahl.data as Array<{ key: string }>).some((v) => v.key === 'beispiel-auftraege')
    ).toBe(false);

    const ansicht = (await get(`/api/admin/skills/${skillId}/connector-templates`)).body.data;
    expect(ansicht).toEqual([
      expect.objectContaining({
        key: 'beispiel-auftraege',
        gueltig: true,
        rechner: [{ feld: 'baseUrl', host: '{{rechner}}', frei: true }],
        operationen: { read: 2, write: 0, delete: 0 },
      }),
    ]);
    expect(
      (await sql('SELECT count(*)::int AS n FROM app.application_http_connector')).rows[0]!['n']
    ).toBe(vorher);
  });

  it('Aktivieren macht die Vorlage wählbar — fremd, mit Herkunft „aus Skill“; es entsteht kein Connector', async () => {
    const vorher = (await sql('SELECT count(*)::int AS n FROM app.application_http_connector'))
      .rows[0]!['n'];
    const res = await post(`/api/admin/skills/${skillId}/activate`);
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('active');
    expect(
      (await sql('SELECT count(*)::int AS n FROM app.application_http_connector')).rows[0]!['n']
    ).toBe(vorher);

    const auswahl = (await get('/api/admin/connector-templates')).body;
    const eintrag = (auswahl.data as Array<Record<string, unknown>>).find(
      (v) => v['key'] === 'beispiel-auftraege'
    );
    expect(eintrag).toMatchObject({
      herkunft: 'fremd',
      ursprung: {
        art: 'skill',
        skill: { key: 'beispiel-konnektor', version: '1.0.0', source: 'catalog' },
      },
      verification: { status: 'unverified' },
    });
    // Werksvorlagen bleiben Werk.
    expect(
      (auswahl.data as Array<Record<string, unknown>>).find((v) => v['key'] === 'jira-cloud')
    ).toMatchObject({ herkunft: 'werk', ursprung: { art: 'werk' } });
  });

  it('Vorschau: fremd, Rechner geparst, Abruf-Empfehlung schon hier „laut Datei“ (K6)', async () => {
    const res = await post('/api/admin/global/http-connectors/from-template/preview', {
      ...QUELLE,
      values: WERTE,
    });
    expect(res.status).toBe(200);
    const v = res.body.data;
    expect(v.herkunft).toBe('fremd');
    expect(v.ursprung).toMatchObject({ art: 'skill', skill: { key: 'beispiel-konnektor' } });
    expect(v.hosts).toEqual([{ feld: 'baseUrl', host: 'auftraege.firma.example' }]);
    const op = (v.connector.operations as Array<Record<string, unknown>>).find(
      (o) => o['key'] === 'auftraege_lesen'
    );
    expect(op?.['pollHintLautDatei']).toBe(true);
  });

  it('Anlegen: ausgeschaltet, ohne Bestätigung, Herkunft am Connector und im Audit', async () => {
    const res = await post('/api/admin/global/http-connectors/from-template', {
      ...QUELLE,
      values: WERTE,
    });
    expect(res.status).toBe(201);
    connectorId = res.body.data.id as number;
    const zeile = (
      await sql<{ is_active: boolean; config: Record<string, unknown>; herkunft: unknown }>(
        'SELECT is_active, config, herkunft FROM app.application_http_connector WHERE id = $1',
        [connectorId]
      )
    ).rows[0]!;
    expect(zeile.is_active).toBe(false);
    expect(JSON.stringify(zeile.config)).not.toContain('readConfirmed');
    expect(zeile.herkunft).toEqual({
      art: 'skill',
      vorlage: 'beispiel-auftraege',
      titel: 'Beispiel: Aufträge einer Fachanwendung',
      stand: '2026-11-14',
      skill: {
        id: skillId,
        key: 'beispiel-konnektor',
        name: 'Beispiel: Konnektor als Skill',
        version: '1.0.0',
        source: 'catalog',
      },
    });
    configNachAnlegen = JSON.stringify(zeile.config);
    const audit = (
      await sql<{ after: unknown }>(
        "SELECT after FROM app.audit_log WHERE object_type = 'application_http_connector' AND object_id = $1",
        [String(connectorId)]
      )
    ).rows[0]!;
    expect(audit.after).toMatchObject({
      herkunft: 'fremd',
      ursprung: 'skill',
      skill: { key: 'beispiel-konnektor', version: '1.0.0' },
    });
  });

  it('ein Update des Skills fasst den Connector nicht an — die Liste zeigt die neue Fassung, der Vergleich die Unterschiede', async () => {
    const neu = beispiel();
    neu.meta['version'] = '1.1.0';
    const ops = (neu.provides[0]!.content['connector'] as { config: { operations: unknown[] } })
      .config.operations as Array<Record<string, unknown>>;
    ops[1]!['label'] = 'Einen Auftrag lesen';
    ops.push({
      key: 'kunden_lesen',
      label: 'Kunden lesen',
      effect: 'read',
      method: 'GET',
      path: '/kunden',
      params: [],
    });
    (neu.provides[0]!.content['operationNotes'] as Record<string, unknown>)['kunden_lesen'] = {
      source: 'https://example.com/beispiel-auftraege/api',
    };
    const res = await put(`/api/admin/skills/${skillId}`, { manifest: neu });
    expect(res.status).toBe(200);

    const zeile = (
      await sql<{ config: unknown; herkunft: { skill: { version: string } } }>(
        'SELECT config, herkunft FROM app.application_http_connector WHERE id = $1',
        [connectorId]
      )
    ).rows[0]!;
    expect(JSON.stringify(zeile.config)).toBe(configNachAnlegen);
    expect(zeile.herkunft.skill.version).toBe('1.0.0');

    const inListe = (await liste()).find((c) => c.id === connectorId)!;
    expect(inListe.herkunft_skill).toMatchObject({
      id: skillId,
      status: 'active',
      version: '1.1.0',
      name: 'Beispiel: Konnektor als Skill',
      vorlageDa: true,
    });

    const vergleich = await post('/api/admin/global/http-connectors/from-template/preview', {
      ...QUELLE,
      vergleichMit: connectorId,
    });
    expect(vergleich.body.data.vergleich).toMatchObject({
      neu: ['kunden_lesen'],
      geaendert: ['auftrag_lesen'],
      entfallen: [],
      gleich: ['auftraege_lesen'],
    });
  });

  it('Deaktivieren nimmt die Vorlage aus der Auswahl; der Connector bleibt', async () => {
    expect((await post(`/api/admin/skills/${skillId}/deactivate`)).status).toBe(200);
    const auswahl = (await get('/api/admin/connector-templates')).body;
    expect(
      (auswahl.data as Array<{ key: string }>).some((v) => v.key === 'beispiel-auftraege')
    ).toBe(false);
    const anlegen = await post('/api/admin/global/http-connectors/from-template', {
      ...QUELLE,
      values: WERTE,
      name: 'zweiter',
    });
    expect(anlegen.status).toBe(404);
    const c = (await liste()).find((x) => x.id === connectorId)!;
    expect(c.herkunft_skill?.status).toBe('draft');
    expect(JSON.stringify(c.config)).toBe(configNachAnlegen);
  });

  it('Entfernen lässt den Connector stehen — mit Herkunft, der Skill fehlt', async () => {
    expect((await del(`/api/admin/skills/${skillId}`)).status).toBe(200);
    const c = (await liste()).find((x) => x.id === connectorId)!;
    expect(c).toBeDefined();
    expect(c.herkunft).toMatchObject({ art: 'skill', skill: { key: 'beispiel-konnektor' } });
    expect(c.herkunft_skill).toBeNull();
    expect(JSON.stringify(c.config)).toBe(configNachAnlegen);
  });

  it('Installieren lehnt eine ungültige Vorlage mit Grund ab', async () => {
    const kaputt = beispiel();
    kaputt.meta['key'] = 'kaputter-konnektor';
    const auth = (kaputt.provides[0]!.content['connector'] as { config: { auth: object } }).config;
    auth.auth = { kind: 'bearer', tokenRef: '${secret:db:FREMD}' };
    const res = await post('/api/admin/skills', { manifest: kaputt });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.details.skillBefunde)).toContain('secretLiteral');
    expect((await sql("SELECT 1 FROM app.skill WHERE key = 'kaputter-konnektor'")).rowCount).toBe(
      0
    );
  });

  it('beim Laden: eine Vorlage, die das Format (heute) nicht besteht, fehlt in der Auswahl, wird genannt — und der Skill bleibt entfernbar', async () => {
    // As if a later version of the product had tightened the rules: bypassing installation.
    const alt = beispiel();
    alt.meta['key'] = 'alter-konnektor';
    (alt.provides[0]!.content['connector'] as { config: Record<string, unknown> }).config[
      'baseUrl'
    ] = 'https://user@{{rechner}}/api/v1';
    const id = (
      await sql<{ id: number }>(
        `INSERT INTO app.skill (key, name, version, source, status, manifest, created_by)
         VALUES ('alter-konnektor', 'Alter Konnektor', '1.0.0', 'manual', 'active', $1, 'admin') RETURNING id`,
        [JSON.stringify(alt)]
      )
    ).rows[0]!.id;

    const auswahl = (await get('/api/admin/connector-templates')).body;
    expect(
      (auswahl.data as Array<{ ursprung: { skill?: { key: string } } }>).some(
        (v) => v.ursprung.skill?.key === 'alter-konnektor'
      )
    ).toBe(false);
    expect(auswahl.ungueltig).toEqual([
      expect.objectContaining({
        skill: expect.objectContaining({ key: 'alter-konnektor' }),
        key: 'beispiel-auftraege',
        befunde: expect.arrayContaining([expect.objectContaining({ code: 'urlTemplate' })]),
      }),
    ]);
    const ansicht = (await get(`/api/admin/skills/${id}/connector-templates`)).body.data;
    expect(ansicht[0]).toMatchObject({ gueltig: false, key: 'beispiel-auftraege' });

    const anlegen = await post('/api/admin/global/http-connectors/from-template', {
      skill: { key: 'alter-konnektor', vorlage: 'beispiel-auftraege' },
      values: WERTE,
      name: 'aus altem Skill',
    });
    expect(anlegen.status).toBe(400);
    expect(anlegen.body.details.vorlageFehler[0].code).toBe('urlTemplate');

    // Removing is not strict — otherwise the skill would stay forever: uninstalling from “active” …
    expect((await del(`/api/admin/skills/${id}`)).status).toBe(200);
    expect((await sql('SELECT 1 FROM app.skill WHERE id = $1', [id])).rowCount).toBe(0);
    // … and deactivating a second, equally old skill.
    alt.meta['key'] = 'alter-konnektor-2';
    const id2 = (
      await sql<{ id: number }>(
        `INSERT INTO app.skill (key, name, version, source, status, manifest, created_by)
         VALUES ('alter-konnektor-2', 'Alter Konnektor 2', '1.0.0', 'manual', 'active', $1, 'admin') RETURNING id`,
        [JSON.stringify(alt)]
      )
    ).rows[0]!.id;
    const aus = await post(`/api/admin/skills/${id2}/deactivate`);
    expect(aus.status).toBe(200);
    expect(aus.body.data.status).toBe('draft');
  });

  it('Leserolle: Die Herkunft ist lesbar wie der Rest des Connectors (nichts Geheimes darin)', async () => {
    const client = await halter.db!.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE app_reader');
      const r = await client.query(
        'SELECT herkunft FROM app.application_http_connector WHERE id = $1',
        [connectorId]
      );
      expect(r.rows[0]?.herkunft).toMatchObject({ art: 'skill' });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  // ── Korrekturrunde (M2, M3, K2, K4) ─────────────────────────────────────────────────────────

  describe('Korrekturrunde: Herkunft „Assistent“, Rückfrage-Grundlage bei Update/Rückgriff, Neuinstallation, entfallene Vorlage', () => {
    let agentSkill = 0;
    let agentConnector = 0;
    const AGENT_QUELLE = { skill: { key: 'agent-konnektor', vorlage: 'beispiel-auftraege' } };
    const agentManifest = (version: string, baseUrl?: string, vorlageKey?: string) => {
      const m = beispiel();
      m.meta['key'] = 'agent-konnektor';
      m.meta['name'] = 'Vom Assistenten';
      m.meta['version'] = version;
      const c = m.provides[0]!.content;
      if (vorlageKey) c['key'] = vorlageKey;
      if (baseUrl)
        (c['connector'] as { config: Record<string, unknown> }).config['baseUrl'] = baseUrl;
      return m;
    };

    it('M3: ein Entwurf des Assistenten trägt „agent“ bis an den Connector und ins Audit', async () => {
      const tool = AGENT_TOOLS.find((t) => t.definition.name === 'save_skill_draft')!;
      const out = JSON.parse(
        await tool.handler({ manifest: agentManifest('1.0.0') }, {
          appId: null,
          username: 'admin',
          runId: null,
        } as never)
      ) as { skillId: number };
      agentSkill = out.skillId;
      expect((await post(`/api/admin/skills/${agentSkill}/activate`)).status).toBe(200);
      const auswahl = (await get('/api/admin/connector-templates')).body.data as Array<{
        ursprung: { skill?: { key: string; source: string } };
      }>;
      expect(
        auswahl.find((v) => v.ursprung.skill?.key === 'agent-konnektor')?.ursprung.skill?.source
      ).toBe('agent');
      const res = await post('/api/admin/global/http-connectors/from-template', {
        ...AGENT_QUELLE,
        values: WERTE,
        name: 'vom Assistenten',
      });
      expect(res.status).toBe(201);
      agentConnector = res.body.data.id as number;
      const c = (await liste()).find((x) => x.id === agentConnector)!;
      expect(c.herkunft).toMatchObject({ skill: { id: agentSkill, source: 'agent' } });
      expect(c.herkunft_skill).toMatchObject({ id: agentSkill, source: 'agent' });
      const audit = (
        await sql<{ after: unknown }>(
          "SELECT after FROM app.audit_log WHERE object_type = 'application_http_connector' AND object_id = $1",
          [String(agentConnector)]
        )
      ).rows[0]!;
      expect(audit.after).toMatchObject({ skill: { key: 'agent-konnektor', source: 'agent' } });
    });

    it('M2: der Vergleich am Connector nennt eine andere Basis-Adresse — oben, als wichtig', async () => {
      await put(`/api/admin/http-connectors/${agentConnector}`, {
        config: {
          ...(await liste()).find((x) => x.id === agentConnector)!.config,
          baseUrl: 'https://anderer.example/api/v1',
        },
      });
      const v = await post('/api/admin/global/http-connectors/from-template/preview', {
        ...AGENT_QUELLE,
        vergleichMit: agentConnector,
      });
      expect(v.body.data.vergleich.verbindung[0]).toMatchObject({
        feld: 'baseUrl',
        vorher: 'https://anderer.example/api/v1',
        wichtig: true,
      });
    });

    it('N1: ein inhaltsgleiches Update (nur neue Version) behält „agent“ — Rückfrage-Grundlage und Versionsliste sagen es', async () => {
      const gleich = agentManifest('1.0.1');
      const v = await post(`/api/admin/skills/${agentSkill}/connector-templates/vergleich`, {
        manifest: gleich,
      });
      expect(v.body.data.quelle).toBe('agent');
      expect((await put(`/api/admin/skills/${agentSkill}`, { manifest: gleich })).status).toBe(200);
      expect(
        (await sql<{ source: string }>('SELECT source FROM app.skill WHERE id = $1', [agentSkill]))
          .rows[0]!.source
      ).toBe('agent');
      const versionen = (await get(`/api/admin/skills/${agentSkill}/versions`)).body.data as Array<{
        version: number;
        source: string | null;
      }>;
      expect(versionen.every((x) => x.source === 'agent')).toBe(true);
      // A new connector from this version is still marked.
      const c = await post('/api/admin/global/http-connectors/from-template', {
        ...AGENT_QUELLE,
        values: WERTE,
        name: 'vom Assistenten 2',
      });
      expect(c.status).toBe(201);
      expect((await liste()).find((x) => x.id === c.body.data.id)?.herkunft).toMatchObject({
        skill: { source: 'agent' },
      });
    });

    it('M2/M3: vor dem Update nennt der Server den neuen Rechner; das Update macht die Fassung „manual“, das Audit nennt die Rechner', async () => {
      const neu = agentManifest('1.1.0', 'https://{{rechner}}.boese.example/api/v1');
      // A placeholder in the host as a DNS label needs the form dns-label.
      (neu.provides[0]!.content['placeholders'] as Array<Record<string, unknown>>)[0]!['format'] =
        'dns-label';
      (neu.provides[0]!.content['placeholders'] as Array<Record<string, unknown>>)[0]!['example'] =
        'firma';
      const vergleich = await post(
        `/api/admin/skills/${agentSkill}/connector-templates/vergleich`,
        {
          manifest: neu,
        }
      );
      expect(vergleich.status).toBe(200);
      expect(vergleich.body.data.vorlagen[0]).toMatchObject({
        art: 'geaendert',
        rechnerNeu: ['{{rechner}}.boese.example'],
      });
      expect((await put(`/api/admin/skills/${agentSkill}`, { manifest: neu })).status).toBe(200);
      const zeile = (
        await sql<{ source: string }>('SELECT source FROM app.skill WHERE id = $1', [agentSkill])
      ).rows[0]!;
      expect(zeile.source).toBe('manual');
      const audit = (
        await sql<{ after: { konnektorRechner?: { vorher: string[]; nachher: string[] } } }>(
          "SELECT after FROM app.audit_log WHERE object_type = 'skill' AND object_id = 'agent-konnektor' AND action = 'update' ORDER BY id DESC LIMIT 1"
        )
      ).rows[0]!;
      expect(audit.after.konnektorRechner).toEqual({
        vorher: ['beispiel-auftraege: {{rechner}}'],
        nachher: ['beispiel-auftraege: {{rechner}}.boese.example'],
      });
      // N4: The change of the connection is also in the audit — an update through the API does not ask.
      expect(
        (audit.after as { konnektorVerbindung?: unknown[] }).konnektorVerbindung
      ).toContainEqual({
        vorlage: 'beispiel-auftraege',
        feld: 'baseUrl',
        vorher: 'https://{{rechner}}/api/v1',
        nachher: 'https://{{rechner}}.boese.example/api/v1',
      });
    });

    it('M3: der Rückgriff auf die Fassung des Assistenten macht sie wieder „agent“ — und der Vergleich sagt es vorher', async () => {
      const versionen = (await get(`/api/admin/skills/${agentSkill}/versions`)).body.data as Array<{
        version: number;
        comment: string | null;
      }>;
      const erste = versionen.find((v) => v.comment === 'activate')!;
      const vergleich = await post(
        `/api/admin/skills/${agentSkill}/connector-templates/vergleich`,
        {
          version: erste.version,
        }
      );
      expect(vergleich.body.data.quelle).toBe('agent');
      expect(vergleich.body.data.vorlagen[0].rechnerNeu).toEqual(['{{rechner}}']);
      expect(
        (await post(`/api/admin/skills/${agentSkill}/versions/${erste.version}/restore`)).status
      ).toBe(200);
      expect(
        (await sql<{ source: string }>('SELECT source FROM app.skill WHERE id = $1', [agentSkill]))
          .rows[0]!.source
      ).toBe('agent');
    });

    it('K4: entfällt die Vorlage in einer neuen Fassung, sagt die Liste es, und der Vergleich antwortet mit einem Code', async () => {
      const ohne = agentManifest('1.2.0', undefined, 'andere-vorlage');
      expect((await put(`/api/admin/skills/${agentSkill}`, { manifest: ohne })).status).toBe(200);
      const c = (await liste()).find((x) => x.id === agentConnector)!;
      expect(c.herkunft_skill).toMatchObject({ version: '1.2.0', vorlageDa: false });
      const v = await post('/api/admin/global/http-connectors/from-template/preview', {
        ...AGENT_QUELLE,
        vergleichMit: agentConnector,
      });
      expect(v.status).toBe(404);
      expect(v.body.code).toBe('CONNECTOR_TEMPLATE_GONE');
    });

    it('K2: nach Löschen und Neuinstallieren gleicher Kennung ist es eine andere Installation', async () => {
      expect((await del(`/api/admin/skills/${agentSkill}`)).status).toBe(200);
      const neu = await post('/api/admin/skills', { manifest: agentManifest('9.0.0') });
      expect(neu.status).toBe(201);
      expect(neu.body.data.source).toBe('manual');
      await post(`/api/admin/skills/${neu.body.data.id}/activate`);
      const c = (await liste()).find((x) => x.id === agentConnector)!;
      expect(c.herkunft_skill?.id).toBe(neu.body.data.id);
      expect(c.herkunft?.['skill']).toMatchObject({ id: agentSkill });
      expect(c.herkunft_skill?.id).not.toBe(agentSkill);
    });
  });
});
