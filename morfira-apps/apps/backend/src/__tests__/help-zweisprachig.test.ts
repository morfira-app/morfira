import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { HELP_LANGUAGES } from '@morfira/zod-schemas';

/**
 * Guard: the builder help in two languages (Mehrsprachigkeit AP6, ADR 0060).
 *
 * The specs `db/help-content/*.ts` are German; the translation lies next to them in
 * `db/help-content/i18n/<module>.json` and is laid over by `applyHelpOverlay` — in the generator and
 * here. German goes to `docs/help/<category>/`, English to `docs/help/en/<category>/`.
 *
 * Translate with `pnpm tsx db/help-texte.ts extract <dir>` → `<dir>/help-en.json` → `… merge <dir>`,
 * then `pnpm help:generate --lang=en`.
 */

const REPO = resolve(import.meta.dirname, '../../../..');
const HELP_DIR = join(REPO, 'docs/help');
const HELP_EN = join(HELP_DIR, 'en');

// db/ lies outside the package: loaded at runtime, not imported (check:imports).
interface HelpSpecLike {
  [k: string]: unknown;
  params?: Array<Record<string, unknown>>;
}
type Overlay = Record<string, { de: string; en: string }>;
interface Applied {
  spec: HelpSpecLike | null;
  missing: string[];
  refused: Array<{ key: string; reason: string }>;
}
interface Built {
  files: Map<string, string>;
  untranslated: string[];
  refused: Array<{ key: string; reason: string }>;
  missingSchemaTexts: Map<string, string[]>;
}
type SchemaRow = {
  scope: string;
  field_key: string;
  sort_order: number;
  definition: Record<string, unknown>;
};

const i18n = (await import(resolve(REPO, 'db/help-content/i18n.ts'))) as {
  HELP_MODULES: Record<string, string>;
  OVERLAY_DIR: string;
  readHelpOverlay: (module: string) => Overlay;
  specTexts: (
    category: string,
    typeKey: string,
    spec: HelpSpecLike
  ) => Array<{ key: string; pointer: string; value: string }>;
  applyHelpOverlay: (
    category: string,
    typeKey: string,
    spec: HelpSpecLike,
    overlay: Overlay
  ) => Applied;
  helpTokenSignature: (text: string) => { tokens: string[]; codeSpans: string[]; fences: number };
};
const build = (await import(resolve(REPO, 'db/help-content/build.ts'))) as {
  HELP_SPEC_CATEGORIES: Array<[string, string, Record<string, HelpSpecLike>]>;
  GERMAN_TEXTS: unknown;
  schemaTextSource: (lang: string) => Promise<unknown>;
  buildHelpLanguage: (
    lang: string,
    rows: SchemaRow[],
    texts: unknown,
    overlays: (module: string) => Overlay
  ) => Built;
};
const render = (await import(resolve(REPO, 'db/help-content/render.ts'))) as {
  HELP_LANGS: readonly string[];
  RENDER_PHRASES: Record<string, Record<string, unknown>>;
  renderHelpDoc: (typeKey: string, spec: HelpSpecLike, lang?: string) => string;
};

const EN_TEXTS = await build.schemaTextSource('en');

/** Every `.md` below `dir`, relative, without the `en/` tree when reading the German root. */
function mdFiles(dir: string, skip: string[] = []): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) {
        if (!skip.includes(relative(dir, p))) walk(p);
      } else if (name.endsWith('.md')) out.push(relative(dir, p));
    }
  };
  walk(dir);
  return out.sort();
}

/** The element rows of the committed schema export, in the generator's order. */
function schemaRows(): SchemaRow[] {
  const exp = JSON.parse(
    readFileSync(join(REPO, 'db/schema-export/config-schema.json'), 'utf8')
  ) as { fields: SchemaRow[] };
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return exp.fields
    .filter((f) => f.scope.startsWith('element.'))
    .sort(
      (a, b) =>
        cmp(a.scope, b.scope) || a.sort_order - b.sort_order || cmp(a.field_key, b.field_key)
    );
}

