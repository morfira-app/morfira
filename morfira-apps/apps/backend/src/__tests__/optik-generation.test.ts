import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPTIK_GENERATION_AKTUELL,
  OPTIK_GENERATION_GRUND,
  optikGeneration,
} from '@morfira/builder-shared';
import { BESTANDTEILE, appBundleSchema, updateApplicationSchema } from '@morfira/zod-schemas';

/**
 * GUARD for ADR 0474 — the appearance generation on the app theme.
 *
 * (a) A **newly created** app gets the highest generation — via administration
 *     (`POST /api/admin/apps`) and via the tool `create_app`; one explicitly passed in
 *     stays.
 * (b) What comes without the field stays at 1 — here: the built-in parts, whose bundle supplies
 *     the version (the import is checked by `optik-generation-import.test.ts`).
 * (c) `set_app_theme` never loses the field: a call that does not name it leaves it in place; saving
 *     via administration (`PUT`, `appMetaSchema`) does not strip it as unknown.
 */

const poolQuery = vi.fn();
const ddlQuery = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: {
    query: ddlQuery,
    connect: vi.fn(async () => ({ query: ddlQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

/** The `meta` that was written into the app's row on creation. */
function angelegteMeta(): Record<string, unknown> {
  const insert = poolQuery.mock.calls.find((c) =>
    /INSERT INTO app\.application \(/.test(String(c[0]))
  );
  expect(insert, 'keine App angelegt').toBeDefined();
  return JSON.parse((insert![1] as unknown[])[2] as string) as Record<string, unknown>;
}

/** The `meta` that `set_app_theme` writes back. */
function geschriebeneMeta(): Record<string, unknown> {
  const update = poolQuery.mock.calls.find((c) =>
    /UPDATE app\.application SET meta/.test(String(c[0]))
  );
  expect(update, 'kein UPDATE').toBeDefined();
  return JSON.parse((update![1] as unknown[])[0] as string) as Record<string, unknown>;
}

const theme = (meta: Record<string, unknown>) => meta['theme'] as Record<string, unknown>;

let gespeicherteMeta: Record<string, unknown>;

beforeEach(() => {
  gespeicherteMeta = {};
  ddlQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  poolQuery.mockReset().mockImplementation((sql: string, params: unknown[] = []) => {
    if (/FROM pg_namespace/i.test(sql)) return Promise.resolve({ rows: [{ taken: false }] });
    if (/INSERT INTO app\.application \(/i.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            id: 7,
            slug: params[0],
            name: params[1],
            meta: JSON.parse(params[2] as string),
            is_active: true,
            is_public: false,
            db_schema: params[4],
            created_at: new Date('2026-11-19T00:00:00Z'),
          },
        ],
      });
    }
    if (/SELECT meta FROM app\.application WHERE id/i.test(sql)) {
      return Promise.resolve({ rows: [{ meta: gespeicherteMeta }], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('(a) neu angelegte Apps bekommen die höchste Generation', () => {
  it('über die Verwaltung (POST /api/admin/apps)', async () => {
    const res = await request(app)
      .post('/api/admin/apps')
      .set('Authorization', `Bearer ${token}`)
      .send({ slug: 'lager', name: 'Lager', meta: { icon: 'boxicons:bx-box', theme: {} } });
    expect(res.status).toBe(201);
    const meta = angelegteMeta();
    expect(theme(meta)['generation']).toBe(OPTIK_GENERATION_AKTUELL);
    // What came along stays — the generation is added, it replaces nothing.
    expect(meta['icon']).toBe('boxicons:bx-box');
    expect(res.body.data.meta.theme.generation).toBe(OPTIK_GENERATION_AKTUELL);
  });

  it('auch ohne meta im Körper', async () => {
    await request(app)
      .post('/api/admin/apps')
      .set('Authorization', `Bearer ${token}`)
      .send({ slug: 'lager', name: 'Lager' });
    expect(theme(angelegteMeta())['generation']).toBe(OPTIK_GENERATION_AKTUELL);
  });

  it('über das Werkzeug create_app', async () => {
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'create_app')!;
    await ca.handler({ name: 'Dach', slug: 'dach' }, { appId: null, username: 'admin' });
    expect(theme(angelegteMeta())['generation']).toBe(OPTIK_GENERATION_AKTUELL);
  });

  it('eine ausdrücklich mitgegebene Generation bleibt stehen', async () => {
    await request(app)
      .post('/api/admin/apps')
      .set('Authorization', `Bearer ${token}`)
      .send({
        slug: 'lager',
        name: 'Lager',
        meta: { theme: { generation: 1, accent: '#0d9488' } },
      });
    expect(theme(angelegteMeta())).toEqual({ generation: 1, accent: '#0d9488' });
  });

  it('die höchste Generation ist größer als die Grundgeneration — sonst wäre (a) leer erfüllt', () => {
    expect(OPTIK_GENERATION_AKTUELL).toBeGreaterThan(OPTIK_GENERATION_GRUND);
  });
});

describe('(c) set_app_theme verliert die Generation nie', () => {
  const st = AGENT_TOOLS.find((t) => t.definition.name === 'set_app_theme')!;

  it('lässt sie stehen, wenn der Aufruf sie nicht nennt — auch bei einem Preset', async () => {
    gespeicherteMeta = { icon: 'star', theme: { generation: 2, fontFamily: 'Inter' } };
    await st.handler({ preset: 'clear-teal', accent: '#0f766e' }, { appId: 1, username: 'a' });
    expect(theme(geschriebeneMeta())).toMatchObject({
      generation: 2,
      fontFamily: 'Inter',
      preset: 'clear-teal',
      accent: '#0f766e',
    });
  });

  it('lässt eine fehlende fehlen (Bestand bleibt bei 1)', async () => {
    gespeicherteMeta = { theme: { accent: '#2563eb' } };
    await st.handler({ density: 'compact' }, { appId: 1, username: 'a' });
    expect(theme(geschriebeneMeta())).not.toHaveProperty('generation');
    expect(optikGeneration(theme(geschriebeneMeta()))).toBe(OPTIK_GENERATION_GRUND);
  });

  it('setzt sie, wenn der Aufruf sie nennt — hin und zurück', async () => {
    gespeicherteMeta = { theme: { accent: '#2563eb' } };
    await st.handler({ generation: OPTIK_GENERATION_AKTUELL }, { appId: 1, username: 'a' });
    expect(theme(geschriebeneMeta())['generation']).toBe(OPTIK_GENERATION_AKTUELL);

    poolQuery.mockClear();
    gespeicherteMeta = { theme: { generation: 2 } };
    await st.handler({ generation: 1 }, { appId: 1, username: 'a' });
    expect(theme(geschriebeneMeta())['generation']).toBe(1);
  });

  it('weist eine unbekannte Generation ab', async () => {
    gespeicherteMeta = { theme: {} };
    await expect(
      st.handler({ generation: OPTIK_GENERATION_AKTUELL + 1 }, { appId: 1, username: 'a' })
    ).rejects.toThrow(/generation must be one of/);
    await expect(st.handler({ generation: '2' }, { appId: 1, username: 'a' })).rejects.toThrow(
      /generation must be one of/
    );
  });

  it('das Werkzeug beschreibt das Feld (sonst setzt es der Agent nie)', () => {
    const props = st.definition.input_schema.properties as Record<string, unknown>;
    expect(props).toHaveProperty('generation');
  });

  it('das Speichern über die Verwaltung (PUT) behält das Feld', () => {
    const parsed = updateApplicationSchema.parse({
      meta: { icon: 'star', theme: { accent: '#2563eb', generation: 2 } },
    });
    expect(parsed.meta?.theme?.generation).toBe(2);
  });
});

describe('(b) feste Bestandteile bleiben bei 1', () => {
  const APPS = resolve(import.meta.dirname, '..', '..', '..', '..');

  it.each(BESTANDTEILE.map((b) => [b.schluessel, b.buendel] as const))(
    '%s: das ausgelieferte Bündel trägt keine Optik-Generation über 1',
    (_k, buendel) => {
      const roh = JSON.parse(readFileSync(resolve(APPS, 'bundles', buendel), 'utf8')) as unknown;
      const bundle = appBundleSchema.parse(roh);
      const generation = optikGeneration(
        (bundle.application.meta?.['theme'] as { generation?: unknown } | undefined) ?? undefined
      );
      // A part only changes once it has been checked specifically — then raise it here deliberately
      // (ADR 0474). Every other way to its theme is blocked (ADR 0450).
      expect(generation).toBe(OPTIK_GENERATION_GRUND);
    }
  );

  it('es gibt Bestandteile, die geprüft werden (kein leerer Durchlauf)', () => {
    expect(BESTANDTEILE.length).toBeGreaterThanOrEqual(2);
  });
});

/**
 * ADR 0488: the style on the theme. `create_app` sets none (default “sachlich” (plain)), `set_app_theme` sets it
 * only explicitly and only known values, a preset never switches it, saving via
 * administration keeps it, the instance default does not know it.
 */
describe('(d) der Stil am Theme (ADR 0488)', () => {
  const st = AGENT_TOOLS.find((t) => t.definition.name === 'set_app_theme')!;

  it('create_app setzt keinen Stil', async () => {
    const ca = AGENT_TOOLS.find((t) => t.definition.name === 'create_app')!;
    await ca.handler({ name: 'Dach', slug: 'dach' }, { appId: null, username: 'admin' });
    expect(theme(angelegteMeta())).not.toHaveProperty('stil');
  });

  it('set_app_theme setzt ihn hin und zurück, ein Preset lässt ihn stehen', async () => {
    gespeicherteMeta = { theme: { generation: 2 } };
    const antwort = JSON.parse(
      String(await st.handler({ stil: 'weich' }, { appId: 1, username: 'a' }))
    ) as Record<string, unknown>;
    expect(theme(geschriebeneMeta())).toEqual({ generation: 2, stil: 'weich' });
    expect(antwort).not.toHaveProperty('note');

    poolQuery.mockClear();
    gespeicherteMeta = { theme: { generation: 2, stil: 'weich' } };
    await st.handler({ preset: 'fresh-green' }, { appId: 1, username: 'a' });
    expect(theme(geschriebeneMeta())['stil']).toBe('weich');

    poolQuery.mockClear();
    await st.handler({ stil: 'sachlich' }, { appId: 1, username: 'a' });
    expect(theme(geschriebeneMeta())['stil']).toBe('sachlich');
  });

  it('in Generation 1 sagt das Ergebnis, dass „weich“ noch nicht wirkt', async () => {
    gespeicherteMeta = { theme: {} };
    const antwort = JSON.parse(
      String(await st.handler({ stil: 'weich' }, { appId: 1, username: 'a' }))
    ) as Record<string, unknown>;
    expect(String(antwort['note'])).toMatch(/no effect until/);
  });

  it('weist einen unbekannten Stil ab', async () => {
    gespeicherteMeta = { theme: { generation: 2 } };
    await expect(
      st.handler({ stil: 'kontrastreich' }, { appId: 1, username: 'a' })
    ).rejects.toThrow(/stil must be one of/);
    await expect(st.handler({ stil: 1 }, { appId: 1, username: 'a' })).rejects.toThrow(
      /stil must be one of/
    );
  });

  it('das Werkzeug beschreibt das Feld und wann welcher Stil passt', () => {
    const props = st.definition.input_schema.properties as Record<string, unknown>;
    expect(props).toHaveProperty('stil');
    expect(st.definition.description).toMatch(/"weich"/);
    expect(st.definition.description).toMatch(/customer-facing/);
  });

  it('das Speichern über die Verwaltung (PUT) behält das Feld', () => {
    const parsed = updateApplicationSchema.parse({
      meta: { theme: { generation: 2, stil: 'weich' } },
    });
    expect(parsed.meta?.theme?.stil).toBe('weich');
    expect(() =>
      updateApplicationSchema.parse({ meta: { theme: { stil: 'kontrastreich' } } })
    ).toThrow();
  });
});
