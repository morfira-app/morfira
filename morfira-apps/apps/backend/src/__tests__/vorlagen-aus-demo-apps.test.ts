import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { appBundleSchema, type AppBundle } from '@morfira/zod-schemas';
import {
  auswahlMitKennungen,
  collectOberflaechenHinweise,
  localizeTemplateData,
  rechneFormel,
} from '@morfira/builder-shared';
import { localizeDeep } from '@morfira/token-resolver';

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
 * first on every new installation), mig. 284 (version from the reference apps, ADR 0493), mig. 333
 * (all five demo apps after their polishing runs, ADR 0634), mig. 335 (Architekturbüro with a
 * finger-sized calendar), mig. 336 (Dorfladen with finger-sized row buttons, both ADR 0638),
 * mig. 337 (all five after their acceptance, ADR 0639) and mig. 338 (all five with their content in
 * English, ADR 0640).
 */
const MIGRATION_240 = '240_seed_app_templates_dorfladen_architekturbuero.sql';
const MIGRATION_284 = '284_seed_app_templates_referenz_dorfladen_architekturbuero.sql';
const MIGRATION_289 = '289_seed_app_templates_referenz_nachlauf.sql';
const MIGRATION_333 = '333_seed_app_templates_beispiel_apps.sql';
const MIGRATION_335 = '335_seed_app_templates_architekturbuero_kalender.sql';
const MIGRATION_336 = '336_seed_app_templates_dorfladen_mhd_tablet.sql';
const MIGRATION_337 = '337_seed_app_templates_beispiel_apps_abnahme.sql';
const MIGRATION_338 = '338_seed_app_templates_english_content.sql';
/** The templates of mig. 333: two replaced, three new (ADR 0634). */
const VORLAGEN_333 = [
  'Dorfladen',
  'Architekturbüro',
  'Dachdeckerei',
  'Elektrohandwerk',
  'Garten- und Landschaftsbau',
] as const;
const lies = (datei: string): string =>
  readFileSync(new URL(`../../../../db/migrations/${datei}`, import.meta.url), 'utf8');