const allTexts = () =>
  build.HELP_SPEC_CATEGORIES.flatMap(([category, module, specs]) =>
    Object.entries(specs).flatMap(([typeKey, spec]) =>
      i18n.specTexts(category, typeKey, spec).map((t) => ({ ...t, module }))
    )
  );

/** A complete overlay with a visible marker — proves the pipeline without a real translation. */
function markerOverlays(): (module: string) => Overlay {
  const byModule: Record<string, Overlay> = {};
  for (const t of allTexts()) {
    (byModule[t.module] ??= {})[t.key] = { de: t.value, en: `⟦${t.value}⟧` };
  }
  return (module) => byModule[module] ?? {};
}

describe('Hilfe zweisprachig — Gerüst', () => {
  it('db/ kennt dieselben Sprachen wie @morfira/zod-schemas und Mig. 318', () => {
    expect([...render.HELP_LANGS]).toEqual([...HELP_LANGUAGES]);
    expect(Object.keys(render.RENDER_PHRASES).sort()).toEqual([...HELP_LANGUAGES].sort());
    const mig = readFileSync(join(REPO, 'db/migrations/318_hilfe_zweisprachig.sql'), 'utf8');
    for (const l of HELP_LANGUAGES) expect(mig).toContain(`'${l}'`);
  });

  it('jedes Spec-Modul hat eine Overlay-Datei, und jede Overlay-Datei ein Modul', () => {
    const files = readdirSync(i18n.OVERLAY_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -'.json'.length))
      .sort();
    expect(files).toEqual(Object.keys(i18n.HELP_MODULES).sort());
    expect(build.HELP_SPEC_CATEGORIES.map(([, m]) => m).sort()).toEqual(files);
  });

  it('specTexts erfasst jeden Text einer Spec — ein neues Feld entginge sonst der Übersetzung', () => {
    // Every string leaf except the code of a parameter (key, default).
    const leaves = (v: unknown, ptr: string, out: string[]) => {
      if (typeof v === 'string') {
        if (v !== '' && !/^\/params\/\d+\/(key|default)$/.test(ptr)) out.push(ptr);
      } else if (Array.isArray(v)) v.forEach((x, i) => leaves(x, `${ptr}/${i}`, out));
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) leaves(x, `${ptr}/${k}`, out);
      }
      return out;
    };
    for (const [category, , specs] of build.HELP_SPEC_CATEGORIES) {
      for (const [typeKey, spec] of Object.entries(specs)) {
        const covered = i18n.specTexts(category, typeKey, spec).map((t) => t.pointer);
        expect(covered.sort(), `${category}/${typeKey}`).toEqual(leaves(spec, '', []).sort());
      }
    }
  });
});

