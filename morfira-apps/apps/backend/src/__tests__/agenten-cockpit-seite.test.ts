import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  collectConfigFieldIssues,
  collectDesignProblems,
  collectOberflaechenHinweise,
  isKnownIcon,
} from '@morfira/builder-shared';
import type { ConfigSchemaField } from '@morfira/types';
import { dataSourceSchema } from '@morfira/zod-schemas';

/**
 * The agent cockpit as a page (Apps ADR 0594).
 *
 * The promises:
 * - The page is built from ordinary elements over the agent data sources — nothing in it is
 *   special, so the builder changes it like any page.
 * - What the generator builds, the linters do not report (as for the CRUD pages, ADR 0496).
 * - It is written in the builder's language.
 * - Creating takes a free address, never overwrites, and is in the audit log.
 */

const calls: Array<{ sql: string; params: unknown[] | undefined }> = [];
const queryMock = vi.fn();
const connectMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const auditMock = vi.fn();
vi.mock('../services/audit-service.js', () => ({ audit: auditMock, logAudit: vi.fn() }));
vi.mock('../services/texte/index.js', async (orig) => ({
  ...(await orig<typeof import('../services/texte/index.js')>()),
  spracheVon: vi.fn(async (person: string) => (person === 'emma' ? 'en' : 'de')),
}));

const { buildCockpitPage, COCKPIT_UEBERSICHT_REF } =
  await import('../services/agenten-cockpit-seite.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const token = (username: string, isAdmin = true) =>
  `Bearer ${signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: false,
  })}`;

function db(opts: { slugs?: string[]; cockpits?: Array<Record<string, unknown>> } = {}) {
  let elementId = 100;
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    if (sql.includes('SELECT slug FROM app.application_page WHERE app_id'))
      return { rows: (opts.slugs ?? []).map((slug) => ({ slug })) };
    if (sql.includes("e.element_type = 'agent-overview'")) return { rows: opts.cockpits ?? [] };
    if (sql.includes('INSERT INTO app.application_page (')) return { rows: [{ id: 55 }] };
    if (sql.includes('INSERT INTO app.application_page_element'))
      return { rows: [{ id: ++elementId }] };
    return { rows: [], rowCount: 0 };
  });
  connectMock.mockResolvedValue({ query, release: vi.fn() });
}

beforeEach(() => {
  calls.length = 0;
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  connectMock.mockReset();
  auditMock.mockReset();
});

function alsSeite(spec: ReturnType<typeof buildCockpitPage>) {
  const elements = spec.elements.map((e, i) => ({
    id: i + 1,
    type: e.elementType,
    ref: e.refName,
    config: e.config,
    dataSource: e.dataSource ?? undefined,
  }));
  const layouts = Object.fromEntries(
    Object.entries(spec.layouts).map(([bp, l]) => [
      bp,
      { ...l, items: l.items.map(({ index, ...rest }) => ({ ...rest, elementId: index + 1 })) },
    ])
  );
  return { elements, layouts };
}