function vorlage(sql: string, name: string): AppBundle {
  const ab = sql.indexOf(`-- ${name}\n`);
  const literal = /'(\{"morfiraExport".*?)'::jsonb/s.exec(sql.slice(ab))?.[1];
  // Since Mehrsprachigkeit AP5d (mig. 317) a seeded bundle carries `$i18n` nodes — checked in German.
  return appBundleSchema.parse(
    localizeTemplateData(JSON.parse((literal ?? '').replace(/''/g, "'")), 'de')
  );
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

describe.each<[string, string]>([
  [MIGRATION_240, 'Dorfladen'],
  [MIGRATION_240, 'Architekturbüro'],
  [MIGRATION_284, 'Dorfladen'],
  [MIGRATION_284, 'Architekturbüro'],
  [MIGRATION_289, 'Dorfladen'],
  [MIGRATION_289, 'Architekturbüro'],
  ...VORLAGEN_333.map((name): [string, string] => [MIGRATION_333, name]),
  [MIGRATION_335, 'Architekturbüro'],
  [MIGRATION_336, 'Dorfladen'],
  ...VORLAGEN_333.map((name): [string, string] => [MIGRATION_337, name]),
  ...VORLAGEN_333.map((name): [string, string] => [MIGRATION_338, name]),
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
          // An auto-numbered key field stays: other rows point to it, the trigger bumps the counter (ADR 0634).
          if (f.name !== set.keyField) {
            expect(f.auto, `${set.collection}.${f.name} ist ein Auto-Wert`).toBeUndefined();
          }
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

/** Relative day of a sample date (`{ $date: "today-3" }` → -3); `undefined` without a date. */
const tag = (v: unknown): number | undefined => {
  const m = /^today([+-]\d+)?/.exec(String((v as { $date?: string } | undefined)?.$date ?? ''));
  return m ? Number(m[1] ?? 0) : undefined;
};

/**
 * Mig. 333 (ADR 0634): the five demo apps after their polishing runs on a
 * test copy. Dorfladen and Architekturbüro replace the shipped state — only that, by fingerprint;
 * Dachdeckerei, Elektrohandwerk and Garten- und Landschaftsbau are new.
 */
describe('Mig. 333: fünf Beispiel-Apps als Galerie-Vorlagen (ADR 0634)', () => {
  const sql = lies(MIGRATION_333);
  /** md5(bundle::text) of the shipped state: Dorfladen from mig. 289, Architekturbüro from mig. 331. */
  const VORHER: Record<string, string> = {
    Dorfladen: '6803689651f4397e41a964f6591e6605',
    Architekturbüro: 'fa3c85a1c57d196b1fc8fc9cf0537ec9',
  };

  it('ersetzt Dorfladen und Architekturbüro nur mit Fingerabdruck und legt die drei neuen an', () => {
    const updates = [...sql.matchAll(/^ {3}WHERE (.*);$/gm)].map((m) => m[1]);
    expect(updates).toEqual(
      Object.entries(VORHER).map(
        ([name, md5]) =>
          `name = '${name}' AND created_by = 'system' AND md5(bundle::text) = '${md5}'`
      )
    );
    const neu = [...sql.matchAll(/^INSERT INTO app_template .*\nSELECT '([^']+)'/gm)].map(
      (m) => m[1]
    );
    expect(neu).toEqual(['Dachdeckerei', 'Elektrohandwerk', 'Garten- und Landschaftsbau']);
    for (const name of neu) {
      expect(sql).toContain(
        `WHERE NOT EXISTS (SELECT 1 FROM app_template WHERE name = '${name}');`
      );
    }
  });

  it.each(VORLAGEN_333)('„%s" trägt die Optik-Generation 2', (name) => {
    const theme = vorlage(sql, name).application.meta?.['theme'] as Record<string, unknown>;
    expect(theme).toMatchObject({ generation: 2 });
  });

  it.each(VORLAGEN_333)(
    '„%s" verweist auf keinen Workflow dieser Instanz und bringt keine Agenten-Freigabe mit',
    (name) => {
      const bundle = vorlage(sql, name);
      expect(JSON.stringify(bundle)).not.toMatch(/"workflowIds?"\s*:/);
      expect((bundle.variables ?? []).map((v) => v.key)).not.toContain('AGENT_TOOLS_ENABLED');
    }
  );

  it('Architekturbüro behält Büroleitung und Zeilenregel aus Mig. 331 (ADR 0630)', () => {
    const bundle = vorlage(sql, 'Architekturbüro');
    expect(bundle.roles?.map((r) => r.name)).toEqual(['bueroleitung']);
    const buchungen = bundle.recordSchemas?.find((s) => s.collection === 'zeitbuchungen');
    expect(buchungen?.rowAccess).toEqual({
      see: { own: { field: 'mitarbeiter' }, roles: ['bueroleitung'] },
    });
    const nurLeitung = bundle.pages
      .filter((p) => (p.meta?.['roles'] as string[] | undefined)?.includes('bueroleitung'))
      .map((p) => p.slug)
      .sort();
    expect(nurLeitung).toEqual(['honorar', 'team']);
  });

  // The seed rejects a sample row that breaks a rule of its table — and with it the whole template
  // (found on the test copy: the old reading over the limit, once the limit was filled in).
  it.each(VORLAGEN_333)('„%s": jede Beispielzeile hält die Regeln ihrer Tabelle ein', (name) => {
    const bundle = vorlage(sql, name);
    let geprueft = 0;
    for (const set of bundle.sampleRecords ?? []) {
      const regeln =
        bundle.recordSchemas?.find((s) => s.collection === set.collection)?.rules ?? [];
      for (const regel of regeln) {
        for (const zeile of set.rows) {
          const werte = Object.fromEntries(
            Object.entries(zeile).filter(
              ([, v]) => v === null || ['number', 'string', 'boolean'].includes(typeof v)
            )
          ) as Record<string, number | string | boolean | null>;
          const wenn = regel.when ? rechneFormel(regel.when, werte) : { ok: true, wert: true };
          if (!wenn.ok || wenn.wert !== true) continue;
          const pruefung = rechneFormel(regel.check, werte);
          expect(
            pruefung.ok && pruefung.wert,
            `${set.collection} ${regel.name}: ${JSON.stringify(zeile)}`
          ).not.toBe(false);
          geprueft++;
        }
      }
    }
    // Dorfladen: the five readings over the limit, each with its corrective action.
    if (name === 'Dorfladen') expect(geprueft).toBe(5);
  });

  it('Dorfladen: Kühlmessungen kennen ihren Grenzwert, eine Korrektur ist eine neue Messung (BA14, BA22)', () => {
    const bundle = vorlage(sql, 'Dorfladen');
    const schema = bundle.recordSchemas?.find((s) => s.collection === 'kuehlmessungen');
    expect(schema?.uniqueGroups ?? []).toEqual([]);
    expect(schema?.appendOnly).toBe(true);
    const zeilen = bundle.sampleRecords?.find((s) => s.collection === 'kuehlmessungen')?.rows ?? [];
    expect(zeilen.length).toBeGreaterThan(100);
    // Only the reading recorded before the field existed and over the limit keeps its gap — a later
    // reading of the same device, day and time of day corrects it, with a corrective action.
    const ohne = zeilen.filter((z) => z['grenzwert'] === undefined);
    expect(ohne).toHaveLength(1);
    const [alt] = ohne;
    const korrektur = zeilen.filter(
      (z) =>
        z !== alt &&
        z['geraet'] === alt!['geraet'] &&
        z['zeit'] === alt!['zeit'] &&
        JSON.stringify(z['datum']) === JSON.stringify(alt!['datum'])
    );
    expect(korrektur).toHaveLength(1);
    expect(korrektur[0]).toMatchObject({
      grenzwert: expect.any(Number),
      massnahme: expect.any(String),
    });
  });

  it.each(VORLAGEN_333)(
    '„%s": kein Auswahlfeld zeigt im Formular eine Kennung, jede Beschriftung ist vollständig (BA18)',
    (name) => {
      for (const schema of vorlage(sql, name).recordSchemas ?? []) {
        for (const feld of schema.fields) {
          if (feld.type !== 'select') continue;
          const ort = `${schema.collection}.${feld.name}`;
          expect(auswahlMitKennungen(feld), ort).toBeNull();
          // The assistant's view lists the meanings instead of the options: a gap would hide a value.
          if (feld.valueMeanings) {
            expect(Object.keys(feld.valueMeanings).sort(), ort).toEqual(
              [...(feld.options ?? [])].sort()
            );
          }
        }
      }
    }
  );

  it.each([
    ['Elektrohandwerk', 'datum', ['termin']],
    ['Garten- und Landschaftsbau', 'rechnungsdatum', ['beginn']],
  ] as const)(
    '%s: keine Rechnung liegt vor ihrem Auftrag (BA3, festgeschriebene Zeilen nachgezogen)',
    (name, rechnungsdatum, auftragsdaten) => {
      const bundle = vorlage(sql, name);
      const auftraege = bundle.sampleRecords?.find((s) => s.collection === 'auftraege');
      const schluessel = (r: Record<string, unknown>, i: number): string =>
        auftraege?.keyField ? String(r[auftraege.keyField]) : `sample-${i + 1}`;
      const auftrag = new Map((auftraege?.rows ?? []).map((r, i) => [schluessel(r, i), r]));
      const rechnungen =
        bundle.sampleRecords?.find((s) => s.collection === 'rechnungen')?.rows ?? [];
      let geprueft = 0;
      for (const r of rechnungen) {
        const a = auftrag.get(String(r['auftrag']));
        const am = tag(r[rechnungsdatum]);
        if (!a || am === undefined) continue;
        for (const feld of auftragsdaten) {
          const von = tag(a[feld]);
          if (von !== undefined)
            expect(am, `${rechnungsdatum} vs. ${feld}`).toBeGreaterThanOrEqual(von);
        }
        geprueft++;
      }
      expect(geprueft).toBeGreaterThan(2);
    }
  );
});

describe('Erzeuger: Wertbeschriftungen aus den Spalten (BA18, ADR 0634)', () => {
  type Buendel = { pages: unknown[]; recordSchemas: { collection: string; fields: Feld[] }[] };
  type Feld = {
    name: string;
    type: string;
    options: string[];
    valueMeanings?: Record<string, string>;
  };
  const spalte = (field: string, labels: Record<string, string>) => ({
    field,
    formatter: { type: 'badge', params: { labels } },
  });
  const ergaenze = async (feld: Feld, ...spalten: unknown[]) => {
    const { ergaenzeWertbedeutungen } = (await import(
      new URL('../../../../db/templates/wertbedeutungen.mjs', import.meta.url).href
    )) as { ergaenzeWertbedeutungen: (b: Buendel) => string[] };
    const bundle: Buendel = {
      pages: [{ columns: spalten }],
      recordSchemas: [{ collection: 'auftraege', fields: [feld] }],
    };
    const gefuellt = ergaenzeWertbedeutungen(bundle);
    return { gefuellt, bedeutung: bundle.recordSchemas[0]!.fields[0]!.valueMeanings };
  };
  const status = (options: string[]): Feld => ({ name: 'status', type: 'select', options });

  it('übernimmt die Beschriftung und ergänzt lesbare Werte, damit die Liste vollständig ist', async () => {
    expect(
      await ergaenze(status(['in_arbeit', 'Entwurf']), spalte('status', { in_arbeit: 'In Arbeit' }))
    ).toEqual({
      gefuellt: ['auftraege.status'],
      bedeutung: { in_arbeit: 'In Arbeit', Entwurf: 'Entwurf' },
    });
  });

  it('lässt das Feld in Ruhe, wenn Spalten sich widersprechen, ein Wert fehlt oder die Spalte fremd ist', async () => {
    const leer = { gefuellt: [], bedeutung: undefined };
    const feld = () => status(['offen', 'zu']);
    expect(
      await ergaenze(
        feld(),
        spalte('status', { offen: 'Offen', zu: 'Zu' }),
        spalte('status', { offen: 'Neu' })
      )
    ).toEqual(leer);
    expect(await ergaenze(feld(), spalte('status', { offen: 'Offen' }))).toEqual(leer);
    expect(
      await ergaenze(feld(), spalte('status', { offen: 'Offen', zu: 'Zu', bezahlt: 'Bezahlt' }))
    ).toEqual(leer);
  });

  it('überschreibt keine gepflegte Bedeutung', async () => {
    const gepflegt = { offen: 'Noch nicht begonnen' };
    expect(
      await ergaenze(
        { ...status(['offen']), valueMeanings: gepflegt },
        spalte('status', { offen: 'Offen' })
      )
    ).toEqual({ gefuellt: [], bedeutung: gepflegt });
  });
});

/**
 * Mig. 335 and 336 (ADR 0638): two pages made for the tablet lacked the setting “Für Tablet” that the
 * others carry. The calendar of the Architekturbüro had buttons of 21×32 px, the best-before check of
 * the Dorfladen “−30 %”, “−50 %” and “Abschreiben” side by side at a height of 20 px.
 */
describe.each([
  [
    MIGRATION_335,
    'Architekturbüro',
    '17be683d239aec082392dbb6b82fe3d7',
    'termine',
    'kalender',
    (c: Record<string, unknown>) => c,
  ],
  [
    MIGRATION_336,
    'Dorfladen',
    '7c7884f2c82c21dcdd1871df2f2faf75',
    'mhd-kontrolle',
    'chargen',
    (c: Record<string, unknown>) => c['options'] as Record<string, unknown>,
  ],
])('%s: „%s" fürs Tablet (ADR 0638)', (datei, name, nach333, seite, element, ort) => {
  const sql = lies(datei);

  // The fingerprint is md5(bundle::text) of the version from mig. 333 — the same on a fresh
  // installation and on the test copy.
  it('ersetzt nur die Ab-Werk-Fassung mit dem Fingerabdruck aus 333, legt keine an', () => {
    expect(sql).not.toMatch(/INSERT\s+INTO\s+app_template/i);
    expect([...sql.matchAll(/^ {3}WHERE (.*);$/gm)].map((m) => m[1])).toEqual([
      `name = '${name}' AND created_by = 'system' AND md5(bundle::text) = '${nach333}'`,
    ]);
  });

  it('ändert sonst nichts an der Vorlage aus 333', () => {
    const vorher = vorlage(lies(MIGRATION_333), name);
    const ziel = ort(
      vorher.pages.find((p) => p.slug === seite)!.elements.find((e) => e.ref_name === element)!
        .config as Record<string, unknown>
    );
    expect(ziel).not.toHaveProperty('touch');
    ziel['touch'] = true;
    expect(vorlage(sql, name)).toEqual(vorher);
  });
});

/**
 * Mig. 337 (ADR 0639): what only showed when somebody used the apps — forms that did not ask for the
 * order they book on, technical keys instead of names, a header button without its action, three trial
 * records, sample data that contradicted itself.
 */
describe('Mig. 337: die fünf Beispiel-Apps nach der Abnahme (ADR 0639)', () => {
  const sql = lies(MIGRATION_337);
  /**
   * md5(bundle::text) of the shipped state — from mig. 333, 335 (Architekturbüro) and 336 (Dorfladen);
   * the same on a fresh installation and on the test copy.
   */
  const SHIPPED_MD5: Record<(typeof VORLAGEN_333)[number], string> = {
    Dorfladen: '0a11bbb148e0796474769cc7b5dbc5cf',
    Architekturbüro: 'de5e9ca889a223d699ca1286a9ca927e',
    Dachdeckerei: '65fff5d13bec889001d2de806d502cbf',
    Elektrohandwerk: '456a98d736ddaf43e6cbcc064ad22ed6',
    'Garten- und Landschaftsbau': 'e20f48809bfce27108153b55d56a9ab8',
  };

  it('ersetzt alle fünf nur mit Fingerabdruck, legt keine an und meldet jedes Ergebnis', () => {
    expect(sql).not.toMatch(/INSERT\s+INTO\s+app_template/i);
    expect([...sql.matchAll(/^ {3}WHERE (.*);$/gm)].map((m) => m[1])).toEqual(
      Object.entries(SHIPPED_MD5).map(
        ([name, md5]) =>
          `name = '${name}' AND created_by = 'system' AND md5(bundle::text) = '${md5}'`
      )
    );
    expect(sql.match(/RAISE (NOTICE|WARNING)/g)).toHaveLength(15);
  });
});

/**
 * Mig. 338 (ADR 0640): the five carry the table that translates their content. Whether the English app then
 * does what the German one does is checked by `template-content-pg.test.ts`; here, that a German app stays
 * what it was.
 */
describe('Mig. 338: the content of the five example apps in English (ADR 0640)', () => {
  const sql = lies(MIGRATION_338);
  /** md5(bundle::text) of the shipped state from mig. 337 — on a fresh installation and on the test copy. */
  const SHIPPED_MD5: Record<(typeof VORLAGEN_333)[number], string> = {
    Dorfladen: 'ae030a2575814084606790ec5dc4290e',
    Architekturbüro: '83cde3334b32fa7c8ac45490bcd8ad89',
    Dachdeckerei: '7a284381df3dc3c9fafaec6c56e04d62',
    Elektrohandwerk: '6882b8ee0714ec4230960dbbdcabe154',
    'Garten- und Landschaftsbau': '35ca4a65f85a702699e6eb12f5cfcddd',
  };

  it('replaces all five by fingerprint only, creates none and reports every result', () => {
    expect(sql).not.toMatch(/INSERT\s+INTO\s+app_template/i);
    expect([...sql.matchAll(/^ {3}WHERE (.*);$/gm)].map((m) => m[1])).toEqual(
      Object.entries(SHIPPED_MD5).map(
        ([name, md5]) =>
          `name = '${name}' AND created_by = 'system' AND md5(bundle::text) = '${md5}'`
      )
    );
    expect(sql.match(/RAISE (NOTICE|WARNING)/g)).toHaveLength(15);
  });

  /**
   * Found while translating, and changed for a German app, too: sentences that named a button, a tab or a
   * page that is called differently, straight quotes, numbers in texts that kept the decimal point of the
   * database or could not follow the language — and the query of “Pflegetermine erzeugen” (create visits),
   * which could only fail: `make_date` does not take the `numeric` of a number field.
   */
  const CORRECTED: Record<(typeof VORLAGEN_333)[number], string[]> = {
    Dorfladen: [
      '/actions/4/config/nodes/1/query',
      '/actions/4/config/nodes/6/body',
      '/actions/5/config/nodes/1/query',
      '/pages/4/elements/0/config/options/rowActions/3/confirm/text',
      '/pages/4/elements/0/data_source/query',
      '/pages/6/elements/0/data_source/query',
    ],
    Architekturbüro: [
      '/actions/1/config/nodes/1/query',
      '/actions/1/config/nodes/7/body',
      '/pages/0/elements/2/config/formatter',
      '/pages/0/elements/2/config/suffix',
      '/pages/0/elements/2/data_source/query',
      '/pages/3/elements/3/config/metrics/3/subtitle',
      '/pages/3/elements/3/data_source/query',
      '/pages/4/elements/0/config/formatter',
      '/pages/4/elements/0/config/suffix',
      '/pages/4/elements/0/data_source/query',
      '/pages/4/elements/1/config/formatter',
      '/pages/4/elements/1/config/suffix',
    ],
    Dachdeckerei: [
      '/actions/1/config/nodes/1/query',
      '/actions/1/config/nodes/2/query',
      '/actions/1/config/nodes/3/query',
      '/actions/8/config/nodes/1/query',
      '/actions/8/config/nodes/2/query',
      '/pages/0/elements/1/data_source/query',
      '/pages/0/elements/3/data_source/query',
      '/pages/12/elements/0/data_source/query',
      '/pages/12/elements/1/data_source/query',
      '/pages/13/elements/5/data_source/query',
      '/pages/3/meta/help',
      '/reports/0/config/blocks/7/rows/0/value',
      '/reports/0/config/blocks/7/rows/1/value',
      '/reports/0/config/blocks/7/rows/2/value',
      '/stylesheets/0/source',
    ],
    Elektrohandwerk: ['/pages/0/meta/help', '/pages/2/meta/help'],
    'Garten- und Landschaftsbau': [
      '/actions/1/config/nodes/2/body',
      '/actions/3/config/nodes/1/query',
      '/pages/10/meta/help',
      '/pages/11/meta/help',
      '/pages/12/meta/help',
      '/pages/4/elements/1/config/options/emptyText',
      '/pages/4/meta/help',
      '/pages/9/meta/help',
    ],
  };
  const changes = (a: unknown, b: unknown, path = ''): string[] => {
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b ? [] : [path];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
      changes(a[key as keyof typeof a], b[key as keyof typeof b], `${path}/${key}`)
    );
  };

  it.each(VORLAGEN_333)(
    '„%s“: a German app differs from mig. 337 only where named here',
    (name) => {
      const german = (file: string) => localizeDeep(vorlage(lies(file), name), 'de');
      expect(changes(german(MIGRATION_337), german(MIGRATION_338)).sort()).toEqual(CORRECTED[name]);
    }
  );
});

/**
 * The same class of errors, checked at the source of the templates (ADR 0639), so that the next version
 * counts too. None of them was visible in the bundle, in the validation or in a picture of the page.
 */
describe('Beispiel-Apps: was erst beim Benutzen auffiel (ADR 0639)', async () => {
  const load = async <T>(file: string): Promise<T> =>
    (await import(new URL(`../../../../db/templates/${file}`, import.meta.url).href)) as T;
  const { TEMPLATES } = await load<{ TEMPLATES: { name: string; bundle: AppBundle }[] }>(
    'katalog.mjs'
  );
  const { leftoverActionIds, trialRecords } =
    await load<Record<'leftoverActionIds' | 'trialRecords', (bundle: unknown) => string[]>>(
      'bundle-checks.mjs'
    );
  const templateOf = (name: string): AppBundle => TEMPLATES.find((t) => t.name === name)!.bundle;

  type SchemaField = { name: string; required?: boolean; default?: unknown; auto?: unknown };
  /** Fields without which the server refuses a new row: required, no default, not assigned by itself. */
  const mandatory = (bundle: AppBundle, collection: unknown): string[] =>
    (
      (bundle.recordSchemas?.find((s) => s.collection === collection)?.fields ??
        []) as SchemaField[]
    )
      .filter((f) => f.required && f.default === undefined && !f.auto)
      .map((f) => f.name);

  /** Every way to create a row that does not ask for a field the server demands. */
  function createGaps(bundle: AppBundle): string[] {
    type Edit = { editable?: boolean; scope?: string; defaultValue?: unknown };
    const gaps: string[] = [];
    for (const page of bundle.pages) {
      for (const el of page.elements) {
        const config = el.config as Record<string, unknown>;
        const place = `${page.slug}/${el.ref_name ?? el.element_type}`;
        const editing = (config['options'] as { editing?: Record<string, unknown> } | undefined)
          ?.editing;
        if (el.element_type === 'table' && editing?.['addRow']) {
          const inline = (editing['addRow'] as { mode?: string }).mode === 'inline';
          const target =
            editing['targetCollection'] ??
            (el.data_source as { collection?: string } | null | undefined)?.collection;
          const columns = config['columns'] as { field: string; visible?: boolean; edit?: Edit }[];
          const asked = columns
            .filter(({ edit, visible }) =>
              edit?.editable !== true || edit.scope === 'update'
                ? false
                : edit.scope === 'preset'
                  ? !!edit.defaultValue
                  : !inline || visible !== false
            )
            .map((c) => c.field);
          for (const f of mandatory(bundle, target)) {
            if (!asked.includes(f)) gaps.push(`${place}: ${f}`);
          }
        }
        if (el.element_type === 'record-form' && Array.isArray(config['fields'])) {
          const fields = config['fields'] as (string | { name: string })[];
          // A bare name renders an input without a label and, for a choice, without its options.
          if (fields.some((f) => typeof f === 'string')) gaps.push(`${place}: Felder ohne Angaben`);
          const names = fields.map((f) => (typeof f === 'string' ? f : f.name));
          for (const f of mandatory(bundle, config['collection'])) {
            if (!names.includes(f)) gaps.push(`${place}: ${f}`);
          }
        }
      }
    }
    return gaps;
  }

  it.each(VORLAGEN_333)('„%s": jeder Weg zum Anlegen fragt nach allen Pflichtangaben', (name) => {
    expect(createGaps(templateOf(name))).toEqual(
      name === 'Architekturbüro'
        ? // Not a way to create: rules show the form only while an invoice is selected.
          ['abschlagsrechnungen/rechnung: projekt']
        : []
    );
  });

  it('die Prüfung erkennt die Lücke, mit der die Vorlagen ausgeliefert wurden', () => {
    const before = createGaps(vorlage(lies(MIGRATION_333), 'Elektrohandwerk'));
    expect(before).toContain('stundenzettel/liste: auftrag');
    expect(before).toContain('rechnungen/neu_form: Felder ohne Angaben');
  });

  /** Places in the menu that two pages share: which one comes first is then up to the database. */
  const sharedMenuPlaces = (bundle: AppBundle): string[] => {
    const seen = new Map<string, string>();
    return bundle.pages.flatMap((p) => {
      const place = `${p.parentSlug ?? ''}#${p.sortOrder ?? 0}`;
      const other = seen.get(place);
      seen.set(place, p.slug);
      return other === undefined ? [] : [`${other} = ${p.slug}`];
    });
  };
  const firstInMenu = (bundle: AppBundle): string | undefined =>
    bundle.pages
      .filter((p) => !p.parentSlug)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0]?.slug;

  it.each(VORLAGEN_333)(
    '„%s": jede Seite hat ihren eigenen Platz im Menü, und die App öffnet mit der ersten',
    (name) => {
      expect(sharedMenuPlaces(templateOf(name))).toEqual([]);
      expect(templateOf(name).application.meta?.['startPage']).toBe(firstInMenu(templateOf(name)));
    }
  );

  it('die Prüfung erkennt den doppelten Platz, mit dem das Elektrohandwerk ausgeliefert wurde', () => {
    const before = vorlage(lies(MIGRATION_333), 'Elektrohandwerk');
    expect(sharedMenuPlaces(before)).toEqual(['start = auftraege']);
    expect(before.application.meta?.['startPage']).toBe('auftraege');
  });

  /**
   * Tables whose create window or create button carries no name of its own: the platform then writes
   * “+ Neue Zeile” (new row) — the language of a table, not of the shop. An inline draft row has no
   * window, so it needs a name only for a button of its own.
   */
  const unnamedCreate = (bundle: AppBundle): string[] =>
    bundle.pages.flatMap((p) =>
      p.elements.flatMap((e) => {
        const options = e.config?.['options'] as
          | { editing?: { addRow?: Record<string, unknown> } }
          | undefined;
        const addRow = options?.editing?.addRow;
        if (!addRow) return [];
        const button = addRow['showButton'] !== false && !addRow['label'];
        const window = addRow['mode'] !== 'inline' && !addRow['title'] && !addRow['label'];
        return button || window ? [`${p.slug}/${String(e.ref_name)}`] : [];
      })
    );

  it.each(TEMPLATES.map((t) => t.name))(
    '„%s": Anlegen heißt nach der Sache, nicht „Neue Zeile"',
    (name) => {
      expect(unnamedCreate(templateOf(name))).toEqual([]);
    }
  );

  it('die Prüfung erkennt die namenlosen Fenster, mit denen der Dorfladen ausgeliefert wurde', () => {
    expect(unnamedCreate(vorlage(lies(MIGRATION_333), 'Dorfladen'))).toEqual([
      'vorbestellungen/liste',
      'artikel/liste',
      'lieferanten/liste',
    ]);
  });

  it.each(TEMPLATES.map((t) => t.name))(
    '„%s": keine Probe-Datensätze und keine Aktion per Nummer',
    (name) => {
      expect(trialRecords(templateOf(name))).toEqual([]);
      expect(leftoverActionIds(templateOf(name))).toEqual([]);
    }
  );

  it('beide Prüfungen erkennen, was in Mig. 333 stand — ein Fachwort ist kein Probewort', () => {
    expect(trialRecords(vorlage(lies(MIGRATION_333), 'Garten- und Landschaftsbau'))).toHaveLength(
      3
    );
    expect(leftoverActionIds(vorlage(lies(MIGRATION_333), 'Dachdeckerei'))).toEqual([
      expect.stringMatching(/primaryAction\.actionId = 7247$/),
    ]);
    const trials = (title: string) =>
      trialRecords({ sampleRecords: [{ collection: 'auftraege', rows: [{ titel: title }] }] });
    expect(trials('Blower-Door-Test vorbereiten')).toEqual([]);
    expect(trials('Testament-Archiv, Testo-Messgerät')).toEqual([]);
    expect(trials('Test Inhaberin')).toHaveLength(1);
    expect(trials('asdf')).toHaveLength(1);
  });

  it.each(VORLAGEN_333)('„%s": die Feinschliff-Prüfung hat nichts zu melden', (name) => {
    const { pages, recordSchemas } = templateOf(name);
    const context = {
      generation: 2,
      felder: new Map(recordSchemas?.map((s) => [s.collection, s.fields])),
      keyFields: new Map(recordSchemas?.map((s) => [s.collection, s.keyField ?? null])),
    } as Parameters<typeof collectOberflaechenHinweise>[2];
    const hints = pages.flatMap((p) =>
      collectOberflaechenHinweise(
        p.elements.map((e, id) => ({
          id,
          type: e.element_type,
          ref: e.ref_name ?? null,
          config: e.config,
          dataSource: e.data_source,
        })) as Parameters<typeof collectOberflaechenHinweise>[0],
        (p.layouts ?? {}) as Parameters<typeof collectOberflaechenHinweise>[1],
        context
      ).map((h) => `${p.slug}/${String(h.messageParams?.['element'])}: ${h.messageKey}`)
    );
    expect(hints).toEqual(
      name === 'Architekturbüro'
        ? // The record of who got which plan: a wrong entry is deleted and made anew, never rewritten.
          ['planliste/versand: problems.surfaceDeleteOnlyRowAction']
        : []
    );
  });

  /** Lists without an order of their own — an ORDER BY inside brackets sorts a subquery, not the list. */
  const unordered = (bundle: AppBundle): string[] =>
    bundle.pages.flatMap((p) =>
      p.elements
        .filter((e) => {
          const source = e.data_source as Record<string, unknown> | null | undefined;
          const options = e.config?.['options'] as { initialSort?: unknown } | undefined;
          if (e.element_type !== 'table' || !source || options?.initialSort) return false;
          if (source['type'] === 'record') return !source['orderBy'];
          let query = String(source['query'] ?? '');
          while (/\([^()]*\)/.test(query)) query = query.replace(/\([^()]*\)/g, '');
          return !/\bORDER\s+BY\b/i.test(query);
        })
        .map((e) => `${p.slug}/${e.ref_name}`)
    );

  // Without an order the server sorts by the last change: whoever corrects a row finds it at the top.
  it.each(VORLAGEN_333)('„%s": jede Liste nennt ihre Reihenfolge', (name) => {
    expect(unordered(vorlage(lies(MIGRATION_333), name)).length).toBeGreaterThan(1);
    // The bookings of the day: here the one just made belongs at the top.
    expect(unordered(templateOf(name))).toEqual(
      name === 'Dachdeckerei' ? ['baustelle/heute_zeiten'] : []
    );
  });
});

