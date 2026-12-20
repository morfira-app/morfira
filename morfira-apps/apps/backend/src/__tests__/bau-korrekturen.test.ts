import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConfigSchemaField } from '@morfira/types';

/**
 * What `add_element`/`update_element` correct themselves on writing (ADR 0500, follow-up G1–G3).
 * The cases come from the measurements M2–M4 of 2026-11-21: S1 (`pageSize` without `pagination`, 6 of
 * 7 runs), O1 (`formatter.type: "date"`, 2 of 3) and M2c (`/m2-elektro/…` as tile target, 4×).
 */

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { formateRichtigstellen, sprungzieleRichtigstellen, voraussetzungenErgaenzen } =
  await import('../services/ai/bau-korrekturen.js');

const tool = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;
const ctx = { appId: 5, username: 'admin' };

/** The shipped schema (`pnpm db:schema-export`) — the pairs that G1 decides on. */
const EXPORT = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../db/schema-export/config-schema.json', import.meta.url)),
    'utf8'
  )
) as { fields: Array<{ scope: string; field_key: string; definition: Record<string, unknown> }> };
const schemaVon = (scope: string): ConfigSchemaField[] =>
  EXPORT.fields
    .filter((f) => f.scope === scope)
    .map((f, i) => ({ ...f, id: i, sort_order: i }) as unknown as ConfigSchemaField);

/**
 * A small-scale backend: types, page, the basis of the corrections (abbreviation + schema), the element
 * before the call (`update_element`). Everything else is a write access without an answer.
 */
function datenbank(opts: { appSlug?: string; vorher?: Record<string, unknown>; typ?: string }) {
  const typ = opts.typ ?? 'table';
  query.mockImplementation(async (sql: string) => {
    if (/FROM app\.config_schema WHERE scope LIKE/.test(sql)) return { rows: [{ typ }] };
    if (/AS app_slug/.test(sql)) {
      return {
        rows: [
          {
            app_slug: opts.appSlug ?? 'm2-elektro',
            schema: schemaVon(`element.${typ}`).map((f) => ({
              field_key: f.field_key,
              definition: f.definition,
            })),
          },
        ],
      };
    }
    if (/FROM app\.config_schema WHERE scope = \$1/.test(sql)) {
      return { rows: schemaVon(`element.${typ}`).map((f) => ({ field_key: f.field_key })) };
    }
    if (/SELECT config, data_source, ref_name, page_id, element_type/.test(sql)) {
      return {
        rows: [
          {
            config: opts.vorher ?? {},
            data_source: null,
            ref_name: 'liste',
            page_id: 7,
            element_type: typ,
          },
        ],
      };
    }
    if (/INSERT INTO\s+app\.application_page_element/.test(sql)) return { rows: [{ id: 51 }] };
    if (/FROM app\.application_page\b/.test(sql)) return { rows: [{ id: 7 }], rowCount: 1 };
    if (/count/i.test(sql)) return { rows: [{ n: '0' }] };
    return { rows: [], rowCount: 1 };
  });
}

/** The config that the tool wrote (INSERT or UPDATE). */
function geschrieben(): Record<string, unknown> {
  const call = query.mock.calls.find((c) =>
    /(INSERT INTO|UPDATE)\s+app\.application_page_element/.test(String(c[0]))
  )!;
  const params = call[1] as unknown[];
  return JSON.parse(
    String(/^UPDATE/.test(String(call[0]).trim()) ? params[0] : params[4])
  ) as Record<string, unknown>;
}

beforeEach(() => query.mockReset());

