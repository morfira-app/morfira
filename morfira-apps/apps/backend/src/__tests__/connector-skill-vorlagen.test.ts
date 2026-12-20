import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  HTTP_CONNECTOR_SKILL_VORLAGEN_MAX,
  connectorCallStepSchema,
  fillConnectorTemplate,
  type HttpConnectorConfig,
} from '@morfira/zod-schemas';

import type { AgentToolContext } from '../services/ai/tools.js';

/**
 * Skill seam `http-connector` (ADR 0449) without a database: the strict check on installing, the
 * lenient removal, the capability, the boundary to the assistant — and the **example skill** from the
 * catalog: its template passes the format, and each of its operations runs through the step
 * `connector_call` (the same dispatch as in operation) against a strict in-process test server. The
 * lifecycle against a real database is checked by `connector-skill-seam-pg.test.ts`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({ query: queryMock, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
// Secrets without a database: `${secret:db:NAME}` → `geheim-NAME`.
vi.mock('../services/secrets/service.js', async (orig) => {
  const echt = await orig<typeof import('../services/secrets/service.js')>();
  const ersetze = (v: string) =>
    v.replace(/\$\{secret:db:([^}]+)\}/g, (_m, k: string) => `geheim-${k}`);
  return {
    ...echt,
    resolveSecretRefs: vi.fn(async (v: string) => ersetze(v)),
    resolveSecret: vi.fn(async (ref: string | null | undefined) =>
      ref ? ersetze(ref.startsWith('${') ? ref : `\${secret:${ref}}`) : undefined
    ),
  };
});

const { parseSkillManifest, manifestUsedCapabilities, getCatalogEntry } =
  await import('../services/skills/index.js');
const { skillVorlagenPruefen } =
  await import('../services/http-connectors/vorlagen/skill-vorlagen.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
await import('../services/actions/steps-io.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');

type Manifest = {
  meta: Record<string, unknown>;
  provides: Array<{ seam: string; content: Record<string, unknown> }>;
  requires: string[];
};
const beispiel = (): Manifest =>
  JSON.parse(JSON.stringify(getCatalogEntry('beispiel-konnektor')!.manifest)) as Manifest;
const vorlage = (m: Manifest) => m.provides[0]!.content;
const fehler = (fn: () => unknown): { message: string; details?: unknown } => {
  try {
    fn();
  } catch (err) {
    return err as { message: string; details?: unknown };
  }
  throw new Error('erwartete eine Ablehnung');
};

/** An active skill with the example's template in the (mocked) database. */
function aktiverSkill(m: Manifest = beispiel()) {
  queryMock.mockImplementation((sql: string) => {
    if (/FROM app\.skill/.test(sql))
      return Promise.resolve({
        rows: [
          {
            id: 3,
            key: m.meta['key'],
            name: m.meta['name'],
            version: m.meta['version'],
            source: 'catalog',
            status: 'active',
            manifest: m,
          },
        ],
      });
    if (/INSERT INTO app\.application_http_connector/.test(sql))
      return Promise.resolve({ rows: [{ id: 81 }], rowCount: 1 });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('Prüfung beim Installieren (Seam-Hook `pruefen`)', () => {
  it('der Beispiel-Skill besteht streng; er braucht nur seam:register:http-connector', () => {
    const p = parseSkillManifest(beispiel());
    expect(p.provides.map((x) => x.seam)).toEqual(['http-connector']);
    // No net:http — delivering a file is not network access (ADR 0449 § 3).
    expect(manifestUsedCapabilities(p)).toEqual(['seam:register:http-connector']);
  });

  it('eine Vorlage, die das Format nicht besteht, lässt das Installieren scheitern — mit Fundstelle', () => {
    const m = beispiel();
    (vorlage(m)['connector'] as { config: Record<string, unknown> }).config['auth'] = {
      kind: 'bearer',
      tokenRef: '${secret:db:FREMD}',
    };
    const e = fehler(() => parseSkillManifest(m));
    expect(e.message).toMatch(/provides\[0\] \(http-connector\)/);
    expect(JSON.stringify(e.details)).toContain('secretLiteral');
  });

  it('eine Lese-Bestätigung reist auch in einem Skill nicht (fremd: keine Bestätigung)', () => {
    const m = beispiel();
    const ops = (vorlage(m)['connector'] as { config: { operations: Array<object> } }).config
      .operations;
    ops.push({
      key: 'suche',
      label: 'Suche',
      effect: 'read',
      method: 'POST',
      path: '/suche',
      readConfirmed: true,
    });
    (vorlage(m)['operationNotes'] as Record<string, unknown>)['suche'] = {
      source: 'https://example.com/x',
    };
    expect(JSON.stringify(fehler(() => parseSkillManifest(m)).details)).toContain('readConfirmed');
  });

  it('Entfernen liest nachsichtig: Eine Vorlage, die eine spätere Regel nicht besteht, hält den Skill nicht fest', () => {
    const m = beispiel();
    (vorlage(m)['connector'] as { config: Record<string, unknown> }).config['baseUrl'] =
      'https://user@{{rechner}}/api';
    expect(() => parseSkillManifest(m)).toThrow();
    expect(parseSkillManifest(m, { pruefen: false }).provides).toHaveLength(1);
  });

  it('keine Kennung doppelt, höchstens zehn Vorlagen je Skill — der Rest mit Grund', () => {
    const v = vorlage(beispiel());
    const r = skillVorlagenPruefen([v, v]);
    expect(r[0]!.befunde).toEqual([]);
    expect(r[1]!.befunde[0]!.code).toBe('duplicateKey');
    const viele = Array.from({ length: HTTP_CONNECTOR_SKILL_VORLAGEN_MAX + 1 }, (_x, i) => ({
      ...v,
      key: `vorlage-${i}`,
    }));
    const rv = skillVorlagenPruefen(viele);
    expect(rv.filter((x) => x.befunde.length === 0)).toHaveLength(
      HTTP_CONNECTOR_SKILL_VORLAGEN_MAX
    );
    expect(rv[HTTP_CONNECTOR_SKILL_VORLAGEN_MAX]!.befunde[0]!.code).toBe('tooMany');
  });

  it('der Inhalt ist eine Vorlagen-Datei — sonst scheitert schon das Schema', () => {
    const m = beispiel();
    m.provides[0]!.content = { typeKey: 'x' };
    expect(fehler(() => parseSkillManifest(m, { pruefen: false })).message).toMatch(
      /connector template/
    );
  });
});

describe('Der Assistent bekommt Skill-Vorlagen nicht (ADR 0449 § 3, wie Dateien)', () => {
  const werkzeug = (name: string) => AGENT_TOOLS.find((x) => x.definition.name === name)!;
  const ctx = () => ({ appId: 5, username: 'admin', runId: 31 }) as AgentToolContext;

  it('list_connector_templates nennt nur Werksvorlagen, auch wenn ein Skill eine liefert', async () => {
    aktiverSkill();
    const out = JSON.parse(await werkzeug('list_connector_templates').handler({}, ctx())) as Array<{
      key: string;
    }>;
    expect(out.map((t) => t.key).sort()).toEqual(['jira-cloud', 'microsoft-graph']);
  });

  it('create_connector_from_template mit der Kennung einer Skill-Vorlage: nicht gefunden, nichts angelegt', async () => {
    aktiverSkill();
    await expect(
      werkzeug('create_connector_from_template').handler(
        {
          template: 'beispiel-auftraege',
          values: { rechner: 'auftraege.firma.example', api_token: 'T' },
        },
        ctx()
      )
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(
      queryMock.mock.calls.filter((c) =>
        /INSERT INTO app\.application_http_connector/.test(String(c[0]))
      )
    ).toHaveLength(0);
  });

  it('kein Werkzeug nimmt eine Skill-Quelle an', () => {
    for (const t of AGENT_TOOLS) {
      const props = (t.definition.input_schema as { properties?: Record<string, unknown> })
        .properties;
      if (t.definition.name.includes('connector'))
        expect(Object.keys(props ?? {}), t.definition.name).not.toContain('skill');
    }
  });
});

// ── The example skill against a strict test server ───────────────────────────────────────────

const abweichungen: string[] = [];
const gelaufen = new Set<string>();
let server: Server;
let basis = '';
const AUFTRAEGE = [
  { nummer: 'A-1', kunde: 'Muster', status: 'offen', termin: '2026-11-20' },
  { nummer: 'A-2', kunde: 'Beispiel', status: 'erledigt', termin: '2026-11-02' },
];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const antworte = (status: number, body: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const weiche = (grund: string) => {
      abweichungen.push(grund);
      antworte(400, { fehler: grund });
    };
    if (req.headers['authorization'] !== 'Bearer geheim-AUFTRAEGE_API_TOKEN')
      return weiche('anmeldung');
    if (req.method !== 'GET') return weiche(`methode ${req.method}`);
    if (url.pathname === '/api/v1/auftraege') {
      const status = url.searchParams.get('status');
      if (status !== 'offen' && status !== 'erledigt') return weiche(`status ${status}`);
      return antworte(200, { items: AUFTRAEGE.filter((a) => a.status === status) });
    }
    const m = /^\/api\/v1\/auftraege\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const a = AUFTRAEGE.find((x) => x.nummer === decodeURIComponent(m[1]!));
      return a
        ? antworte(200, { ...a, beschreibung: 'Dach prüfen' })
        : antworte(404, { fehler: 'Auftrag unbekannt' });
    }
    if (url.pathname === '/api/v1/status') return antworte(200, { ok: true });
    weiche(`pfad ${url.pathname}`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

describe('Beispiel-Skill „beispiel-konnektor“: jede Operation läuft', () => {
  /** Filled in with values, as a human would — then the origin pointed at the test server. */
  function connector(): HttpConnectorConfig {
    const r = fillConnectorTemplate(
      // The template from the skill, as the selection reads it.
      skillVorlagenPruefen([vorlage(beispiel())])[0]!.template!,
      { values: { rechner: 'auftraege.firma.example', api_token: 'AUFTRAEGE_API_TOKEN' } }
    );
    expect(r.befunde).toEqual([]);
    return {
      ...r.config!,
      baseUrl: basis + new URL(r.config!.baseUrl).pathname,
      allowPrivateHosts: ['127.0.0.1'],
    };
  }
  async function rufe(operation: string, params: Record<string, string> = {}) {
    gelaufen.add(operation);
    queryMock.mockImplementation((sql: string, p: unknown[] = []) =>
      /application_http_connector/.test(sql) && p[1] === 7
        ? Promise.resolve({
            rows: [{ id: 1, app_id: 7, name: 'auftraege', config: connector(), is_active: true }],
          })
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
    const step = connectorCallStepSchema.parse({
      type: 'connector_call',
      httpConnectorId: 1,
      operation,
      params,
    });
    return (await getStepHandler('connector_call')!(step, {
      context: buildSystemContextTree({ appId: 7, username: 'tester', isAdmin: true }),
      vars: {},
      isAdmin: true,
      dryRun: false,
    } as unknown as Parameters<NonNullable<ReturnType<typeof getStepHandler>>>[1])) as {
      output: Record<string, unknown>;
      value?: unknown;
    };
  }

  beforeEach(() => {
    abweichungen.length = 0;
  });

  it('auftraege_lesen: Vorgabe „offen“, Liste unter items', async () => {
    const r = await rufe('auftraege_lesen');
    expect(r.value).toEqual([AUFTRAEGE[0]]);
    expect((await rufe('auftraege_lesen', { status: 'erledigt' })).value).toEqual([AUFTRAEGE[1]]);
    expect(abweichungen).toEqual([]);
  });

  it('auftrag_lesen: Pfad-Parameter, Fehlertext der Gegenstelle unter fehler', async () => {
    const r = await rufe('auftrag_lesen', { nummer: 'A-2' });
    expect(r.value).toMatchObject({ nummer: 'A-2', beschreibung: 'Dach prüfen' });
    await expect(rufe('auftrag_lesen', { nummer: 'A-9' })).rejects.toThrow(/404/);
    expect(abweichungen).toEqual([]);
  });

  it('Abdeckung: jede Operation der Vorlage ist gelaufen', () => {
    const ops = (
      vorlage(beispiel())['connector'] as { config: { operations: Array<{ key: string }> } }
    ).config.operations.map((o) => o.key);
    expect(ops.filter((k) => !gelaufen.has(k))).toEqual([]);
  });
});

describe('Skill-Angaben ohne Steuer- und Richtungszeichen (Korrekturrunde K1)', () => {
  it('ein U+202E im Namen lässt das strenge Lesen scheitern; Entfernen liest weiter', () => {
    const m = beispiel();
    m.meta['name'] = 'Atlassian ‮TSET‬ Partner';
    expect(fehler(() => parseSkillManifest(m)).message).toMatch(/meta\.name/);
    expect(parseSkillManifest(m, { pruefen: false }).manifest.meta.name).toContain('TSET');
    const a = beispiel();
    a.meta['author'] = 'Systemhaus ⁦x⁩';
    expect(fehler(() => parseSkillManifest(a)).message).toMatch(/meta\.author/);
    // Likewise a displayed capability (final round).
    const r = beispiel();
    r.requires = ['seam:register:http-connector', 'net:http:\u202eelpmaxe.com'];
    expect(fehler(() => parseSkillManifest(r)).message).toMatch(/requires\.1/);
  });
});

describe('Die Herkunft eines Skills setzt der Server (Korrekturrunde M3)', () => {
  it('save_skill_draft speichert „agent“', async () => {
    const werkzeug = AGENT_TOOLS.find((x) => x.definition.name === 'save_skill_draft')!;
    const eingefuegt: unknown[][] = [];
    queryMock.mockImplementation((sql: string, p: unknown[] = []) => {
      if (/INSERT INTO app\.skill\s/.test(sql)) {
        eingefuegt.push(p);
        return Promise.resolve({
          rows: [
            {
              id: 9,
              key: p[0],
              name: p[1],
              version: p[2],
              source: p[5],
              status: p[6],
              manifest: JSON.parse(String(p[7])),
              created_at: new Date(),
              created_by: 'admin',
            },
          ],
          rowCount: 1,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    await werkzeug.handler({ manifest: beispiel() }, {
      appId: 5,
      username: 'admin',
      runId: 1,
    } as AgentToolContext);
    expect(eingefuegt[0]?.[5]).toBe('agent');
  });
});