/**
 * Whoever opens an example app reads the numbers first: order 086 before 085, or a payment dated before
 * its invoice, looks like a broken product. Numbers a table assigns itself follow the rows (ADR 0639).
 */
describe('Beispiel-Apps: Nummern und Zahlungen folgen dem Datum (ADR 0639)', async () => {
  const { TEMPLATES } = (await import(
    new URL('../../../../db/templates/katalog.mjs', import.meta.url).href
  )) as { TEMPLATES: { name: string; bundle: AppBundle }[] };
  const rows = (bundle: AppBundle, collection: string) =>
    bundle.sampleRecords!.find((s) => s.collection === collection)!.rows;
  /** Places where the date goes back although the number goes on. */
  const setbacks = (bundle: AppBundle, collection: string, number: string, date: string) => {
    const days = rows(bundle, collection)
      .map((r, i) => ({ number: String(r[number] ?? i).padStart(12, '0'), day: tag(r[date]) }))
      .filter((r) => r.day !== undefined)
      .sort((a, b) => (a.number < b.number ? -1 : 1));
    expect(days.length, `${collection}.${date}`).toBeGreaterThan(3);
    return days.filter((r, i) => i > 0 && r.day! < days[i - 1]!.day!).length;
  };

  it.each([
    ['Garten- und Landschaftsbau', 'angebote', 'nummer', 'datum'],
    ['Garten- und Landschaftsbau', 'auftraege', 'nummer', 'beginn'],
    ['Garten- und Landschaftsbau', 'rechnungen', 'nummer', 'rechnungsdatum'],
    ['Elektrohandwerk', 'auftraege', 'auftragsnummer', 'termin'],
    ['Elektrohandwerk', 'rechnungen', 'nummer', 'datum'],
    ['Dachdeckerei', 'auftraege', 'auftrag_nr', 'eingang_am'],
    ['Dachdeckerei', 'rechnungen', 'rechnung_nr', 'rechnungsdatum'],
    ['Architekturbüro', 'rechnungen', 'rechnungs_nr', 'datum'],
  ])('%s: %s.%s steigt mit %s', (name, collection, number, date) => {
    const bundle = TEMPLATES.find((t) => t.name === name)!.bundle;
    expect(setbacks(bundle, collection, number, date)).toBe(0);
  });

  it('die Prüfung erkennt die Sprünge der ersten Fassung', () => {
    const before = vorlage(lies(MIGRATION_333), 'Dachdeckerei');
    expect(setbacks(before, 'auftraege', 'auftrag_nr', 'eingang_am')).toBeGreaterThan(5);
  });

  it.each([
    ['Garten- und Landschaftsbau', 'rechnungsdatum'],
    ['Elektrohandwerk', 'datum'],
    ['Dachdeckerei', 'rechnungsdatum'],
    ['Architekturbüro', 'datum'],
  ])('%s: jede Zahlung liegt zwischen Rechnung und heute', (name, date) => {
    const bundle = TEMPLATES.find((t) => t.name === name)!.bundle;
    const paid = rows(bundle, 'rechnungen').filter((r) => tag(r['bezahlt_am']) !== undefined);
    expect(paid.length).toBeGreaterThan(1);
    for (const r of paid) {
      expect(tag(r['bezahlt_am']), JSON.stringify(r)).toBeGreaterThanOrEqual(tag(r[date])!);
      expect(tag(r['bezahlt_am']), JSON.stringify(r)).toBeLessThanOrEqual(0);
    }
  });
});