describe('buildCockpitPage', () => {
  it('is a page of ordinary elements over the agent sources', () => {
    const spec = buildCockpitPage();
    expect(spec.elements.map((e) => e.elementType)).toEqual([
      'page-header',
      'metric-group',
      'agent-overview',
      'chart',
      'table',
    ]);
    const quellen = spec.elements.map((e) => e.dataSource).filter((q) => q !== null);
    expect(quellen.map((q) => q['type'])).toEqual(['agent-metrics', 'agent-metrics', 'agent-runs']);
    for (const q of quellen) expect(dataSourceSchema.safeParse(q).success).toBe(true);
    // No source widens the scope: each reads the agents of the app the page stands in.
    expect(quellen.every((q) => q['agentScope'] === undefined)).toBe(true);
    expect(isKnownIcon(String(spec.meta['icon']))).toBe(true);
  });

  it('the list of runs follows the tile that was clicked', () => {
    const spec = buildCockpitPage();
    expect(spec.elements[2]!.refName).toBe(COCKPIT_UEBERSICHT_REF);
    expect(spec.elements[4]!.dataSource!['agent']).toBe(
      `\${page.elements.${COCKPIT_UEBERSICHT_REF}.value.agent}`
    );
  });

  it('every breakpoint places every element exactly once', () => {
    const spec = buildCockpitPage();
    for (const layout of Object.values(spec.layouts)) {
      expect(layout.items.map((i) => i.index).sort()).toEqual([0, 1, 2, 3, 4]);
      for (const i of layout.items) expect(i.x + i.w).toBeLessThanOrEqual(12);
    }
  });

  it('is written in the language of the builder', () => {
    const de = buildCockpitPage({ sprache: 'de' });
    const en = buildCockpitPage({ sprache: 'en' });
    expect(de.meta['title']).toBe('Agenten');
    expect(en.meta['title']).toBe('Agents');
    const metriken = (s: typeof de) =>
      (s.elements[1]!.config['metrics'] as Array<{ label: string }>).map((m) => m.label);
    expect(metriken(de)).toEqual(['Läufe (30 Tage)', 'Warten auf Freigabe', 'Eingriffe', 'Kosten']);
    expect(metriken(en)).toEqual([
      'Runs (30 days)',
      'Waiting for approval',
      'Interventions',
      'Cost',
    ]);
    expect(buildCockpitPage({ title: 'Leitwarte' }).meta['title']).toBe('Leitwarte');
  });

  it('sets no field without its prerequisite and no two that exclude each other', () => {
    // The editor's problem list reads these rules from the `config_schema` (ADR 0072). The first
    // version set `pageSize` without `pagination` — the surface linters do not look at that; the
    // browser showed it.
    const exportiert = JSON.parse(
      readFileSync(
        resolve(import.meta.dirname, '../../../../db/schema-export/config-schema.json'),
        'utf8'
      )
    ) as { fields: ConfigSchemaField[] };
    const spec = buildCockpitPage();
    for (const el of spec.elements) {
      const schema = exportiert.fields.filter((f) => f.scope === `element.${el.elementType}`);
      expect(schema.length, el.elementType).toBeGreaterThan(0);
      expect(collectConfigFieldIssues(el.config, schema), el.elementType).toEqual([]);
    }
    // Counter-check: the rule the first version broke is really in the exported schema.
    const tabelle = exportiert.fields.filter((f) => f.scope === 'element.table');
    expect(
      collectConfigFieldIssues({ options: { pageSize: 10 } }, tabelle).map((i) => i.otherKey)
    ).toContain('options.pagination');
  });

  for (const generation of [1, 2]) {
    it(`generation ${generation}: the linters report nothing`, () => {
      const spec = buildCockpitPage();
      const { elements, layouts } = alsSeite(spec);
      const hinweise = collectOberflaechenHinweise(elements, layouts, {
        generation,
        menue: {
          seiten: [
            { slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
            { slug: 'agenten', meta: spec.meta },
          ],
          seite: 'agenten',
        },
      });
      expect(hinweise.map((h) => h.messageKey)).toEqual([]);
      const design = collectDesignProblems(
        elements.map(({ id, type, ref, config }) => ({ id, type, ref, config })),
        layouts as never,
        undefined,
        { generation, seitenMeta: spec.meta as never }
      );
      expect(design.map((p) => p.messageKey)).toEqual([]);
    });
  }
});

describe('GET/POST /api/admin/apps/:appId/agenten-cockpit-seite', () => {
  const url = '/api/admin/apps/7/agenten-cockpit-seite';

  it('proposes a free address and names cockpits that exist', async () => {
    db({ slugs: ['start', 'agenten'], cockpits: [{ id: 9, slug: 'agenten', title: 'Agenten' }] });
    const res = await request(createApp()).get(url).set('Authorization', token('root'));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      title: 'Agenten',
      slug: 'agenten-2',
      existing: [{ id: 9, slug: 'agenten', title: 'Agenten' }],
    });
  });

  it('creates page, five elements and three layouts, and writes the audit entry', async () => {
    db({ slugs: ['start'] });
    const res = await request(createApp()).post(url).set('Authorization', token('root')).send({});
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: 55, slug: 'agenten' });
    const sqlOf = (teil: string) => calls.filter((c) => c.sql.includes(teil));
    expect(sqlOf('INSERT INTO app.application_page_element')).toHaveLength(5);
    expect(sqlOf('INSERT INTO app.application_page_layout')).toHaveLength(3);
    expect(sqlOf('COMMIT')).toHaveLength(1);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: 7,
        action: 'create',
        objectType: 'application_page',
        after: { agentenCockpit: true, slug: 'agenten' },
      })
    );
  });

  it('writes in the language of the person who creates it', async () => {
    db();
    await request(createApp()).post(url).set('Authorization', token('emma')).send({});
    const seite = calls.find((c) => c.sql.includes('INSERT INTO app.application_page ('))!;
    expect(JSON.parse(String(seite.params![2]))['title']).toBe('Agents');
  });

  it('a chosen address that is taken is a conflict, not another address', async () => {
    db({ slugs: ['agenten'] });
    const res = await request(createApp())
      .post(url)
      .set('Authorization', token('root'))
      .send({ slug: 'agenten' });
    expect(res.status).toBe(409);
    expect(calls.some((c) => c.sql.includes('ROLLBACK'))).toBe(true);
  });

  it('rejects unknown fields and non-admins', async () => {
    db();
    const falsch = await request(createApp())
      .post(url)
      .set('Authorization', token('root'))
      .send({ form: 'list' });
    expect(falsch.status).toBe(400);
    const fremd = await request(createApp()).post(url).set('Authorization', token('anna', false));
    expect(fremd.status).toBe(403);
  });
});
