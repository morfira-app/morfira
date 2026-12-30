import { resolve } from 'node:path';
import type { TemplateBundle } from '@morfira/zod-schemas';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A template file on its way into the library (ADR 0638): `POST /app-templates/import/preview` and
 * `POST /app-templates/import`.
 *
 * The occasion: the UI sent the bundle of the file to the preview of an **app** import, and that one
 * rejects a data model in two languages. All shipped templates carry one since Mehrsprachigkeit AP5d —
 * 14 of 17 could be shared as a file and imported nowhere. The route got its own preview, which takes
 * the way of the instantiation.
 */
const query = vi.hoisted(() => vi.fn());
vi.mock('../db/pool.js', () => ({
  pool: { query, on: vi.fn(), connect: vi.fn() },
  ddlPool: { query, on: vi.fn(), connect: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { config } = await import('../config.js');
const { buildTemplateShare, kanonischePruefsumme } = await import('../services/template-share.js');
const TEMPLATE_DIR = resolve(import.meta.dirname, '../../../../db/templates');
const katalog = (await import(resolve(TEMPLATE_DIR, 'katalog.mjs'))) as {
  TEMPLATES: { name: string; slug: string }[];
};
const { shippedBundle } = (await import(resolve(TEMPLATE_DIR, 'shipped.mjs'))) as {
  shippedBundle: (slug: string) => TemplateBundle;
};

const app = createApp();
const kopf = (isAdmin: boolean) => ({
  Authorization: `Bearer ${signToken({
    userId: 1,
    username: 'chef',
    displayName: 'Chef',
    domain: 'morfira',
    roles: [isAdmin ? 'admin' : 'user'],
    isAdmin,
    isSuperAdmin: false,
  })}`,
});

/** A shipped, bilingual template as the file that “Teilen” (share) hands out. */
function datei(slug: string, version = config.suiteVersion) {
  const t = katalog.TEMPLATES.find((x) => x.slug === slug)!;
  const bundle = shippedBundle(slug);
  return JSON.parse(
    JSON.stringify(
      buildTemplateShare({ name: t.name, description: null, category: 'x' }, bundle, version)
    )
  ) as Record<string, unknown> & { bundle: Record<string, unknown>; checksum: string };
}

const vorschau = (body: object, sprache = 'de') =>
  request(app)
    .post('/api/admin/app-templates/import/preview')
    .set(kopf(true))
    .set('Accept-Language', sprache)
    .send(body);
const importe = () =>
  query.mock.calls.filter((c) => String(c[0]).includes('INSERT INTO app.app_template'));

beforeEach(() => {
  query.mockReset().mockImplementation(async (sql: string) => ({
    rows: String(sql).includes('INSERT INTO app.app_template') ? [{ id: 99 }] : [],
    rowCount: 0,
  }));
});

describe('Vorschau einer Vorlagen-Datei', () => {
  it.each(katalog.TEMPLATES.map((t) => t.slug))(
    'zeigt jede ausgelieferte Vorlage: %s',
    async (s) => {
      const res = await vorschau(datei(s)).expect(200);
      const name = katalog.TEMPLATES.find((t) => t.slug === s)!.name;
      expect(res.body.data).toMatchObject({
        template: { name },
        version: { file: config.suiteVersion, here: config.suiteVersion },
        unknownSettings: [],
        slugTaken: false,
      });
      expect(res.body.data.pages.length).toBeGreaterThan(0);
      // Nothing is lost on the way, and nothing was stored.
      expect(
        res.body.data.deactivations.filter((d: { kind: string }) => d.kind.startsWith('sample_'))
      ).toEqual([]);
      expect(importe()).toEqual([]);
    }
  );

  it('nennt die Seiten in der Sprache der Person', async () => {
    const titel = async (sprache: string) =>
      (await vorschau(datei('kontaktverwaltung'), sprache).expect(200)).body.data.pages[0].title;
    expect(await titel('de')).toBe('Kontakte');
    expect(await titel('en')).not.toBe('Kontakte');
  });

  it('sagt, welche Einstellungen und Beispielwerte hier keinen Platz haben', async () => {
    const roh = datei('kontaktverwaltung');
    const b = roh.bundle as unknown as {
      recordSchemas: Record<string, unknown>[];
      sampleRecords: { collection: string; rows: Record<string, unknown>[] }[];
    };
    b.recordSchemas[0]!['neueRegel'] = true;
    b.sampleRecords[0]!.rows[0]!['gibt_es_nicht'] = 'x';
    roh.checksum = kanonischePruefsumme(roh.bundle);
    const { data } = (await vorschau(roh).expect(200)).body;
    expect(data.unknownSettings).toEqual([
      expect.objectContaining({ path: 'recordSchemas.neueRegel', count: 1 }),
    ]);
    expect(data.deactivations).toContainEqual(
      expect.objectContaining({
        kind: 'sample_value',
        name: `${b.sampleRecords[0]!.collection}.gibt_es_nicht`,
        reasons: ['unknown_field'],
      })
    );
  });

  it('weist eine beschädigte Datei schon vor der Rückfrage ab', async () => {
    const roh = { ...datei('kontaktverwaltung'), checksum: 'falsch' };
    const res = await vorschau(roh).expect(422);
    expect(res.body.messageKey).toBe('serverErrors.ops.templateFileDamaged');
  });

  it('steht nur Instanz-Admins offen', async () => {
    await request(app)
      .post('/api/admin/app-templates/import/preview')
      .set(kopf(false))
      .send(datei('kontaktverwaltung'))
      .expect(403);
  });
});

describe('Import einer Vorlagen-Datei', () => {
  const importiere = (body: object) =>
    request(app).post('/api/admin/app-templates/import').set(kopf(true)).send(body);

  it('legt das zweisprachige Bündel unverändert ab und hält die Version der Datei fest', async () => {
    const roh = datei('kontaktverwaltung', 'v0.9.0');
    const res = await importiere(roh).expect(201);
    expect(res.body.data).toMatchObject({
      id: 99,
      version: { file: 'v0.9.0' },
      unknownSettings: [],
    });
    const [, werte] = importe()[0]!;
    expect(JSON.parse((werte as string[])[3]!)).toEqual(roh.bundle);
    const spur = query.mock.calls.find((c) => String(c[0]).includes('audit'));
    expect(JSON.stringify(spur?.[1])).toContain('v0.9.0');
  });

  it('nimmt eine heile Datei mit einer unbekannten Einstellung an und lässt nur diese weg', async () => {
    const roh = datei('kontaktverwaltung');
    const ohne = structuredClone(roh.bundle);
    roh.bundle['kuenftig'] = { a: 1 };
    roh.checksum = kanonischePruefsumme(roh.bundle);
    const res = await importiere(roh).expect(201);
    expect(res.body.data.unknownSettings).toEqual([{ path: 'kuenftig', count: 1 }]);
    expect(JSON.parse((importe()[0]![1] as string[])[3]!)).toEqual(ohne);
  });

  it('legt nichts an, wenn die Prüfsumme nicht passt', async () => {
    await importiere({ ...datei('kontaktverwaltung'), checksum: 'falsch' }).expect(422);
    expect(importe()).toEqual([]);
  });
});