describe('Beispiel-Apps: was man am Tablet bedient, ist fingergroß (ADR 0638)', async () => {
  const quelle = new URL('../../../../db/templates/katalog.mjs', import.meta.url).href;
  const { TEMPLATES } = (await import(quelle)) as {
    TEMPLATES: { name: string; bundle: Pick<AppBundle, 'pages'> }[];
  };
  /** Pages for the desk: here compact rows count for more than finger size. */
  const AM_SCHREIBTISCH: Record<string, string[]> = {
    Architekturbüro: [
      'projekte/lph_honorar',
      'abschlagsrechnungen/abrechenbar',
      'abschlagsrechnungen/liste',
    ],
  };
  // The apps are made for the tablet on site; the source is checked, so that the next version counts too.
  it.each(VORLAGEN_333)('„%s": Kalender und Tabellen mit Knöpfen in der Zeile', (name) => {
    const zuKlein = TEMPLATES.find((t) => t.name === name)!.bundle.pages.flatMap((p) =>
      p.elements
        .filter((e) => {
          if (e.element_type === 'calendar') return e.config?.['touch'] !== true;
          const o = e.config?.['options'] as
            | { touch?: boolean; cards?: boolean; rowActions?: unknown[] }
            | undefined;
          return (
            e.element_type === 'table' &&
            (o?.rowActions?.length ?? 0) > 0 &&
            o?.touch !== true &&
            o?.cards !== true
          );
        })
        .map((e) => `${p.slug}/${e.ref_name ?? e.element_type}`)
    );
    expect(zuKlein).toEqual(AM_SCHREIBTISCH[name] ?? []);
  });
});