describe('G1 — eindeutige Voraussetzungen aus dem config_schema', () => {
  it('kennt im ausgelieferten Schema genau die Paare, die eindeutig sind', () => {
    // “Check whether there are more such pairs”: every `requires` relation of the export, and which of them
    // the tool spells out itself. If a pair is added, this test visibly decides along.
    const alle: string[] = [];
    const automatisch: string[] = [];
    for (const f of EXPORT.fields) {
      for (const ziel of (f.definition['requires'] as string[] | undefined) ?? []) {
        const paar = `${f.scope}:${f.field_key}→${ziel}`;
        alle.push(paar);
        const config = { [f.field_key.split('.')[0]!]: {} } as Record<string, unknown>;
        const mitWert = JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
        const teile = f.field_key.split('.');
        let o = mitWert;
        for (const t of teile.slice(0, -1)) o = (o[t] ??= {}) as Record<string, unknown>;
        o[teile.at(-1)!] = f.definition['type'] === 'boolean' ? true : 5;
        if (voraussetzungenErgaenzen(mitWert, schemaVon(f.scope)).adjusted.length > 0) {
          automatisch.push(paar);
        }
      }
    }
    expect(alle.sort()).toEqual([
      'element.table:options.pageSize→options.pagination',
      'element.table:options.pagerAlways→options.pagination',
      'element.table:options.pendingParamsMessage→options.pendingParams',
      'element.table:options.reorderableColumns→options.layoutPersist',
      'element.table:options.resizableColumns→options.layoutPersist',
    ]);
    // `pendingParams` is a list (no unambiguous answer), `layoutPersist` has the default off.
    expect(automatisch.sort()).toEqual([
      'element.table:options.pageSize→options.pagination',
      'element.table:options.pagerAlways→options.pagination',
    ]);
  });

  it('add_element: pageSize ohne pagination wird ergänzt und gemeldet (S1)', async () => {
    datenbank({});
    const out = JSON.parse(
      await tool('add_element').handler(
        {
          pageId: 7,
          elementType: 'table',
          config: { options: { pageSize: 10, emptyText: 'Keine Aufträge' } },
        },
        ctx
      )
    ) as { adjusted?: string[] };
    expect((geschrieben()['options'] as Record<string, unknown>)['pagination']).toBe(true);
    expect(out.adjusted).toEqual([expect.stringMatching(/^options\.pagination: true added/)]);
  });

  it('add_element: mit groupBy bleibt es, wie es kam (sonst entstünde ein Konflikt)', async () => {
    datenbank({});
    const out = JSON.parse(
      await tool('add_element').handler(
        {
          pageId: 7,
          elementType: 'table',
          config: { options: { pageSize: 10, groupBy: 'status' } },
        },
        ctx
      )
    ) as { adjusted?: string[] };
    expect(geschrieben()['options']).toEqual({ pageSize: 10, groupBy: 'status' });
    expect(out.adjusted).toBeUndefined();
  });

  it('update_element: nur wenn der Aufruf das Feld setzt — Altlasten bleiben stehen', async () => {
    datenbank({ vorher: { options: { pageSize: 10 } } });
    const unbeteiligt = JSON.parse(
      await tool('update_element').handler(
        { elementId: 9, config: { options: { emptyText: 'Leer' } } },
        ctx
      )
    ) as { adjusted?: string[] };
    expect(geschrieben()['options']).toEqual({ pageSize: 10, emptyText: 'Leer' });
    expect(unbeteiligt.adjusted).toBeUndefined();

    query.mockReset();
    datenbank({ vorher: {} });
    const beteiligt = JSON.parse(
      await tool('update_element').handler(
        { elementId: 9, config: { options: { pageSize: 25 } } },
        ctx
      )
    ) as { adjusted?: string[] };
    expect(geschrieben()['options']).toEqual({ pageSize: 25, pagination: true });
    expect(beteiligt.adjusted).toHaveLength(1);
  });
});

describe('G2 — formatter.type "date" heißt "datetime"', () => {
  it('stellt jede Fundstelle richtig und lässt die Parameter stehen', () => {
    const r = formateRichtigstellen({
      columns: [
        { field: 'titel' },
        { field: 'eingang_am', formatter: { type: 'date', params: { dateStyle: 'long' } } },
      ],
      metrics: [{ column: 'x', formatter: { type: 'date' } }],
      formatter: { type: 'money' },
    });
    expect(r.config).toEqual({
      columns: [
        { field: 'titel' },
        { field: 'eingang_am', formatter: { type: 'datetime', params: { dateStyle: 'long' } } },
      ],
      metrics: [{ column: 'x', formatter: { type: 'datetime' } }],
      formatter: { type: 'money' },
    });
    expect(r.adjusted).toEqual([
      expect.stringMatching(/^columns\[1\]\.formatter\.type "date" → "datetime"/),
      expect.stringMatching(/^metrics\[0\]\.formatter\.type "date" → "datetime"/),
    ]);
  });

  it('update_element (O1): speichert datetime, meldet es — und keine Warnung „Unknown config field“', async () => {
    datenbank({ vorher: { columns: [{ field: 'eingang_am' }] }, appSlug: 'pruefstand-o1' });
    const out = JSON.parse(
      await tool('update_element').handler(
        {
          elementId: 9,
          config: {
            columns: [{ field: 'eingang_am', title: 'Eingang am', formatter: { type: 'date' } }],
          },
        },
        ctx
      )
    ) as { adjusted?: string[]; warnings?: string[] };
    expect(geschrieben()['columns']).toEqual([
      { field: 'eingang_am', title: 'Eingang am', formatter: { type: 'datetime' } },
    ]);
    expect(out.adjusted).toEqual([expect.stringContaining('"date" → "datetime"')]);
    expect(out.warnings).toBeUndefined();
  });
});

