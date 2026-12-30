import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0174 (finding 2): **import = inactive** for everything that touches trust.
 *
 * An uploaded bundle brought along JS functions, HTTP connectors with a grant into the internal
 * network (`allowPrivateHosts`) and connectors with references to secrets of the instance — and
 * the import armed everything immediately. Only stylesheets arrived deactivated. What is checked
 * here:
 *
 * 1. the rule itself (which object is switched off and why),
 * 2. that the **import** applies it (the INSERT parameters, not just a return value),
 * 3. that route and preview say the same thing and the preview creates nothing,
 * 4. that the factory bundles are **not** deactivated — the reconciliation of the built-in parts
 *    creates them with `origin: 'factory'` (ADR 0451) and marks them with the origin “werk”.
 */

const clientQuery = vi.fn();
const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  // The import creates the structure as owner (ADR 0210/0212): the app's schema, collection tables.
  ddlPool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  grantOwnerRole: vi.fn(),
}));

const { importApp, replaceAppFromBundle } = await import('../services/app-transfer.js');
const { planImportDeactivations, buildImportPreview } =
  await import('../services/import-vertrauen.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
} as never);

/** A global secret of this name exists on the target instance. */
const GLOBAL_KEY = 'ZENTRALER_ZUGANG';

const BUENDEL: AppBundle = {
  morfiraExport: 1,
  application: { slug: 'fremd', name: 'Fremde App' },
  connectors: [
    {
      name: 'sql-global',
      type: 'postgres',
      config: { host: 'db.example', database: 'x' },
      secret_ref: `db:${GLOBAL_KEY}`,
    },
    {
      name: 'sql-eigen',
      type: 'postgres',
      config: { host: 'db.example', database: 'x' },
      secret_ref: 'db:NUR_IN_DER_APP',
    },
  ],
  httpConnectors: [
    {
      name: 'intranet',
      config: { baseUrl: 'http://10.0.0.5', allowPrivateHosts: ['10.0.0.5'] },
      is_active: true,
    },
    {
      name: 'env-schluessel',
      config: { baseUrl: 'https://api.example' },
      secret_ref: 'env:APP_SECRET_X',
    },
    {
      name: 'kopfzeile-global',
      config: {
        baseUrl: 'https://api.example',
        defaultHeaders: { 'X-Key': `\${secret:db:${GLOBAL_KEY}}` },
      },
    },
    { name: 'harmlos', config: { baseUrl: 'https://api.example' } },
    {
      name: 'schon-aus',
      config: { baseUrl: 'http://10.0.0.6', allowPrivateHosts: ['10.0.0.6'] },
      is_active: false,
    },
  ],
  jsFunctions: [{ name: 'rechne', code: 'function transform(i){return i}', isActive: true }],
  actions: [
    {
      name: 'melden',
      config: {
        nodes: [
          { id: 'a', type: 'http_request', method: 'POST', url: 'https://hook.example/x' },
          { id: 'b', type: 'set_variable' },
        ],
      },
    },
  ],
  pages: [{ slug: 'start', meta: { title: 'Start' }, elements: [] }],
} as AppBundle;

interface Aufruf {
  sql: string;
  values: unknown[];
}
let protokoll: Aufruf[] = [];

