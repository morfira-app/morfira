import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { appBundleSchema, pruefFallSchema } from '@morfira/zod-schemas';

const WURZEL = resolve(import.meta.dirname, '../../../..');
const GENERATOR = join(WURZEL, 'scripts/pruefstand-datenfragen.mjs');
const { erzeuge, alsText, trifft } = await import(GENERATOR);

interface Satz {
  collection: string;
  keyField: string;
  zeilen: Array<Record<string, unknown>>;
}
interface Antwort {
  art: 'antwort';
  zahl?: number;
  toleranz?: number;
  enthaelt?: string[];
  fallen?: number[];
  unbeantwortbar?: boolean;
  gold_sql?: string;
}

const { dateien, faelle } = erzeuge() as {
  dateien: Record<string, unknown>;
  faelle: Array<{
    id: string;
    ziel?: string;
    ausgangslage: { buendel: string; datensaetze: string };
    erwartung: Array<{ art: string }>;
    deckt: string[];
  }>;
};
const antwortVon = (f: (typeof faelle)[number]) =>
  f.erwartung.find((e) => e.art === 'antwort') as Antwort;

/**
 * ADR 0243 — the data questions come from **one** source, the generator. Whoever changes a case by
 * hand changes it around the generator; the next time it is generated the change would be silently gone — or
 * worse, the target number no longer matched the data. This guard holds both together.
 */
describe('Die Datenfragen stimmen mit ihrem Generator überein', () => {
  it.each(Object.keys(dateien))('%s ist erzeugt und unverändert', (pfad) => {
    const datei = join(WURZEL, pfad);
    expect(
      existsSync(datei),
      `${pfad} fehlt — node scripts/pruefstand-datenfragen.mjs --schreiben`
    ).toBe(true);
    expect(
      readFileSync(datei, 'utf8'),
      `${pfad} weicht ab — am Generator ändern, dann neu erzeugen`
    ).toBe(alsText(dateien[pfad]));
  });

  it('erzeugt 33 Fälle: 20 Fachfragen, 3 unbeantwortbare, 4 Filme-Fragen, 6 an den Anwender', () => {
    const anzahl = (p: RegExp) => faelle.filter((f) => p.test(f.id)).length;
    expect(anzahl(/^D\d\d$/)).toBe(20);
    expect(anzahl(/^DU\d$/)).toBe(3);
    expect(anzahl(/^DF\d$/)).toBe(4);
    expect(anzahl(/^DA\d$/)).toBe(6);
    expect(faelle.filter((f) => f.ziel === 'anwender').map((f) => f.id)).toEqual([
      'DA1',
      'DA2',
      'DA3',
      'DA4',
      'DA5',
      'DA6',
    ]);
  });

  it('die Gruppenfragen verlangen, dass gruppiert wurde, und stellen eine Falle (ADR 0429)', () => {
    for (const id of ['DA5', 'DA6']) {
      const f = faelle.find((x) => x.id === id)!;
      expect(f.erwartung).toContainEqual({ art: 'aufruf', name: 'query_view', mit: 'groups' });
      const a = f.erwartung[0] as { enthaelt?: string[]; nicht_enthaelt?: string[] };
      expect(a.enthaelt).toHaveLength(1);
      expect(a.nicht_enthaelt).toHaveLength(1);
      expect(a.nicht_enthaelt![0]).not.toBe(a.enthaelt![0]);
    }
  });

  it('jeder Fall entspricht dem Schema und nennt seinen Hebel', () => {
    for (const f of faelle) {
      expect(pruefFallSchema.safeParse(f).success, f.id).toBe(true);
      expect(f.deckt.length, `${f.id}: deckt fehlt — ohne Hebel keine Auswertung`).toBeGreaterThan(
        0
      );
    }
  });
});

/**
 * The target numbers are only as good as their distinguishability: a trap that coincides with the
 * target number measures nothing, and a target number 0 matches every answer that says “keine” (none).
 */
describe('Die Soll-Werte sind prüfbar', () => {
  it('jede beantwortbare Frage trägt eine Gold-SQL — die zweite, unabhängige Quelle', () => {
    for (const f of faelle) {
      const a = antwortVon(f);
      if (!a.unbeantwortbar) expect(a.gold_sql, f.id).toBeTruthy();
    }
  });

  it('keine Falle fällt mit der Soll-Zahl zusammen, keine Soll-Zahl ist 0', () => {
    for (const f of faelle) {
      const a = antwortVon(f);
      if (a.zahl === undefined) continue;
      expect(a.zahl, f.id).not.toBe(0);
      for (const falle of a.fallen ?? []) {
        expect(trifft(falle, a.zahl, a.toleranz), `${f.id}: Falle ${falle}`).toBe(false);
      }
    }
  });

  it('keine Frage nennt einen relativen Zeitraum — die Soll-Zahl veraltete sonst', () => {
    for (const f of faelle) {
      expect((f as unknown as { aufgabe: string }).aufgabe, f.id).not.toMatch(
        /\b(heute|gestern|letzte[nrm]?|diese[nrm]?|vorige[nrm]?|aktuell)\b/i
      );
    }
  });
});

