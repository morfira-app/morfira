import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  OBERFLAECHEN_REGELN,
  TOENE,
  isKnownIcon,
  kennungsFeldFix,
  unbekannteConfigFelder,
} from '@morfira/builder-shared';
import { appThemeSchema, recordFieldSchema } from '@morfira/zod-schemas';
import { SYSTEM_PROMPT } from '../services/ai/system-prompt.js';
import { AGENT_TOOLS } from '../services/ai/tools.js';
import { THEME_PRESETS } from '../services/ai/theme-presets.js';
import { MENUE_ICON_NOTE } from '../services/ai/menue-icon-hinweis.js';
import {
  FUNDSTELLEN_HOECHSTENS,
  gruppiereOberflaeche,
  OBERFLAECHE_NOTE,
  type SeitenHinweis,
} from '../services/ai/oberflaechen-hinweis.js';
import { buildCrudPage } from '../services/crud-generator.js';

/**
 * “Feinschliff” (polish) guide (ADR 0491).
 *
 * The design help `design.feinschliff` is the checklist before a build is finished; it is worked
 * through via `check_app`, whose UI hints, grouped by rule, point to its items.
 * The guards establish:
 *
 * 1. every item has an example, and every example names only types, keys, tones, presets and
 *    icons that exist,
 * 2. the guide does not contradict `design.seiten-anatomie` (header, tiles) and does not duplicate it,
 * 3. every linter rule points to an item that names the same field name as its `fix`,
 * 4. `check_app` groups and caps with a remainder count instead of truncating,
 * 5. prompt and tools point to the guide (style, icon, `check_app` before finishing).
 */

const APPS = join(import.meta.dirname, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(APPS, p), 'utf8');
const HILFE = read('docs/help/design/feinschliff.md');
const ANATOMIE = read('docs/help/design/seiten-anatomie.md');

const SCHEMA = JSON.parse(read('db/schema-export/config-schema.json')) as {
  fields: Array<{ scope: string; field_key: string }>;
};
const SCHLUESSEL = new Map<string, string[]>();
for (const f of SCHEMA.fields) {
  if (!f.scope.startsWith('element.')) continue;
  const typ = f.scope.slice(8);
  SCHLUESSEL.set(typ, [...(SCHLUESSEL.get(typ) ?? []), f.field_key]);
}

/** The items of the checklist: number → text up to the next item (including example). */
function punkte(md: string): Map<number, string> {
  const aus = new Map<number, string>();
  const teile = md.split(/\n(?=\*\*\d+\. )/);
  for (const t of teile) {
    const m = /^\*\*(\d+)\. /.exec(t);
    if (m) aus.set(Number(m[1]), t.split('\n## ')[0]!);
  }
  return aus;
}

/** The JSON lines of a code block (every line that starts with `{` is a complete object). */
function jsonZeilen(text: string): Array<Record<string, unknown>> {
  return [...text.matchAll(/```jsonc?\n([\s\S]*?)```/g)]
    .flatMap((m) => m[1]!.split('\n'))
    .filter((z) => z.startsWith('{'))
    .map((z) => JSON.parse(z) as Record<string, unknown>);
}

const PUNKTE = punkte(HILFE);
/** The examples of the checklist (without the multi-line `check_app` example under “Beispiele”). */
const LISTE = [...PUNKTE.values()].join('\n');

