import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * A bundle does not carry a human's confirmation with it (ADR 0444, second round N1):
 * `readConfirmed` never travels — neither in the export to the outside nor through an import —, a
 * connector with operations or default headers arrives inactive, and the preview names every
 * operation, the headers and the data sources that send via POST. A source pointing at a now
 * unconfirmed POST does not make the import fail; it sends nothing until a human confirms here
 * (finding in the panel).
 */

const clientQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  ddlPool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  grantOwnerRole: vi.fn(),
}));

const { importApp, buendelFuerAussen, ohneLeseBestaetigung } =
  await import('../services/app-transfer.js');
const { buildImportPreview, planImportDeactivations } =
  await import('../services/import-vertrauen.js');

const SUCHE = {
  key: 'suche',
  label: 'Suche',
  effect: 'read',
  method: 'POST',
  path: '/suche',
  readConfirmed: true,
  params: [],
};
const LISTE = {
  key: 'liste',
  label: 'Liste',
  effect: 'read',
  method: 'GET',
  path: '/l',
  params: [],
};

const buendel = (config: Record<string, unknown>) =>
  ({
    morfiraExport: 1,
    application: { slug: 'fremd', name: 'Fremd' },
    httpConnectors: [{ name: 'dienst', config: { baseUrl: 'https://x.example.org', ...config } }],
    pages: [
      {
        slug: 'start',
        meta: { title: 'Start' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'treffer',
            config: {},
            data_source: { type: 'api', _httpConnectorName: 'dienst', operation: 'suche' },
          },
          {
            element_type: 'table',
            ref_name: 'frei',
            config: {},
            data_source: {
              type: 'api',
              _httpConnectorName: 'dienst',
              endpoint: '/x',
              method: 'POST',
            },
          },
        ],
      },
    ],
  }) as unknown as AppBundle;