describe('Overlay anwenden', () => {
  const spec: HelpSpecLike = {
    label: 'Tabelle',
    summary: 'Zeigt `rows` mit ${row.x}.',
    overview: 'Text',
    examples: [{ title: 'Ein Beispiel', body: '```json\n{ "type": "table" }\n```' }],
  };
  const full: Overlay = {
    'element/t/label': { de: 'Tabelle', en: 'Table' },
    'element/t/summary': { de: 'Zeigt `rows` mit ${row.x}.', en: 'Shows `rows` with ${row.x}.' },
    'element/t/overview': { de: 'Text', en: 'Text' },
    'element/t/examples/0/title': { de: 'Ein Beispiel', en: 'An example' },
    'element/t/examples/0/body': {
      de: '```json\n{ "type": "table" }\n```',
      en: '```json\n{ "type": "table" }\n```',
    },
  };

  it('ein vollständiges Overlay ergibt die englische Spec', () => {
    const r = i18n.applyHelpOverlay('element', 't', spec, full);
    expect(r.refused).toEqual([]);
    expect(r.spec).toMatchObject({ label: 'Table', summary: 'Shows `rows` with ${row.x}.' });
    expect(spec['label']).toBe('Tabelle'); // the source stays untouched
  });

  it('ohne jeden Text keine englische Spec — die Leser bekommen Deutsch', () => {
    const teil = Object.fromEntries(
      Object.entries(full).filter(([k]) => k !== 'element/t/overview')
    ) as Overlay;
    const r = i18n.applyHelpOverlay('element', 't', spec, teil);
    expect(r.spec).toBeNull();
    expect(r.missing).toEqual(['element/t/overview']);
  });

  it('lehnt veraltete, ziellose, leere und tokenverlierende Einträge ab', () => {
    const r = i18n.applyHelpOverlay('element', 't', spec, {
      ...full,
      'element/t/label': { de: 'Tabellen', en: 'Table' },
      'element/t/tips/0': { de: 'x', en: 'y' },
      'element/t/overview': { de: 'Text', en: ' ' },
      'element/t/summary': { de: 'Zeigt `rows` mit ${row.x}.', en: 'Shows rows with ${row.x}.' },
      'element/other/label': { de: 'egal', en: 'whatever' },
    });
    expect(Object.fromEntries(r.refused.map((x) => [x.key, x.reason]))).toEqual({
      'element/t/label': 'stale',
      'element/t/tips/0': 'not-a-text',
      'element/t/overview': 'no-english',
      'element/t/summary': 'tokens',
    });
    expect(r.spec).toBeNull();
  });

  it('die Signatur zählt Tokens, Code-Spans außerhalb von Code-Blöcken und Zäune', () => {
    expect(i18n.helpTokenSignature('a `x` ${y} {{z}}\n```json\n`nicht` ${w}\n```')).toEqual({
      tokens: ['${w}', '${y}', '{{z}}'],
      codeSpans: ['`x`'],
      fences: 2,
    });
  });
});

describe('Englisch rendern (Pipeline)', () => {
  // Real English schema texts, a marker overlay for the prose.
  const built = build.buildHelpLanguage('en', schemaRows(), EN_TEXTS, markerOverlays());

  it('mit vollständigem Overlay bekommt jedes Thema eine englische Datei', () => {
    expect(built.refused).toEqual([]);
    expect([...built.missingSchemaTexts.keys()]).toEqual([]);
    expect(built.untranslated).toEqual([]);
    const topics = build.HELP_SPEC_CATEGORIES.reduce((n, [, , s]) => n + Object.keys(s).length, 0);
    expect(built.files.size).toBe(topics + 1); // + SKILL.md
  });

  it('kein fester deutscher Satz in einer englischen Datei', () => {
    // Prose is marked ⟦…⟧; what remains is the generator's own text and the schema texts.
    const GERMAN = [
      'Überblick',
      'Voraussetzungen',
      'Optionen',
      'Beispiel',
      'Tipps',
      'Vertiefung',
      'Verwandte',
      'Schlüssel',
      'Pflicht',
      'Beschreibung',
      'Fach:',
      'nur wenn',
      'z. B.',
      'Kernfeld',
      'fortgeschritten',
      'schließt sich aus',
      'wirkungslos',
      'Nachschlagewerk',
      'Bausteine',
      'keine eigenen',
    ];
    const funde: string[] = [];
    for (const [path, content] of built.files) {
      const rest = content.replace(/⟦[\s\S]*?⟧/g, '');
      for (const w of GERMAN) if (rest.includes(w)) funde.push(`${path}: ${w}`);
    }
    expect(funde).toEqual([]);
  });

  it('der deutsche Bau aus dem Schema-Export trägt dieselbe Struktur', () => {
    const de = build.buildHelpLanguage('de', schemaRows(), build.GERMAN_TEXTS, () => ({}));
    expect([...de.files.keys()].sort()).toEqual([...built.files.keys()].sort());
  });
});