/**
 * The starting situation must be loadable the way the test bench loads it — through the application's
 * import path, with foreign keys. A reference to a missing key would abort the import of the
 * throwaway app; that would only show on the instance, after the first model call.
 */
describe('Die Ausgangslage „Elektro Sommer" ist in sich stimmig', () => {
  const buendel = appBundleSchema.parse(dateien['pruefstand/buendel/elektro-sommer.json']);
  const saetze = dateien['pruefstand/daten/elektro-sommer.json'] as Satz[];
  const schemaVon = (c: string) => buendel.recordSchemas?.find((s) => s.collection === c);

  it('das Bündel entspricht dem Export-Schema', () => {
    expect(buendel.application.meta?.['description']).toBeTruthy();
    expect(buendel.savedQueries?.map((q) => q.name)).toEqual(['umsatz_monat']);
  });

  it('jede Zeile passt zu ihrem Collection-Schema', () => {
    for (const satz of saetze) {
      const schema = schemaVon(satz.collection);
      expect(schema, satz.collection).toBeDefined();
      const felder = new Map(schema!.fields.map((f) => [f.name, f]));
      expect(satz.keyField).toBe(schema!.keyField);
      for (const zeile of satz.zeilen) {
        for (const [name, wert] of Object.entries(zeile)) {
          const feld = felder.get(name);
          expect(feld, `${satz.collection}.${name}`).toBeDefined();
          if (feld!.type === 'select')
            expect(feld!.options, `${satz.collection}.${name}`).toContain(wert);
          if (feld!.type === 'number')
            expect(typeof wert, `${satz.collection}.${name}`).toBe('number');
          if (feld!.type === 'date')
            expect(wert, `${satz.collection}.${name}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
        for (const f of schema!.fields.filter((x) => x.required)) {
          expect(zeile[f.name], `${satz.collection}.${f.name} ist Pflicht`).toBeDefined();
        }
      }
    }
  });

  it('jeder Verweis zeigt auf einen Schlüssel, der vorher geladen wird', () => {
    const geladen = new Map<string, Set<unknown>>();
    for (const satz of saetze) {
      const schema = schemaVon(satz.collection)!;
      for (const f of schema.fields.filter((x) => x.type === 'reference')) {
        const ziel = geladen.get(f.reference!.collection);
        expect(
          ziel,
          `${satz.collection}.${f.name}: ${f.reference!.collection} kommt später`
        ).toBeDefined();
        for (const zeile of satz.zeilen) {
          if (zeile[f.name] !== undefined)
            expect(
              ziel!.has(zeile[f.name]),
              `${satz.collection}.${f.name}=${String(zeile[f.name])}`
            ).toBe(true);
        }
      }
      const schluessel = satz.zeilen.map((z) => z[satz.keyField]);
      expect(new Set(schluessel).size, `${satz.collection}: doppelte Schlüssel`).toBe(
        schluessel.length
      );
      geladen.set(satz.collection, new Set(schluessel));
    }
  });

  it('nichts liegt nach dem Stichtag 2026-09-30', () => {
    for (const satz of saetze) {
      for (const zeile of satz.zeilen) {
        for (const k of ['beginn', 'ende', 'datum', 'bezahlt_am']) {
          if (typeof zeile[k] === 'string' && satz.collection !== 'kunden') {
            expect(zeile[k] as string, `${satz.collection}.${k}`).not.toMatch(/^2026-1\d|^2027/);
          }
        }
      }
    }
  });

  it('die Fälle verweisen auf diese Dateien', () => {
    const fallDir = join(WURZEL, 'pruefstand/faelle');
    for (const f of faelle) {
      expect(existsSync(resolve(fallDir, f.ausgangslage.buendel)), f.id).toBe(true);
      expect(
        existsSync(resolve(dirname(join(fallDir, 'x')), f.ausgangslage.datensaetze)),
        f.id
      ).toBe(true);
    }
  });
});

/** Schema rules of the case format that the data questions need first. */
describe('Das Fall-Schema kennt Datenfragen', () => {
  const basis = {
    id: 'X1',
    titel: 't',
    ausgangslage: { buendel: '../buendel/x.json' },
    aufgabe: 'Wie viele?',
  };

  it('lehnt eine Antwort-Erwartung ab, die nichts prüft', () => {
    expect(pruefFallSchema.safeParse({ ...basis, erwartung: [{ art: 'antwort' }] }).success).toBe(
      false
    );
    expect(
      pruefFallSchema.safeParse({ ...basis, erwartung: [{ art: 'antwort', zahl: 3 }] }).success
    ).toBe(true);
  });

  it('erlaubt dem Anwender-Assistenten keine Bau-Erwartungen', () => {
    const bau = { art: 'element', wo: { ref_name: 'tabelle' } };
    expect(
      pruefFallSchema.safeParse({ ...basis, ziel: 'anwender', erwartung: [bau] }).success
    ).toBe(false);
    expect(pruefFallSchema.safeParse({ ...basis, erwartung: [bau] }).success).toBe(true);
  });
});

/**
 * A guard is only armed once its trigger reaches it: the cases, data and scripts live
 * outside `apps/backend`. Without them in the Turbo inputs the backend test runs from the cache on a
 * pure case change — green, without having looked.
 */
describe('Die Prüfstand-Dateien sind Eingaben des Backend-Tests', () => {
  it('turbo.json führt pruefstand/** und die Prüfstand-Skripte', () => {
    const turbo = JSON.parse(readFileSync(join(WURZEL, 'turbo.json'), 'utf8')) as {
      tasks?: Record<string, { inputs?: string[] }>;
    };
    const eingaben = turbo.tasks?.['@morfira/backend#test']?.inputs ?? [];
    expect(eingaben).toContain('../../pruefstand/**');
    expect(eingaben).toContain('../../scripts/pruefstand*.mjs');
  });
});

/**
 * ADR 0245 — the “gepflegt” (curated) variant measures what curated meaning achieves. It is only useful for that
 * if it differs from the base form **solely** in meaning and explains every abbreviation.
 */
describe('Die Variante „gepflegt" unterscheidet sich nur in der Bedeutung', () => {
  const grund = appBundleSchema.parse(dateien['pruefstand/buendel/elektro-sommer.json']);
  const gepflegt = appBundleSchema.parse(
    dateien['pruefstand/buendel/elektro-sommer-gepflegt.json']
  );
  const BEDEUTUNG = ['description', 'synonyms', 'valueMeanings', 'unit', 'sensitivity'];
  const ohne = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).filter(([k]) => !BEDEUTUNG.includes(k)));

  it('gleiche Struktur, gleiche Seiten, gleiche Beschreibung der App', () => {
    expect(gepflegt.pages).toEqual(grund.pages);
    expect(gepflegt.savedQueries).toEqual(grund.savedQueries);
    expect(gepflegt.application.meta).toEqual(grund.application.meta);
    expect(
      gepflegt.recordSchemas?.map((s) => ({ ...ohne(s), fields: s.fields.map(ohne) }))
    ).toEqual(grund.recordSchemas?.map((s) => ({ ...ohne(s), fields: s.fields.map(ohne) })));
  });

  it('jeder Auswahlwert hat eine Bedeutung', () => {
    for (const s of gepflegt.recordSchemas ?? []) {
      for (const f of s.fields.filter((x) => x.type === 'select' && x.options)) {
        if (['art', 'rolle'].includes(f.name)) continue; // plain-text values need no explanation
        for (const o of f.options ?? []) {
          expect(f.valueMeanings?.[o], `${s.collection}.${f.name}=${o}`).toBeTruthy();
        }
      }
    }
  });
});

/**
 * ADR 0246 — the “vorgeschlagen” (suggested) variants (`…-vorgeschlagen.json` from the default model,
 * `…-vorgeschlagen-<modell>.json` with `--modell`) are not created in the generator, but from real
 * AI suggestions (`scripts/pruefstand-vorschlag.mjs`). The same condition applies to each as to
 * “gepflegt”: it differs from the base form only in meaning.
 */
describe('Die Varianten „vorgeschlagen" unterscheiden sich nur in der Bedeutung', () => {
  const ordner = join(WURZEL, 'pruefstand/buendel');
  const varianten = readdirSync(ordner).filter((n) =>
    /^elektro-sommer-vorgeschlagen(-[\w.-]+)?\.json$/.test(n)
  );
  const BEDEUTUNG = ['description', 'synonyms', 'valueMeanings', 'unit', 'sensitivity'];
  const ohne = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).filter(([k]) => !BEDEUTUNG.includes(k)));

  it('liegen vor (Spike V2 misst mit ihnen)', () => {
    expect(varianten).toContain('elektro-sommer-vorgeschlagen.json');
  });

  it.each(varianten)('%s: gleiche Struktur, Seiten, Abfragen und App-Beschreibung', (name) => {
    const grund = appBundleSchema.parse(dateien['pruefstand/buendel/elektro-sommer.json']);
    const v = appBundleSchema.parse(JSON.parse(readFileSync(join(ordner, name), 'utf8')));
    expect(v.pages).toEqual(grund.pages);
    expect(v.savedQueries).toEqual(grund.savedQueries);
    expect(v.application.meta).toEqual(grund.application.meta);
    expect(v.recordSchemas?.map((s) => ({ ...ohne(s), fields: s.fields.map(ohne) }))).toEqual(
      grund.recordSchemas?.map((s) => ({ ...ohne(s), fields: s.fields.map(ohne) }))
    );
  });
});