describe('G3 — Sprungziele mit dem eigenen Kürzel', () => {
  it('schreibt nur Werte um, die mit dem eigenen Kürzel beginnen', () => {
    const r = sprungzieleRichtigstellen(
      {
        url: '/m2-elektro/auftraege?status=offen',
        nur: '/m2-elektro',
        fremd: '/laden/kasse',
        laenger: '/m2-elektro-alt/x',
        markdown: 'Siehe [Aufträge](/m2-elektro/auftraege)',
        schon: '/${app.APP_SLUG}/kunden',
        rowActions: [{ type: 'navigate', url: '/m2-elektro/kunden#reiter=offen' }],
      },
      'm2-elektro'
    );
    expect(r.config).toEqual({
      url: '/${app.APP_SLUG}/auftraege?status=offen',
      nur: '/${app.APP_SLUG}',
      fremd: '/laden/kasse',
      laenger: '/m2-elektro-alt/x',
      markdown: 'Siehe [Aufträge](/m2-elektro/auftraege)',
      schon: '/${app.APP_SLUG}/kunden',
      rowActions: [{ type: 'navigate', url: '/${app.APP_SLUG}/kunden#reiter=offen' }],
    });
    expect(r.adjusted).toHaveLength(1);
    expect(r.adjusted[0]).toMatch(/^3 link target\(s\)/);
  });

  it('update_element (M2c): Kachel-Ziel /m2-elektro/auftraege wird /${app.APP_SLUG}/auftraege', async () => {
    datenbank({ typ: 'kpi', vorher: { label: 'Heute' } });
    const out = JSON.parse(
      await tool('update_element').handler(
        {
          elementId: 26624,
          config: { url: '/m2-elektro/auftraege', subtitle: 'Aufträge mit Termin heute' },
        },
        ctx
      )
    ) as { adjusted?: string[] };
    expect(geschrieben()).toEqual({
      label: 'Heute',
      url: '/${app.APP_SLUG}/auftraege',
      subtitle: 'Aufträge mit Termin heute',
    });
    expect(out.adjusted).toEqual([expect.stringContaining('"/m2-elektro/auftraege"')]);
  });

  it('add_element: Seitenkopf-Aktion mit eigenem Kürzel', async () => {
    datenbank({ typ: 'page-header' });
    await tool('add_element').handler(
      {
        pageId: 7,
        elementType: 'page-header',
        config: { title: 'Aufträge', actions: [{ label: 'Neu', url: '/m2-elektro/neu' }] },
      },
      ctx
    );
    expect(geschrieben()['actions']).toEqual([{ label: 'Neu', url: '/${app.APP_SLUG}/neu' }]);
  });

  it('ohne lesbare Grundlage wird gespeichert, was kam — eine Korrektur kippt nie das Speichern', async () => {
    datenbank({ typ: 'kpi' });
    const vorher = query.getMockImplementation()!;
    query.mockImplementation(async (sql: string, p?: unknown[]) => {
      if (/AS app_slug/.test(sql)) throw new Error('db weg');
      return vorher(sql, p);
    });
    await tool('add_element').handler(
      { pageId: 7, elementType: 'kpi', config: { url: '/m2-elektro/x' } },
      ctx
    );
    expect(geschrieben()).toEqual({ url: '/m2-elektro/x' });
  });
});