describe('design.feinschliff: eine Abhakliste mit Beispielen', () => {
  it('hat zwölf Punkte, jeder mit Text und mindestens einem Beispiel', () => {
    expect([...PUNKTE.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const [n, text] of PUNKTE) {
      expect(text.length, `Punkt ${n}`).toBeGreaterThan(120);
      expect(jsonZeilen(text).length, `Punkt ${n}: Beispiel`).toBeGreaterThan(0);
    }
  });

  it('jedes Element-Beispiel nennt nur Typen und Schlüssel, die es gibt', () => {
    let geprueft = 0;
    for (const [n, text] of PUNKTE) {
      for (const b of jsonZeilen(text)) {
        if (typeof b['config'] !== 'object') continue;
        const typ = String(b['type']);
        expect(SCHLUESSEL.has(typ), `Punkt ${n}: Typ ${typ}`).toBe(true);
        expect(
          unbekannteConfigFelder(typ, b['config'], SCHLUESSEL.get(typ)!),
          `Punkt ${n}`
        ).toEqual([]);
        geprueft += 1;
      }
    }
    expect(geprueft).toBeGreaterThanOrEqual(9);
  });

  it('Plaketten färben mit Ton-Namen, nie mit Preset-Farben oder Hexwerten', () => {
    const farben = jsonZeilen(LISTE).flatMap(
      (b) =>
        JSON.stringify(b)
          .match(/"colors":\{[^}]*\}/g)
          ?.flatMap((c) => Object.values(JSON.parse(`{${c}}`).colors as Record<string, string>)) ??
        []
    );
    expect(farben.length).toBeGreaterThan(0);
    for (const f of farben) expect(TOENE as readonly string[], f).toContain(f);
  });

  it('Datenmodell-, Seiten- und Theme-Beispiele sind gültig', () => {
    const alle = jsonZeilen(LISTE);
    const feld = alle.find((b) => 'name' in b)!;
    expect(recordFieldSchema.safeParse(feld).success).toBe(true);
    // E7: readable values — no identifier in the example.
    for (const o of feld['options'] as string[]) expect(o).not.toMatch(/^[a-z]+_[a-z_]+$/);
    const seite = alle.find((b) => 'slug' in b)!;
    expect(isKnownIcon(String(seite['icon']))).toBe(true);
    const theme = alle.find((b) => 'preset' in b)!;
    expect(THEME_PRESETS.map((p) => p.key)).toContain(theme['preset']);
    const rest = Object.fromEntries(Object.entries(theme).filter(([k]) => k !== 'preset'));
    expect(appThemeSchema.safeParse(rest).success).toBe(true);
    expect(rest['stil']).toBeDefined();
  });

  it('Beispiele zeigen den Feinschliff selbst: Kachel mit Ziel, Diagramm ohne Farbe, Formular ohne column', () => {
    const alle = jsonZeilen(LISTE);
    for (const b of alle) {
      const c = (b['config'] ?? {}) as Record<string, unknown>;
      if (b['type'] === 'kpi') expect(c['url'], 'kpi ohne Ziel').toBeTruthy();
      if (b['type'] === 'chart') expect(JSON.stringify(c)).not.toMatch(/"colors?"/);
      if (b['type'] === 'record-form') expect(c['layout']).toBeUndefined();
    }
  });
});

describe('design.feinschliff widerspricht der Seiten-Anatomie nicht — und doppelt sie nicht', () => {
  it('Kopf und Kachel als Verweis auf die Regelnummer, die dort das Thema trägt', () => {
    expect(PUNKTE.get(7)).toContain('Regel 1 in `design.seiten-anatomie`');
    expect(PUNKTE.get(8)).toContain('Regel 2 in `design.seiten-anatomie`');
    expect(ANATOMIE).toContain(
      '1. **Kopf: der Seitenkopf mit der Hauptaktion — oder gar keiner.**'
    );
    expect(ANATOMIE).toContain('2. **Kacheln nur, wenn sie zu einer Handlung führen.**');
    // No tile count of its own and no text header.
    expect(HILFE).not.toMatch(/drei, höchstens vier|3[–-]4 Kacheln/);
    expect(HILFE).not.toMatch(/`text`-Element als (Seiten)?[Kk]opf/);
  });

  it('nennt die Spaltenzahl ehrlich: sieben als Ziel, der Linter erst über acht', () => {
    expect(PUNKTE.get(5)).toMatch(/Höchstens sieben/);
    expect(PUNKTE.get(5)).toMatch(/mehr als acht/);
  });
});

