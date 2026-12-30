import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { templateShareSchema, type AppBundle, type TemplateBundle } from '@morfira/zod-schemas';
import { localizeTemplateData } from '@morfira/builder-shared';
import type { AppError } from '../middleware/error-handler.js';
import { droppedSampleValues } from '../services/beispieldaten.js';
import {
  buildTemplateShare,
  computeBundleChecksum,
  kanonischePruefsumme,
  readTemplateFile,
  unknownSettings,
  versionRelation,
} from '../services/template-share.js';

/**
 * The template file (N6, ADR 0043) and what ADR 0638 added: it names the Morfira version that wrote it,
 * and reading it says what this version makes of it. Two mistakes these cases hold down:
 *
 * - The checksum was computed **after** the schema had dropped what it does not know. An intact file
 *   from a newer version therefore counted as “damaged”, and nobody learned the real reason.
 * - Settings and values that do not fit disappeared in silence.
 */
const HIER = 'v0.9.0';
const NEUER = 'v0.10.0';

const bundle = (): TemplateBundle =>
  ({
    morfiraExport: 1,
    application: { slug: 'a', name: 'A' },
    recordSchemas: [
      {
        collection: 'auftraege',
        fields: [
          { name: 'nr', type: 'text' },
          { name: 'status', type: 'text' },
        ],
      },
    ],
    pages: [],
  }) as TemplateBundle;

/** A file as it arrives: written, then through JSON. `b` replaces the bundle, the checksum follows it. */
function datei(b: unknown = bundle(), version: string | null = HIER): Record<string, unknown> {
  const share = buildTemplateShare(
    { name: 'T', description: null, category: 'crm' },
    b as TemplateBundle,
    version ?? 'x'
  );
  const roh = JSON.parse(JSON.stringify(share)) as Record<string, unknown>;
  if (version === null) delete roh['morfiraVersion'];
  return roh;
}

const fehler = (fn: () => unknown): AppError => {
  try {
    fn();
  } catch (err) {
    return err as AppError;
  }
  throw new Error('kein Fehler geworfen');
};

describe('Vorlagen-Datei schreiben und lesen (N6)', () => {
  it('checksum is stable regardless of object key order', () => {
    const b1 = { morfiraExport: 1, application: { slug: 'a', name: 'A' }, pages: [] } as AppBundle;
    const b2 = { pages: [], application: { name: 'A', slug: 'a' }, morfiraExport: 1 } as AppBundle;
    expect(computeBundleChecksum(b1)).toBe(computeBundleChecksum(b2));
  });

  it('nennt die Version, die sie geschrieben hat, und liest sich unverändert zurück', () => {
    const roh = datei();
    expect(roh).toMatchObject({ morfiraTemplate: 1, morfiraVersion: HIER, name: 'T' });
    const gelesen = readTemplateFile(roh, HIER);
    expect(gelesen.share.bundle).toEqual(bundle());
    expect(gelesen.version).toEqual({ file: HIER, here: HIER, relation: 'same' });
    expect(gelesen.unknownSettings).toEqual([]);
  });

  it('checksum is SHA-256 over the canonical bundle, as files already shared carry it', () => {
    const kanonisch = '{"application":{"name":"A","slug":"a"},"morfiraExport":1,"pages":[]}';
    const alt = {
      morfiraTemplate: 1,
      name: 'T',
      category: 'general',
      checksum: createHash('sha256').update(kanonisch).digest('hex'),
      bundle: { morfiraExport: 1, application: { slug: 'a', name: 'A' }, pages: [] },
    };
    // A file from before ADR 0638 names no version — it is read as before.
    expect(readTemplateFile(alt, NEUER).version).toEqual({
      file: null,
      here: NEUER,
      relation: 'unknown',
    });
  });

  it('v0.9.0 liest die Datei trotz der neuen Angabe: Sie steht in der Hülle, nicht im Bündel', () => {
    // v0.9.0 does not know `morfiraVersion` and computes the checksum over the parsed bundle.
    const gelesen = templateShareSchema.omit({ morfiraVersion: true }).parse(datei());
    expect(gelesen).not.toHaveProperty('morfiraVersion');
    expect(computeBundleChecksum(gelesen.bundle)).toBe(gelesen.checksum);
  });

  it('eine beschädigte oder veränderte Datei fällt auf, auch wenn sie neuer ist', () => {
    for (const version of [HIER, NEUER]) {
      const roh = datei(bundle(), version);
      (roh['bundle'] as { application: unknown }).application = { slug: 'x', name: 'X' };
      expect(fehler(() => readTemplateFile(roh, HIER))).toMatchObject({
        statusCode: 422,
        messageKey: 'serverErrors.ops.templateFileDamaged',
      });
    }
  });

  it('was keine Vorlagen-Datei ist, wird so benannt — auch der Export einer App', () => {
    for (const roh of [undefined, null, 'x', [], {}, bundle(), { ...datei(), bundle: 'x' }]) {
      expect(fehler(() => readTemplateFile(roh, HIER))).toMatchObject({
        statusCode: 422,
        messageKey: 'serverErrors.ops.templateFileUnknown',
      });
    }
  });
});