beforeEach(() => {
  protokoll = [];
  clientQuery.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
    protokoll.push({ sql: String(sql), values });
    const s = String(sql);
    if (s.includes('FROM app.application_secret WHERE app_id IS NULL')) {
      return { rows: [{ key: GLOBAL_KEY }], rowCount: 1 };
    }
    if (s.includes('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }], rowCount: 1 };
    if (s.includes('INSERT INTO') && s.includes('RETURNING id'))
      return { rows: [{ id: 7 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  poolQuery.mockReset().mockImplementation(async (sql: string) => {
    if (String(sql).includes('FROM app.application_secret WHERE app_id IS NULL')) {
      return { rows: [{ key: GLOBAL_KEY }], rowCount: 1 };
    }
    // The restore first checks whether the app exists (otherwise 404 instead of half a structure).
    if (String(sql).includes('SELECT 1 FROM app.application WHERE id')) {
      return { rows: [{ x: 1 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
});

/** The `is_active` parameter with which an object was created. */
function aktivBeimAnlegen(tabelle: string, name: string): unknown {
  const insert = protokoll.find(
    (a) => a.sql.includes(`INSERT INTO app.${tabelle}`) && a.values.includes(name)
  );
  expect(insert, `${tabelle} ${name} nicht angelegt`).toBeDefined();
  const spalten = insert!.sql.slice(insert!.sql.indexOf('(') + 1, insert!.sql.indexOf(')'));
  const idx = spalten
    .split(',')
    .map((c) => c.trim())
    .indexOf('is_active');
  expect(idx, `${tabelle}: is_active wird nicht gesetzt`).toBeGreaterThanOrEqual(0);
  return insert!.values[idx];
}

describe('Regel: was ein Datei-Import abschaltet', () => {
  const plan = planImportDeactivations(BUENDEL, 'file', new Set([GLOBAL_KEY]));
  const namen = plan.map((d) => `${d.kind}:${d.name}:${d.reasons.join('+')}`).sort();

  it('JS-Funktionen, Hausnetz-Freigaben, Geheimnisse der Instanz und Kopfzeilen/Operationen — sonst nichts', () => {
    expect(namen).toEqual([
      'http_connector:env-schluessel:instance_secret',
      'http_connector:intranet:private_hosts',
      // Default headers go out with every call (ADR 0444, second round N1).
      'http_connector:kopfzeile-global:instance_secret+operations',
      'js_function:rechne:js_code',
      'sql_connector:sql-global:instance_secret',
    ]);
  });

  it('die Werksquelle schaltet nichts ab', () => {
    expect(planImportDeactivations(BUENDEL, 'factory', new Set([GLOBAL_KEY]))).toEqual([]);
  });
});

describe('importApp wendet die Regel beim Anlegen an', () => {
  it('Datei (Voreinstellung): die betroffenen Objekte entstehen mit is_active = false', async () => {
    const res = await importApp(BUENDEL, { username: 'admin' });
    expect(aktivBeimAnlegen('application_js_function', 'rechne')).toBe(false);
    expect(aktivBeimAnlegen('application_http_connector', 'intranet')).toBe(false);
    expect(aktivBeimAnlegen('application_http_connector', 'env-schluessel')).toBe(false);
    expect(aktivBeimAnlegen('application_http_connector', 'kopfzeile-global')).toBe(false);
    expect(aktivBeimAnlegen('application_connector', 'sql-global')).toBe(false);
    // Unsuspicious things stay as they were.
    expect(aktivBeimAnlegen('application_http_connector', 'harmlos')).toBe(true);
    expect(aktivBeimAnlegen('application_connector', 'sql-eigen')).toBe(true);
    expect(res.deactivated).toHaveLength(5);
  });

  it('unbekanntes Menü-Icon: gemeldet (page_icon) und die Seite ohne Icon angelegt (ADR 0496)', async () => {
    const mitIcon: AppBundle = {
      ...BUENDEL,
      pages: [
        { slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-gibtsnicht' }, elements: [] },
      ],
    };
    const res = await importApp(mitIcon, { username: 'admin' });
    expect(res.deactivated).toContainEqual({
      kind: 'page_icon',
      name: 'start',
      reasons: ['unknown_icon'],
      icon: 'boxicons:bx-gibtsnicht',
    });
    const seite = protokoll.find((a) => a.sql.includes('INSERT INTO app.application_page '));
    expect(seite, 'Seite nicht angelegt').toBeDefined();
    const meta = seite!.values.find((v) => typeof v === 'string' && v.includes('"title"'));
    expect(JSON.parse(String(meta))).toEqual({ title: 'Start' });
  });

  // ADR 0635: the agent opt-in over MCP is the operator's decision on this instance — a file that
  // carries it switched on would open the new app to every agent with access.
  it('Agenten-Freigabe (AGENT_TOOLS_ENABLED=true): gemeldet und ausgeschaltet angelegt', async () => {
    const mitFreigabe: AppBundle = {
      ...BUENDEL,
      variables: [
        {
          key: 'AGENT_TOOLS_ENABLED',
          value: 'true',
          description: 'Werkzeuge der App für Agenten (MCP)',
        },
        { key: 'MWST_SATZ', value: '19' },
      ],
    } as AppBundle;
    const res = await importApp(mitFreigabe, { username: 'admin' });
    expect(res.deactivated).toContainEqual({
      kind: 'agent_tools',
      name: 'AGENT_TOOLS_ENABLED',
      reasons: ['agent_opt_in'],
    });
    const werte = protokoll
      .filter((a) => a.sql.includes('INSERT INTO app.application_variable'))
      .map((a) => [a.values[1], a.values[2]]);
    expect(werte).toEqual([
      ['AGENT_TOOLS_ENABLED', 'false'],
      ['MWST_SATZ', '19'],
    ]);
  });

  it('eine ausgeschaltete Freigabe ist nichts zu melden', () => {
    const aus = { ...BUENDEL, variables: [{ key: 'AGENT_TOOLS_ENABLED', value: 'false' }] };
    expect(
      planImportDeactivations(aus as AppBundle, 'file', new Set()).filter(
        (d) => d.kind === 'agent_tools'
      )
    ).toEqual([]);
  });

  it('Werksquelle: alles so aktiv, wie das Bündel es mitbringt', async () => {
    const res = await importApp(BUENDEL, { username: 'admin', origin: 'factory' });
    expect(aktivBeimAnlegen('application_js_function', 'rechne')).toBe(true);
    expect(aktivBeimAnlegen('application_http_connector', 'intranet')).toBe(true);
    expect(aktivBeimAnlegen('application_connector', 'sql-global')).toBe(true);
    expect(res.deactivated).toEqual([]);
  });

  it('der Versions-Restore (Weg von --update) behält den gesicherten Stand', async () => {
    await replaceAppFromBundle(3, BUENDEL, 'admin');
    expect(aktivBeimAnlegen('application_js_function', 'rechne')).toBe(true);
    expect(aktivBeimAnlegen('application_http_connector', 'intranet')).toBe(true);
  });
});

describe('Route und Vorschau', () => {
  it('POST /apps/import meldet, was deaktiviert wurde, und protokolliert es', async () => {
    const res = await request(app)
      .post('/api/admin/apps/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(BUENDEL);
    expect(res.status).toBe(201);
    expect(res.body.data.deactivated.map((d: { name: string }) => d.name).sort()).toEqual([
      'env-schluessel',
      'intranet',
      'kopfzeile-global',
      'rechne',
      'sql-global',
    ]);
    const auditEintrag = poolQuery.mock.calls.find(
      ([sql, params]) =>
        String(sql).includes('INSERT INTO app.audit_log') && (params as unknown[])[2] === 'import'
    );
    const nachher = JSON.parse(String((auditEintrag?.[1] as unknown[])[6])) as Record<
      string,
      unknown
    >;
    expect(nachher['origin']).toBe('file');
    expect(nachher['deactivated']).toHaveLength(5);
  });

  it('nur ein ausdrückliches origin=factory schaltet den Riegel ab — ein Tippfehler nicht', async () => {
    const werk = await request(app)
      .post('/api/admin/apps/import?origin=factory')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(BUENDEL);
    expect(werk.body.data.deactivated).toEqual([]);
    const tippfehler = await request(app)
      .post('/api/admin/apps/import?origin=Factory')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(BUENDEL);
    expect(tippfehler.body.data.deactivated).toHaveLength(5);
  });

  it('die Vorschau sagt dasselbe wie der Import und legt nichts an', async () => {
    const res = await request(app)
      .post('/api/admin/apps/import/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(BUENDEL);
    expect(res.status).toBe(200);
    const vorschau = res.body.data;
    expect(vorschau.deactivations).toEqual(
      planImportDeactivations(BUENDEL, 'file', new Set([GLOBAL_KEY]))
    );
    expect(vorschau.pages).toEqual([{ slug: 'start', title: 'Start' }]);
    expect(vorschau.jsFunctions).toEqual(['rechne']);
    expect(vorschau.externalSteps).toEqual([
      {
        action: 'melden',
        type: 'http_request',
        target: 'https://hook.example/x',
        usesInstanceSecret: false,
      },
    ]);
    const schreibend = poolQuery.mock.calls.filter(([sql]) =>
      /INSERT INTO app\.(application|application_)/.test(String(sql))
    );
    expect(schreibend).toEqual([]);
    expect(clientQuery).not.toHaveBeenCalled();
  });
});

describe('Werks-Bündel bleiben scharf', () => {
  const suiteRoot = fileURLToPath(new URL('../../../../../', import.meta.url));
  const bundlesDir = `${suiteRoot}morfira-apps/bundles/`;
  const werk = readdirSync(bundlesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
    .map((d) => `${bundlesDir}${d.name}/${d.name}.json`)
    .filter((f) => existsSync(f));

  it('der Abgleich der Bestandteile legt als Werk an (ADR 0451 — vorher sagten es die Seeds)', () => {
    const abgleich = readFileSync(
      `${suiteRoot}morfira-apps/apps/backend/src/services/werk-abgleich.ts`,
      'utf8'
    );
    const aufruf = abgleich.slice(abgleich.indexOf('await importApp('));
    expect(aufruf.slice(0, aufruf.indexOf('});'))).toContain("origin: 'factory'");
  });

  it.each(werk.map((f) => [f.slice(bundlesDir.length), f]))(
    '%s: als Werk nichts abgeschaltet (als Datei wäre es etwas — die Unterscheidung trägt)',
    (_name, file) => {
      const bundle = JSON.parse(readFileSync(file, 'utf8')) as AppBundle;
      expect(planImportDeactivations(bundle, 'factory', new Set())).toEqual([]);
      const alsDatei = buildImportPreview(bundle, 'file', new Set()).deactivations;
      // Both factory bundles talk to the internal network (Core) via connectors — as a file that
      // would arrive deactivated. That is exactly why the reconciliation creates them as factory
      // (“Werk”).
      expect(alsDatei.length).toBeGreaterThan(0);
    }
  );
});