describe('Linter und Leitfaden sprechen dieselben Feldnamen', () => {
  /** Per rule the field name (or the values) that `fix` and guide item must both name. */
  const FELD: Record<string, string[]> = {
    'problems.surfaceAnchorUnknownName': ['urlKey'],
    'problems.surfaceAnchorUnknownTab': ['urlKey'],
    'problems.surfaceReferenceKeys': ['resolveReferences', '_label', 'reference.display', 'JOIN'],
    'problems.surfaceSelectCodes': ['params.labels', 'In Arbeit'],
    'problems.surfaceSelectWithoutBadge': ['badge', 'params.colors', 'kritisch'],
    'problems.surfaceColumnsWithoutFormat': ['money', 'percent', 'datetime', 'align'],
    'problems.surfaceMoneyWithoutCurrency': ['money', 'unit'],
    'problems.surfaceListWithoutEmptyText': ['emptyText'],
    'problems.surfaceDeleteOnlyRowAction': ['iconOnly', 'allowDelete', 'record_delete'],
    'problems.surfaceTilesWithoutTarget': ['url'],
    'problems.surfaceManyColumns': ['responsivePriority', 'visible', 'options.responsive'],
    'problems.surfaceTileColorThresholds': ['tone', 'color'],
    'problems.surfaceChartFixedColors': ['datasetColumns[].color', 'options.colors'],
    'problems.surfaceTilesMixedSubtitle': ['subtitle', 'subtitleColumn'],
  };

  it('jede Regel zeigt auf einen Punkt, und der Punkt nennt den Feldnamen ihres fix', () => {
    for (const regel of OBERFLAECHEN_REGELN) {
      const m = /^design\.(feinschliff|seiten-anatomie) #(\d+)$/.exec(regel.leitfaden);
      expect(m, regel.messageKey).not.toBeNull();
      if (m![1] === 'seiten-anatomie') {
        expect(ANATOMIE, regel.messageKey).toContain(`\n${m![2]}. **`);
        continue;
      }
      const punkt = PUNKTE.get(Number(m![2]));
      expect(punkt, regel.messageKey).toBeDefined();
      for (const feld of FELD[regel.messageKey] ?? []) {
        expect(regel.fix, `${regel.messageKey}: fix nennt ${feld}`).toContain(feld);
        expect(punkt, `${regel.messageKey}: Punkt ${m![2]} nennt ${feld}`).toContain(feld);
      }
    }
    // Every rule except “same value twice” (no field to name) is in the comparison.
    const ohne = OBERFLAECHEN_REGELN.filter(
      (r) => !r.leitfaden.startsWith('design.seiten-anatomie') && !FELD[r.messageKey]
    ).map((r) => r.messageKey);
    expect(ohne).toEqual(['problems.surfaceTileDuplicateValue']);
  });

  it('auch dataModel und menu zeigen auf ihren Punkt', () => {
    const fix = kennungsFeldFix({ collection: 'a', feld: 'status', werte: ['in_arbeit'] });
    expect(fix).toContain('design.feinschliff #1');
    expect(fix).toContain('params.labels');
    expect(PUNKTE.get(1)).toContain('params.labels');
    expect(MENUE_ICON_NOTE).toContain('design.feinschliff #11');
    expect(PUNKTE.get(11)).toContain('set_navigation');
    expect(PUNKTE.get(11)).toContain('showInMenu: false');
  });
});