describe('Version der Datei (ADR 0638)', () => {
  it.each([
    ['v0.9.0', 'v0.9.0', 'same'],
    ['0.9.0', 'v0.9.0', 'same'],
    ['v0.10.0', 'v0.9.0', 'newer'],
    ['v0.9.0', 'v0.10.0', 'older'],
    ['v1.0', 'v0.9.0', 'newer'],
    // Between two releases `git describe` counts the commits since the tag.
    ['v0.9.0-12-gabc1234', 'v0.9.0', 'newer'],
    ['v0.9.0', 'v0.9.0-12-gabc1234', 'older'],
    ['v0.9.0-3-gabc1234', 'v0.9.0-12-gdef5678', 'older'],
    // No order: a development state, a bare commit (also one made only of digits), no statement.
    ['dev', 'v0.9.0', 'unknown'],
    ['dev', 'dev', 'unknown'],
    ['8f48f2ea', 'v0.9.0', 'unknown'],
    ['12345678', 'v0.9.0', 'unknown'],
    ['8f48f2ea', '8f48f2ea', 'same'],
    [null, 'v0.9.0', 'unknown'],
    // `upgrade.sh` writes this word when git is missing: equal words are not an equal version.
    ['unbekannt', 'unbekannt', 'unknown'],
    // The numbers alone do not decide: a pre-release against its release, two branches from one tag.
    ['v1.0.0-rc.1', 'v1.0.0', 'unknown'],
    ['v1.0.0-rc.1-5-gabc1234', 'v1.0.0', 'unknown'],
    ['v1.0.0-rc.1', 'v1.0.0-rc.1', 'same'],
    ['v1.0.0-rc.1-5-gabc1234', 'v1.0.0-rc.1', 'newer'],
    ['v0.9.0-12-gabc1234', 'v0.9.0-12-gdef5678', 'unknown'],
  ] as const)('%s gegen %s: %s', (file, here, relation) => {
    expect(versionRelation(file, here)).toBe(relation);
  });

  it('eine heile Datei aus einer neueren Version ist nicht beschädigt — sie nennt, was hier fehlt', () => {
    const neu = structuredClone(bundle()) as unknown as {
      kuenftig?: unknown;
      recordSchemas: { neueRegel?: unknown; fields: Record<string, unknown>[] }[];
    };
    neu.kuenftig = { a: 1 };
    neu.recordSchemas[0]!.neueRegel = true;
    for (const f of neu.recordSchemas[0]!.fields) f['genauigkeit'] = 2;
    const gelesen = readTemplateFile(datei(neu, NEUER), HIER);
    expect(gelesen.version.relation).toBe('newer');
    expect(gelesen.unknownSettings).toEqual([
      { path: 'recordSchemas.fields.genauigkeit', count: 2, example: 'auftraege › nr' },
      { path: 'recordSchemas.neueRegel', count: 1, example: 'auftraege' },
      { path: 'kuenftig', count: 1 },
    ]);
    // What the library stores is the bundle this version understands.
    expect(gelesen.share.bundle).toEqual(bundle());
  });

  it('kann diese Version die Datei nicht lesen, steht der Grund da: erst aktualisieren', () => {
    const neu = structuredClone(bundle()) as unknown as {
      recordSchemas: { fields: Record<string, unknown>[] }[];
    };
    neu.recordSchemas[0]!.fields[1]!['type'] = 'sternebewertung';
    const err = fehler(() => readTemplateFile(datei(neu, NEUER), HIER));
    expect(err).toMatchObject({
      statusCode: 422,
      messageKey: 'serverErrors.ops.templateFileNewer',
      messageParams: { file: NEUER, here: HIER, place: 'bundle.recordSchemas.0.fields.1.type' },
    });
    // The same file without a newer version is simply invalid — no advice to update that would not help.
    for (const version of [HIER, null]) {
      expect(fehler(() => readTemplateFile(datei(neu, version), HIER))).toMatchObject({
        statusCode: 422,
        messageKey: 'serverErrors.ops.templateFileInvalid',
        messageParams: { place: 'bundle.recordSchemas.0.fields.1.type' },
      });
    }
  });

  it('freies JSON (Baustein-Optionen, Beispielzeilen) gilt nie als unbekannt', () => {
    const roh = { pages: [{ slug: 'p', elements: [{ config: { a: { b: [1, { c: null }] } } }] }] };
    expect(unknownSettings(roh, structuredClone(roh))).toEqual([]);
  });
});

/**
 * Every shipped template, as a file: shared, read and checked in both languages. A setting the schema
 * does not know or a sample value its own table rejects would otherwise reach the people who download
 * it — and until ADR 0638 nobody would have noticed.
 */
const TEMPLATE_DIR = resolve(import.meta.dirname, '../../../../db/templates');
const katalog = (await import(resolve(TEMPLATE_DIR, 'katalog.mjs'))) as {
  TEMPLATES: { name: string; slug: string }[];
};
const { shippedBundle } = (await import(resolve(TEMPLATE_DIR, 'shipped.mjs'))) as {
  shippedBundle: (slug: string) => TemplateBundle;
};

describe.each(katalog.TEMPLATES.map((t) => [t.name, t] as const))(
  'ausgelieferte Vorlage „%s“ als Datei',
  (_name, t) => {
    const ausgeliefert = shippedBundle(t.slug);

    it('verliert beim Lesen nichts: gleiches Bündel, keine unbekannte Einstellung', () => {
      const gelesen = readTemplateFile(datei(ausgeliefert), HIER);
      expect(gelesen.unknownSettings).toEqual([]);
      expect(kanonischePruefsumme(gelesen.share.bundle)).toBe(
        kanonischePruefsumme(JSON.parse(JSON.stringify(ausgeliefert)))
      );
    });

    it.each(['de', 'en'])(
      'bringt nur Beispielwerte mit, die ihre Tabelle annimmt (%s)',
      (sprache) => {
        const app = localizeTemplateData(ausgeliefert, sprache, 'de') as AppBundle;
        expect(droppedSampleValues(app, '2026-12-22')).toEqual([]);
      }
    );
  }
);