let angelegterConnector: { config: Record<string, unknown>; aktiv: unknown } | null = null;
beforeEach(() => {
  angelegterConnector = null;
  const angelegt: Array<Record<string, unknown>> = [];
  clientQuery.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
    const s = String(sql);
    if (s.includes('INSERT INTO app.application_http_connector')) {
      angelegterConnector = { config: JSON.parse(String(values[2])), aktiv: values[4] };
      return { rows: [{ id: 21 }], rowCount: 1 };
    }
    if (s.includes('INSERT INTO app.application_page_element')) {
      angelegt.push({
        id: 600 + angelegt.length,
        element_type: values[2],
        ref_name: values[3],
        config: JSON.parse(String(values[4])),
        data_source: values[5] ? JSON.parse(String(values[5])) : null,
        seite: 'start',
      });
      return { rows: [{ id: 600 }], rowCount: 1 };
    }
    if (/FROM app\.application_page_element e\s+LEFT JOIN app\.application_page p/.test(s))
      return { rows: angelegt, rowCount: angelegt.length };
    if (/FROM app\.application_http_connector WHERE id = ANY/.test(s))
      return {
        rows: [
          {
            id: 21,
            app_id: 7,
            name: 'dienst',
            config: angelegterConnector?.config,
            is_active: angelegterConnector?.aktiv,
          },
        ],
        rowCount: 1,
      };
    if (s.includes('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }], rowCount: 1 };
    if (s.includes('INSERT INTO') && s.includes('RETURNING id'))
      return { rows: [{ id: 7 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});

describe('`readConfirmed` reist nie', () => {
  it('der Import streicht sie — und scheitert nicht an der Quelle auf das nun unbestätigte POST', async () => {
    const r = await importApp(buendel({ operations: [SUCHE, LISTE] }), { username: 'admin' });
    const ops = angelegterConnector!.config['operations'] as Array<Record<string, unknown>>;
    expect(ops.find((o) => o['key'] === 'suche')).not.toHaveProperty('readConfirmed');
    // Inactive with the new reason — switching it on shows the follow-up question with everything.
    expect(angelegterConnector!.aktiv).toBe(false);
    expect(r.deactivated).toEqual([
      { kind: 'http_connector', name: 'dienst', reasons: ['operations'] },
    ]);
  });

  it('der Export nach außen streicht sie; ein eigener Stand (exportApp für Versionen) behält sie', () => {
    const b = buendel({ operations: [SUCHE] });
    const aussen = buendelFuerAussen(b);
    const op = (x: AppBundle) =>
      ((x.httpConnectors?.[0]?.config as { operations: Array<Record<string, unknown>> })
        .operations[0] ?? {}) as Record<string, unknown>;
    expect(op(aussen)).not.toHaveProperty('readConfirmed');
    expect(op(b)['readConfirmed']).toBe(true);
    expect(ohneLeseBestaetigung({ baseUrl: 'x' })).toEqual({ baseUrl: 'x' });
  });
});

describe('Importierter Connector mit Operationen oder Kopfzeilen kommt inaktiv an', () => {
  it('Operationen oder Standard-Kopfzeilen ⇒ `operations`; ohne beides bleibt er, wie er war', () => {
    const plan = (config: Record<string, unknown>) =>
      planImportDeactivations(buendel(config), 'file', new Set());
    expect(plan({ operations: [LISTE] })[0]?.reasons).toEqual(['operations']);
    expect(plan({ defaultHeaders: { Accept: 'a' } })[0]?.reasons).toEqual(['operations']);
    expect(plan({})).toEqual([]);
    // Factory source exempt as before.
    expect(planImportDeactivations(buendel({ operations: [LISTE] }), 'factory', new Set())).toEqual(
      []
    );
  });
});

describe('Die Vorschau nennt, was ein Connector tut', () => {
  it('jede Operation (ohne Bestätigung), die Kopfzeilen mit Wert und die POST-Quellen', () => {
    const v = buildImportPreview(
      buendel({ operations: [SUCHE, LISTE], defaultHeaders: { 'X-A': '1' } }),
      'file',
      new Set()
    );
    const c = v.connectors.find((x) => x.name === 'dienst')!;
    expect(c.operations?.map((o) => o['key'])).toEqual(['suche', 'liste']);
    expect(c.operations?.[0]).not.toHaveProperty('readConfirmed');
    expect(c.defaultHeaders).toEqual({ 'X-A': '1' });
    expect(v.postSources).toEqual([
      { ort: 'start', name: 'treffer', connector: 'dienst', operation: 'suche' },
      { ort: 'start', name: 'frei', connector: 'dienst' },
    ]);
  });
});

describe('Abruf-Empfehlung aus einem fremden Bündel heißt „laut Datei“ (ADR 0449, Rest K5)', () => {
  const MIT_EMPFEHLUNG = {
    ...LISTE,
    pollHint: { kind: 'seen_ids', idField: 'id' },
  };
  const lautDatei = (ops: Array<Record<string, unknown>> | undefined) =>
    ops?.find((o) => o['key'] === 'liste')?.['pollHintLautDatei'];

  it('der Import aus einer Datei markiert sie, ein Werks-Bündel nicht', async () => {
    await importApp(buendel({ operations: [MIT_EMPFEHLUNG, SUCHE] }), { username: 'admin' });
    expect(
      lautDatei(angelegterConnector!.config['operations'] as Array<Record<string, unknown>>)
    ).toBe(true);
    await importApp(buendel({ operations: [MIT_EMPFEHLUNG, SUCHE] }), {
      username: 'admin',
      origin: 'factory',
    });
    expect(
      lautDatei(angelegterConnector!.config['operations'] as Array<Record<string, unknown>>)
    ).toBeUndefined();
  });

  it('schon die Vorschau des Imports sagt es — eine Operation ohne Empfehlung bleibt, wie sie ist', () => {
    const v = buildImportPreview(
      buendel({ operations: [MIT_EMPFEHLUNG, SUCHE] }),
      'file',
      new Set()
    );
    const ops = v.connectors.find((x) => x.name === 'dienst')!.operations;
    expect(lautDatei(ops)).toBe(true);
    expect(ops?.find((o) => o['key'] === 'suche')).not.toHaveProperty('pollHintLautDatei');
    const werk = buildImportPreview(
      buendel({ operations: [MIT_EMPFEHLUNG] }),
      'factory',
      new Set()
    );
    expect(lautDatei(werk.connectors.find((x) => x.name === 'dienst')!.operations)).toBeUndefined();
  });
});
