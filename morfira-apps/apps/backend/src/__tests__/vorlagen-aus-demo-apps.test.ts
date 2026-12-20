import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { appBundleSchema, type AppBundle } from '@morfira/zod-schemas';

/**
 * The templates "Dorfladen" (village shop) and "Architekturbüro" (architecture firm) (ADR 0401, demo
 * finding U21) are created from live apps. What was right there can be wrong in a template, and none
 * of these errors would show up when seeding — `insertSampleRecords` silently drops values that do
 * not fit:
 * - a fixed date goes stale (after half a year only expired batches are left);
 * - a reference to the live key (UUID) points nowhere, because the seed assigns `sample-<n>`;
 * - an auto value (invoice number) would skip over the new app's counter;
 * - a real mail domain would be a foreign address in a shipped file;
 * - a query with the source app's schema (`arch.projekte`) would run against the old app from the
 *   new one — under the app roles (ADR 0216) an error on every SQL page;
 * - a jump target with the source app's short name (`/laden/abschriften`) would lead from the new
 *   app into the old one or nowhere (ADR 0493 — the reference apps of look generation 2 have such
 *   targets).
 * The bundle is checked the way the seed migration ships it: mig. 240 (first version, still runs
 * first on every new installation) and mig. 284 (version from the reference apps, ADR 0493).
 */
const MIGRATION_240 = '240_seed_app_templates_dorfladen_architekturbuero.sql';
const MIGRATION_284 = '284_seed_app_templates_referenz_dorfladen_architekturbuero.sql';
const MIGRATION_289 = '289_seed_app_templates_referenz_nachlauf.sql';
const lies = (datei: string): string =>
  readFileSync(new URL(`../../../../db/migrations/${datei}`, import.meta.url), 'utf8');

function vorlage(sql: string, name: string): AppBundle {
  const ab = sql.indexOf(`-- ${name}\n`);
  const literal = /'(\{"morfiraExport".*?)'::jsonb/s.exec(sql.slice(ab))?.[1];
  return appBundleSchema.parse(JSON.parse((literal ?? '').replace(/''/g, "'")));
}

/** Keys that `insertSampleRecords` assigns: the named field, otherwise `sample-<n>`. */
function seedSchluessel(bundle: AppBundle): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const set of bundle.sampleRecords ?? []) {
    out.set(
      set.collection,
      new Set(
        set.rows.map((row, i) => {
          const wert = set.keyField ? row[set.keyField] : undefined;
          return wert === undefined || wert === null || wert === ''
            ? `sample-${i + 1}`
            : String(wert);
        })
      )
    );
  }
  return out;
}

/** All strings of the bundle except queries — jump targets live there. */
function werte(o: unknown, out: string[] = []): string[] {
  if (typeof o === 'string') out.push(o);
  else if (Array.isArray(o)) o.forEach((x) => werte(x, out));
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) if (k !== 'query') werte(v, out);
  }
  return out;
}