describe('Overlays (b)', () => {
  it('jeder Overlay-Eintrag ist aktuell: Text der Spec, Deutsch unverändert, Englisch mit allen Tokens', () => {
    const fehler: string[] = [];
    const known = new Set(allTexts().map((t) => t.key));
    for (const [category, module, specs] of build.HELP_SPEC_CATEGORIES) {
      const overlay = i18n.readHelpOverlay(module);
      for (const key of Object.keys(overlay)) {
        if (!key.startsWith(`${category}/`)) fehler.push(`${module}: ${key} (wrong module)`);
        else if (!known.has(key)) fehler.push(`${module}: ${key} (no such text)`);
      }
      for (const [typeKey, spec] of Object.entries(specs)) {
        for (const r of i18n.applyHelpOverlay(category, typeKey, spec, overlay).refused) {
          fehler.push(`${module}: ${r.key} (${r.reason})`);
        }
      }
    }
    expect(fehler, 'veraltete Einträge mit dem neuen Deutsch neu übersetzen').toEqual([]);
  });

  it('jeder deutsche Spec-Text hat einen Overlay-Eintrag', () => {
    // Read each overlay once — parsing it per text (≈ 3 000 times) runs into the test timeout.
    const overlays = new Map<string, ReturnType<typeof i18n.readHelpOverlay>>();
    const overlayOf = (module: Parameters<typeof i18n.readHelpOverlay>[0]) => {
      if (!overlays.has(module)) overlays.set(module, i18n.readHelpOverlay(module));
      return overlays.get(module)!;
    };
    const fehlend = allTexts()
      .filter((t) => !(t.key in overlayOf(t.module)))
      .map((t) => t.key);
    expect(fehlend).toEqual([]);
  });
});

describe('Dateien (a, c, d) und deutsche Quelle', () => {
  const de = mdFiles(HELP_DIR, ['en']);
  const en = mdFiles(HELP_EN);

  it('jede englische Datei hat ihr deutsches Gegenstück', () => {
    expect(en.filter((f) => !de.includes(f))).toEqual([]);
  });

  it('jede deutsche Datei hat ihr englisches Gegenstück (auch SKILL.md)', () => {
    expect(de.filter((f) => !en.includes(f))).toEqual([]);
  });

  it('die deutschen Dateien sind genau, was der Generator schreibt — Deutsch hat eine Quelle', () => {
    // Until AP6, 19 committed files were ahead of the specs (edited by hand or reformatted by Prettier)
    // and three had no spec at all: the next generator run would have dropped that content, and the
    // translation would have started from the older text. Content belongs in db/help-content/*.ts.
    const built = build.buildHelpLanguage('de', schemaRows(), build.GERMAN_TEXTS, () => ({}));
    expect(de, 'pnpm help:generate --lang=de').toEqual([...built.files.keys()].sort());
    const abweichend = de.filter(
      (f) => readFileSync(join(HELP_DIR, f), 'utf8') !== built.files.get(f)
    );
    expect(abweichend, 'Inhalt in die Specs, dann pnpm help:generate --lang=de').toEqual([]);
  });

  it('Tokens, Code-Spans und Code-Blöcke sind in beiden Fassungen gleich', () => {
    const abweichend = en
      .filter((f) => de.includes(f) && f !== 'SKILL.md')
      .filter(
        (f) =>
          JSON.stringify(i18n.helpTokenSignature(readFileSync(join(HELP_EN, f), 'utf8'))) !==
          JSON.stringify(i18n.helpTokenSignature(readFileSync(join(HELP_DIR, f), 'utf8')))
      );
    expect(abweichend).toEqual([]);
  });

  it('die englischen Dateien sind genau, was der Generator schreibt', () => {
    const built = build.buildHelpLanguage('en', schemaRows(), EN_TEXTS, i18n.readHelpOverlay);
    expect(en, 'pnpm help:generate --lang=en').toEqual([...built.files.keys()].sort());
    const veraltet = en.filter(
      (f) => readFileSync(join(HELP_EN, f), 'utf8') !== built.files.get(f)
    );
    expect(veraltet, 'pnpm help:generate --lang=en').toEqual([]);
  });
});
