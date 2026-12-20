import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * A bundle names the schema of its source app in its queries (demo finding EL10).
 *
 * The demo apps queried `arch.projekte`. Imported under a different abbreviation (`Kürzel`), the
 * new app got a new schema, but the SQL still pointed at the old one — under the new app's role
 * (ADR 0216) that gave `permission denied for schema arch`, on every SQL page. Found only when the
 * templates from the demo apps were opened in the browser (ADR 0401). Now the export names its
 * schema, and the import renames it like renaming an app (ADR 0269): replace, then prove.
 */

const clientQuery = vi.fn();
const poolQuery = vi.fn();
const ddlQuery = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  ddlPool: {
    query: ddlQuery,
    connect: vi.fn(async () => ({ query: ddlQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

vi.mock('../middleware/rbac.js', () => ({ grantOwnerRole: vi.fn() }));

const { importApp } = await import('../services/app-transfer.js');
const { renameSchemaInBundle } = await import('../services/records/collection-rename.js');

const ABFRAGE =
  'SELECT p.projekt_nr, k.name FROM arch.projekte p LEFT JOIN arch.kontakte k ON k.record_key = p.bauherr';

function bundle(extra: Partial<AppBundle['application']> = {}): AppBundle {
  return {
    morfiraExport: 1,
    application: { slug: 'arch', name: 'Architekturbüro', ...extra },
    recordSchemas: [
      { collection: 'projekte', fields: [{ name: 'projekt_nr', type: 'text' }] },
      { collection: 'kontakte', fields: [{ name: 'name', type: 'text' }] },
    ],
    savedQueries: [{ name: 'offene', sql: 'SELECT * FROM arch.projekte' }],
    pages: [
      {
        slug: 'start',
        sortOrder: 0,
        meta: { title: 'Start' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'liste',
            config: {},
            data_source: { type: 'sql', query: ABFRAGE },
            sort_order: 0,
          },
          {
            element_type: 'table',
            ref_name: 'eigene',
            config: {},
            data_source: { type: 'sql', query: 'SELECT * FROM projekte' },
            sort_order: 1,
          },
        ],
      },
    ],
  } as AppBundle;
}

/** What goes into the database as the data source when the elements are created. */
function gespeicherteQuellen(): string[] {
  return clientQuery.mock.calls
    .filter((c) => String(c[0]).includes('INSERT INTO app.application_page_element'))
    .flatMap((c) => (c[1] as unknown[]).filter((p): p is string => typeof p === 'string'))
    .filter((p) => p.includes('"type":"sql"'));
}

/** The schema the import gives the new app (4th parameter of the app INSERT). */
function neuesSchema(): string {
  const c = clientQuery.mock.calls.find((x) =>
    String(x[0]).includes('INSERT INTO app.application (')
  );
  return String((c?.[1] as unknown[])[3]);
}

beforeEach(() => {
  clientQuery.mockReset().mockImplementation(async (sql: string) => {
    if (String(sql).includes('INSERT INTO app.application (')) return { rows: [{ id: 42 }] };
    if (String(sql).includes('INSERT INTO app.application_page (')) return { rows: [{ id: 7 }] };
    if (String(sql).includes('INSERT INTO app.application_page_element'))
      return { rows: [{ id: 100 + clientQuery.mock.calls.length }] };
    return { rows: [], rowCount: 0 };
  });
  poolQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  // After creating, the DDL service asks for the app's schema (ADR 0210).
  ddlQuery
    .mockReset()
    .mockImplementation(async (sql: string) =>
      String(sql).includes('SELECT db_schema FROM app.application')
        ? { rows: [{ db_schema: neuesSchema() }] }
        : { rows: [], rowCount: 0 }
    );
});

describe('Import unter anderem Kürzel (EL10)', () => {
  it('benennt das Schema der Quell-App in den Abfragen um, unqualifiziertes SQL bleibt', async () => {
    const r = await importApp(bundle({ dbSchema: 'arch' }), {
      username: 'admin',
      slug: 'architekturbuero',
    });
    const neu = neuesSchema();
    expect(neu).not.toBe('arch');
    const quellen = gespeicherteQuellen().join('\n');
    expect(quellen).toContain(`FROM ${neu}.projekte p LEFT JOIN ${neu}.kontakte k`);
    expect(quellen).not.toMatch(/\barch\./);
    expect(quellen).toContain('SELECT * FROM projekte');
    expect(r.schemaRewrite).toMatchObject({ from: 'arch', to: neu, blocked: [] });
    expect(r.schemaRewrite!.rewritten).toBeGreaterThanOrEqual(2);
  });

  it('nimmt bei einem älteren Bündel ohne dbSchema das Schema seines Kürzels', async () => {
    await importApp(bundle(), { username: 'admin', slug: 'architekturbuero' });
    expect(gespeicherteQuellen().join('\n')).not.toMatch(/\barch\./);
  });

  it('ändert nichts, wenn das Schema gleich bleibt', async () => {
    const r = await importApp(bundle({ dbSchema: 'arch' }), { username: 'admin' });
    expect(neuesSchema()).toBe('arch');
    expect(gespeicherteQuellen().join('\n')).toContain('FROM arch.projekte');
    expect(r.schemaRewrite).toBeUndefined();
  });
});

describe('renameSchemaInBundle', () => {
  it('schreibt auch gespeicherte Abfragen um', () => {
    const { bundle: out } = renameSchemaInBundle(bundle(), { from: 'arch', to: 'buero' });
    expect(out.savedQueries?.[0]?.sql).toBe('SELECT * FROM buero.projekte');
  });

  it('lässt einen Alias, der wie das Schema heißt, als Alias stehen', () => {
    const b = bundle();
    b.pages[0]!.elements![0]!.data_source = {
      type: 'sql',
      query: 'SELECT arch.name FROM arch.kontakte arch',
    };
    const { bundle: out } = renameSchemaInBundle(b, { from: 'arch', to: 'buero' });
    expect(out.pages[0]!.elements![0]!.data_source).toEqual({
      type: 'sql',
      query: 'SELECT arch.name FROM buero.kontakte arch',
    });
  });

  it('meldet SQL, das sich nicht beweisen lässt, und lässt es stehen', () => {
    // Not parsable and `arch` also appears as an alias — neither syntax tree nor text proves it
    // (ADR 0497).
    const kaputt = 'SELEKT arch.titel VON arch.projekte arch';
    const b = bundle();
    b.pages[0]!.elements![0]!.data_source = { type: 'sql', query: kaputt };
    const { bundle: out, findings } = renameSchemaInBundle(b, { from: 'arch', to: 'buero' });
    expect(out.pages[0]!.elements![0]!.data_source).toEqual({ type: 'sql', query: kaputt });
    expect(findings.filter((f) => f.kind === 'blocked').map((f) => f.path)).toEqual([
      'pages[0].elements[0].data_source.query',
    ]);
  });
});

/**
 * ADR 0497 (follow-up D1b): fixed jump targets (`/laden/kuehlprotokoll`) pointed into the source
 * app after an import under a different abbreviation (`Kürzel`) — tiles, header and row buttons of
 * the new app led there or into nothing. The import rewrites them to the new abbreviation, like
 * renaming an app (ADR 0269).
 */
describe('Feste Sprungziele beim Import unter anderem Kürzel (ADR 0497)', () => {
  function mitSprungzielen(): AppBundle {
    const b = bundle({ dbSchema: 'arch' });
    b.pages[0]!.elements!.push(
      {
        element_type: 'kpi',
        ref_name: 'kachel',
        config: { url: '/arch/projekte#liste=offen' },
        sort_order: 2,
      },
      {
        element_type: 'table',
        ref_name: 'zeilen',
        config: {
          options: {
            rowActions: [{ type: 'navigate', url: '/arch/zeit?projekt=${row.record_key}' }],
            headerActions: [{ type: 'navigate', url: '/${app.APP_SLUG}/projekte' }],
          },
        },
        sort_order: 3,
      },
      {
        element_type: 'text',
        ref_name: 'hinweis',
        config: {
          content: 'Siehe [Projekte](/arch/projekte) und [Kunden](/kunden/liste), nicht /archiv/x',
        },
        sort_order: 4,
      }
    );
    return b;
  }

  /** All stored element configurations as text. */
  function gespeicherteKonfigurationen(): string {
    return clientQuery.mock.calls
      .filter((c) => String(c[0]).includes('INSERT INTO app.application_page_element'))
      .flatMap((c) => (c[1] as unknown[]).filter((p): p is string => typeof p === 'string'))
      .join('\n');
  }

  it('schreibt eigene Pfade auf das neue Kürzel um, fremde und Platzhalter bleiben', async () => {
    const r = await importApp(mitSprungzielen(), { username: 'admin', slug: 'buero' });
    const text = gespeicherteKonfigurationen();
    expect(text).toContain('"/buero/projekte#liste=offen"');
    expect(text).toContain('"/buero/zeit?projekt=${row.record_key}"');
    expect(text).toContain('[Projekte](/buero/projekte)');
    expect(text).toContain('/${app.APP_SLUG}/projekte');
    expect(text).toContain('[Kunden](/kunden/liste)');
    expect(text).toContain('nicht /archiv/x');
    expect(text).not.toMatch(/\/arch\//);
    expect(r.pathRewrite).toEqual({ from: 'arch', to: 'buero', rewritten: 3 });
  });

  it('ändert nichts, wenn das Kürzel gleich bleibt', async () => {
    const r = await importApp(mitSprungzielen(), { username: 'admin' });
    expect(gespeicherteKonfigurationen()).toContain('"/arch/projekte#liste=offen"');
    expect(r.pathRewrite).toBeUndefined();
  });
});