describe.each([
  [MIGRATION_240, 'Dorfladen'],
  [MIGRATION_240, 'Architekturbüro'],
  [MIGRATION_284, 'Dorfladen'],
  [MIGRATION_284, 'Architekturbüro'],
  [MIGRATION_289, 'Dorfladen'],
  [MIGRATION_289, 'Architekturbüro'],
])('%s: Vorlage „%s" (ADR 0401)', (datei, name) => {
  const bundle = vorlage(lies(datei), name);
  const schemas = new Map(bundle.recordSchemas?.map((s) => [s.collection, s]));
  const schluessel = seedSchluessel(bundle);

  it('bringt für jede Tabelle Beispieldaten mit, nur mit Feldern des Schemas', () => {
    expect([...schluessel.keys()].sort()).toEqual([...schemas.keys()].sort());
    for (const set of bundle.sampleRecords ?? []) {
      const felder = new Set(schemas.get(set.collection)!.fields.map((f) => f.name));
      expect(set.rows.length, set.collection).toBeGreaterThan(0);
      for (const row of set.rows) {
        for (const feld of Object.keys(row))
          expect(felder, `${set.collection}.${feld}`).toContain(feld);
      }
    }
  });

  it('nennt jedes Datum relativ und keinen Auto-Wert', () => {
    for (const set of bundle.sampleRecords ?? []) {
      for (const f of schemas.get(set.collection)!.fields) {
        for (const row of set.rows) {
          if (!(f.name in row)) continue;
          expect(f.auto, `${set.collection}.${f.name} ist ein Auto-Wert`).toBeUndefined();
          if (f.type === 'date')
            expect(row[f.name]).toMatchObject({ $date: expect.stringMatching(/^today/) });
          if (f.type === 'datetime') {
            expect(row[f.name]).toMatchObject({ $datetime: expect.stringMatching(/^today/) });
          }
        }
      }
    }
  });

  it('verweist nur auf Datensätze, die der Seed vorher anlegt', () => {
    const angelegt = new Set<string>();
    for (const set of bundle.sampleRecords ?? []) {
      for (const f of schemas.get(set.collection)!.fields) {
        const ziel = f.type === 'reference' ? f.reference?.collection : undefined;
        if (!ziel || ziel === set.collection) continue;
        expect(angelegt, `${set.collection}.${f.name} vor ${ziel}`).toContain(ziel);
        for (const row of set.rows) {
          if (row[f.name] === undefined) continue;
          expect(schluessel.get(ziel), `${set.collection}.${f.name}`).toContain(
            String(row[f.name])
          );
        }
      }
      angelegt.add(set.collection);
    }
  });

  it('nennt in keiner Abfrage ein Schema — sie laufen im Schema der neuen App', () => {
    const abfragen: string[] = [];
    const sammle = (o: unknown): void => {
      if (Array.isArray(o)) o.forEach(sammle);
      else if (o && typeof o === 'object') {
        for (const [k, v] of Object.entries(o)) {
          if (k === 'query' && typeof v === 'string') abfragen.push(v);
          else sammle(v);
        }
      }
    };
    sammle(bundle);
    expect(abfragen.length).toBeGreaterThan(0);
    for (const q of abfragen) expect(q).not.toMatch(/\b(?:FROM|JOIN)\s+[a-z_]\w*\.[a-z_]/i);
  });

  it('nennt keine echte Mail-Domain', () => {
    const domains = [...JSON.stringify(bundle.sampleRecords).matchAll(/@([\w.-]+)/g)].map(
      (m) => m[1]
    );
    for (const d of domains) expect(d).toMatch(/\.example$/);
  });

  it('springt in die eigenen Seiten über ${app.APP_SLUG}, nie über ein festes Kürzel (ADR 0493)', () => {
    const seiten = new Set(bundle.pages.map((p) => p.slug.split('/')[0]!));
    const ziele = werte(bundle.pages).filter((w) => /^\/[^/?#\s]+\/[^/?#\s]+/.test(w));
    for (const ziel of ziele) {
      const [erstes, zweites] = ziel.slice(1).split(/[/?#]/);
      if (!seiten.has(zweites!)) continue; // foreign app or administration path
      expect(erstes, ziel).toBe('${app.APP_SLUG}');
    }
  });
});

/**
 * Mig. 284 (ADR 0493) replaces the version from mig. 240 — and only that. What the database makes of
 * it (fingerprint matches on a fresh installation, changed and deleted templates stay) is checked
 * by `vorlagen-ersetzen-pg.test.ts` against a real Postgres.
 */
describe('Mig. 284: Referenz-Apps ersetzen die Vorlagen aus Mig. 240 (ADR 0493)', () => {
  const sql = lies(MIGRATION_284);

  it.each(['Dorfladen', 'Architekturbüro'])(
    '„%s" trägt die Optik-Generation 2 im Stil „sachlich"',
    (name) => {
      const theme = vorlage(sql, name).application.meta?.['theme'] as Record<string, unknown>;
      expect(theme).toMatchObject({ generation: 2, stil: 'sachlich' });
    }
  );

  it('legt keine Vorlage an und ersetzt nur die Ab-Werk-Fassung mit dem Fingerabdruck von Mig. 240', () => {
    expect(sql).not.toMatch(/INSERT\s+INTO\s+app_template/i);
    // The bundle is on a single line; the condition of each UPDATE on a line of its own.
    expect(sql.match(/^ {2}UPDATE app_template$/gm)).toHaveLength(2);
    const updates = [...sql.matchAll(/^ {3}WHERE (.*);$/gm)].map((m) => m[1]);
    expect(updates).toHaveLength(2);
    for (const where of updates) {
      expect(where).toMatch(
        /^name = '[^']+' AND created_by = 'system' AND md5\(bundle::text\) = '[0-9a-f]{32}'$/
      );
    }
    // Every result is in the migration's log — replaced, missing or deviating.
    expect(sql.match(/RAISE (NOTICE|WARNING)/g)).toHaveLength(6);
  });
});

/**
 * Mig. 289 (ADR 0498, follow-up E8) brings the templates up to date after the corrections to the
 * reference apps — with the same pattern as 284, but against the fingerprint **from 284**: an
 * instance on which 284 was not allowed to replace (template changed) stays untouched now as well.
 */
describe('Mig. 289: Vorlagen folgen dem Nachlauf der Referenz-Apps (ADR 0498)', () => {
  const sql = lies(MIGRATION_289);
  /** md5(bundle::text) of the version from mig. 284 — measured on the instance and the test copy. */
  const NACH_284: Record<string, string> = {
    Dorfladen: 'b5db67fb1ef6ce950ef62b45710f8cf3',
    Architekturbüro: '9e528af8c36700ff8f7209cf72c530a7',
  };

  it('ersetzt nur die Ab-Werk-Fassung mit dem Fingerabdruck aus 284, legt keine an', () => {
    expect(sql).not.toMatch(/INSERT\s+INTO\s+app_template/i);
    const updates = [...sql.matchAll(/^ {3}WHERE (.*);$/gm)].map((m) => m[1]);
    expect(updates).toEqual(
      Object.entries(NACH_284).map(
        ([name, md5]) =>
          `name = '${name}' AND created_by = 'system' AND md5(bundle::text) = '${md5}'`
      )
    );
    expect(sql.match(/RAISE (NOTICE|WARNING)/g)).toHaveLength(6);
  });

  it('Architekturbüro: Honorar mit Bürosummen als Kacheln und Spalten nach dem Zweck (E6)', () => {
    const honorar = vorlage(sql, 'Architekturbüro').pages.find((p) => p.slug === 'honorar')!;
    const kacheln = honorar.elements.find((e) => e.ref_name === 'kennzahlen');
    expect(kacheln?.element_type).toBe('metric-group');
    const metriken = (kacheln?.config?.['metrics'] ?? []) as Array<{ column: string }>;
    expect(metriken.map((m) => m.column)).toEqual(['honorar', 'erbracht', 'offen', 'deckung']);
    const spalten = (honorar.elements.find((e) => e.ref_name === 'uebersicht')?.config?.[
      'columns'
    ] ?? []) as Array<{ field: string; responsivePriority?: number }>;
    const rang = Object.fromEntries(spalten.map((c) => [c.field, c.responsivePriority]));
    // Project and coverage never yield; progress and still-to-invoice stay longest.
    expect(rang['bezeichnung']).toBeUndefined();
    expect(rang['deckung']).toBeUndefined();
    expect(rang['fortschritt']).toBe(1);
    expect(rang['offen']).toBe(2);
  });

  it('Dorfladen: die Reiter der Abschriften füllen den Bildschirm wie die Geschwister-Seiten (E4)', () => {
    const seite = vorlage(sql, 'Dorfladen').pages.find((p) => p.slug === 'abschriften')!;
    const reiter = seite.elements.findIndex((e) => e.ref_name === 'listen');
    const layouts = seite.layouts as Record<
      string,
      { fit?: string; items: Array<{ elementId: number; fillY?: boolean }> }
    >;
    for (const bp of ['default', 'tablet']) {
      expect(layouts[bp]?.fit).toBe('viewport');
      expect(layouts[bp]?.items.find((i) => i.elementId === reiter)?.fillY).toBe(true);
    }
  });
});