describe('check_app: nach Regel gruppiert, wichtigste zuerst, gedeckelt mit Restzahl', () => {
  const h = (messageKey: string, page: string, elementId: number): SeitenHinweis => ({
    page,
    messageKey: `problems.${messageKey}`,
    elementId,
    messageParams: { element: `e${elementId}` },
  });

  it('gruppiert, sortiert nach Rang und nennt je Regel einen Weg und den Punkt', () => {
    const aus = gruppiereOberflaeche([
      h('surfaceManyColumns', 'a', 1),
      h('surfaceListWithoutEmptyText', 'a', 1),
      h('surfaceListWithoutEmptyText', 'b', 2),
      h('surfaceAnchorUnknownName', 'b', 3),
    ])!;
    expect(aus.hints).toBe(4);
    expect(aus.rules.map((r) => [r.messageKey, r.count])).toEqual([
      ['problems.surfaceAnchorUnknownName', 1],
      ['problems.surfaceListWithoutEmptyText', 2],
      ['problems.surfaceManyColumns', 1],
    ]);
    expect(aus.rules[1]!.guide).toBe('design.feinschliff #4');
    expect(aus.rules[1]!.at.map((a) => a.page)).toEqual(['a', 'b']);
    expect(gruppiereOberflaeche([])).toBeNull();
  });

  it('zeigt höchstens acht Fundstellen je Regel und sagt, wie viele auf welchen Seiten fehlen', () => {
    const viele = Array.from({ length: 13 }, (_, i) =>
      h('surfaceListWithoutEmptyText', i < 9 ? 'start' : 'kunden', i)
    );
    const regel = gruppiereOberflaeche(viele)!.rules[0]!;
    expect(FUNDSTELLEN_HOECHSTENS).toBe(8);
    expect(regel.count).toBe(13);
    expect(regel.at).toHaveLength(8);
    expect(regel.more).toMatch(/^… and 5 more on pages start, kunden/);
    expect(regel.more).toContain('check_app with pages: ["start", "kunden"]');
  });

  it('der Begleitsatz verlangt das Abarbeiten vor dem Abschluss — ohne Schleife und Selbstreparatur', () => {
    expect(OBERFLAECHE_NOTE).toContain('design.feinschliff');
    expect(OBERFLAECHE_NOTE).toMatch(/Before you finish a build/);
    expect(OBERFLAECHE_NOTE).toContain('do not loop');
    expect(OBERFLAECHE_NOTE).toContain('never part of self-repair');
  });
});

describe('Prompt und Werkzeuge zeigen auf den Leitfaden', () => {
  const design = SYSTEM_PROMPT.slice(
    SYSTEM_PROMPT.indexOf('Design & layout'),
    SYSTEM_PROMPT.indexOf('You can also act as a Skill Generator')
  );
  const def = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!.definition;

  it('der Prompt verlangt check_app vor dem Abschluss und nennt den Leitfaden', () => {
    expect(design).toMatch(/Before you finish, call check_app[\s\S]*'design\.feinschliff'/);
    expect(design).toContain("'design.feinschliff' (finishing)");
    expect(def('check_app').description).toMatch(/Call it before you finish a build/);
    // The guide is also in the list from which get_config_help names its scopes.
    expect(def('get_config_help').description).toContain("'design.feinschliff'");
  });

  it('Theme: Preset und Stil — der Prompt nennt beide Stile mit ihrem Fall', () => {
    expect(design).toMatch(
      /a stil: "sachlich" for dense\s+work apps, "weich" for calm customer-facing/
    );
    expect(def('set_app_theme').description).toContain(
      'For a NEW app choose it together with the preset'
    );
  });

  it('E7: Auswahlwerte lesbar — im Prompt, im Leitfaden und in der Hilfe zur Sprache', () => {
    expect(design).toContain('("On hold", not "on_hold")');
    expect(PUNKTE.get(1)).toContain('„In Arbeit“, nicht `in_arbeit`');
    expect(read('docs/help/design/sprache-und-microcopy.md')).not.toMatch(/offen \/ genehmigt/);
  });

  it('Menü-Icon: create_page und generate_crud_page nehmen es, der Prompt nennt es', () => {
    expect(SYSTEM_PROMPT).toMatch(/create_page for each page \(slug,\s+title, icon\)/);
    for (const name of ['create_page', 'generate_crud_page']) {
      const d = def(name);
      const props = (d.input_schema as unknown as { properties: Record<string, unknown> })
        .properties;
      expect(props['icon'], name).toBeDefined();
      expect(d.description, name).toMatch(/without one the result carries a hint/);
    }
    expect(buildCrudPage('kunden', [], { icon: 'boxicons:bx-group' }).meta['icon']).toBe(
      'boxicons:bx-group'
    );
    expect(buildCrudPage('kunden', []).meta).not.toHaveProperty('icon');
  });
});
