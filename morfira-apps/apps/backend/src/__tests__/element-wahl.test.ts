import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ABSCHNITTSKARTE_TYPEN } from '@morfira/builder-shared';
import { SYSTEM_PROMPT } from '../services/ai/system-prompt.js';
import { PAGE_ARCHETYPES } from '../services/ai/page-archetypes.js';
import { SECTION_KINDS, composePageLayout } from '../services/ai/layout-composer.js';
import { AGENT_TOOLS } from '../services/ai/tools.js';

/**
 * Element choice around outline and detail (ADR 0489).
 *
 * The design help `design.element-wahl` did not name the building blocks from phase 2 (page header,
 * key-figure group, tabs, detail card) and described the tile as a “bare number”. Now each
 * building block has “when yes / when no” in a table, with an example. The guards record:
 *
 * 1. every added building block has both columns and an example,
 * 2. the help names no type and no configuration key that does not exist,
 * 3. it does not contradict `design.seiten-anatomie` on the header and the tile — the rule stands
 *    there, here only the reference (source order ADR 0487),
 * 4. what it calls “not yet on the section card” really is not on it,
 * 5. prompt catalog line and `add_element` name only real types and point to the help.
 */

const APPS = join(import.meta.dirname, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(APPS, p), 'utf8');
const HILFE = read('docs/help/design/element-wahl.md');
const ANATOMIE = read('docs/help/design/seiten-anatomie.md');

const SCHEMA = JSON.parse(read('db/schema-export/config-schema.json')) as {
  fields: Array<{ scope: string; field_key: string }>;
};
const TYPEN = new Set(
  SCHEMA.fields.filter((f) => f.scope.startsWith('element.')).map((f) => f.scope.slice(8))
);
/** First path part of each configuration key per type (`primaryAction.label` → `primaryAction`). */
const SCHLUESSEL = new Map<string, Set<string>>();
for (const f of SCHEMA.fields) {
  if (!f.scope.startsWith('element.')) continue;
  const typ = f.scope.slice(8);
  if (!SCHLUESSEL.has(typ)) SCHLUESSEL.set(typ, new Set());
  SCHLUESSEL.get(typ)!.add(f.field_key.split('.')[0]!);
}

/** The building blocks that AP 3.3 added or corrected. */
const ERGAENZT = [
  'page-header',
  'kpi',
  'metric-group',
  'tabs',
  'detail-card',
  'timeline',
  'status',
  'progress',
] as const;

/** Rows of the “when yes / when no” table: building block → [yes, no]. */
function tabelle(md: string): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>();
  for (const zeile of md.split('\n')) {
    const m = /^\| `([a-z-]+)` \| (.*) \| (.*) \|$/.exec(zeile);
    if (m) out.set(m[1]!, [m[2]!.trim(), m[3]!.trim()]);
  }
  return out;
}

/** The example rows `{ "type": … }` from the code blocks — they must be valid JSON. */
function beispiele(md: string): Array<{ type: string; config: Record<string, unknown> }> {
  return md
    .split('\n')
    .filter((z) => z.startsWith('{ "type": '))
    .map((z) => JSON.parse(z) as { type: string; config: Record<string, unknown> });
}

describe('design.element-wahl: jeder ergänzte Baustein mit „wann ja / wann nein“', () => {
  const zeilen = tabelle(HILFE);

  it('hat für jeden Baustein eine Zeile mit beiden Spalten', () => {
    for (const typ of ERGAENZT) {
      const z = zeilen.get(typ);
      expect(z, typ).toBeDefined();
      expect(z![0].length, `${typ}: wann ja`).toBeGreaterThan(30);
      expect(z![1].length, `${typ}: wann nein`).toBeGreaterThan(30);
    }
  });

  it('zeigt für jeden Baustein ein Beispiel', () => {
    const typen = beispiele(HILFE).map((b) => b.type);
    for (const typ of ERGAENZT) expect(typen, typ).toContain(typ);
  });

  it('beschreibt die Kachel nicht mehr als nackte Zahl', () => {
    expect(HILFE).not.toMatch(/nackte Zahl/);
    expect(HILFE).not.toMatch(/Liste im Textelement/);
    for (const feld of ['`subtitle`', '`tone`', '`url`']) {
      expect(zeilen.get('kpi')![0], feld).toContain(feld);
    }
  });
});

describe('design.element-wahl nennt nur, was es gibt', () => {
  it('jeder Baustein der Tabelle und jedes Beispiel ist ein Typ der Registry', () => {
    for (const typ of tabelle(HILFE).keys()) expect(TYPEN, typ).toContain(typ);
    for (const b of beispiele(HILFE)) expect(TYPEN, b.type).toContain(b.type);
  });

  it('jedes Beispiel nutzt nur Konfigurationsschlüssel des Typs', () => {
    for (const b of beispiele(HILFE)) {
      for (const k of Object.keys(b.config)) {
        expect(SCHLUESSEL.get(b.type), `${b.type}.${k}`).toContain(k);
      }
    }
  });

  it('kein erfundener Baustein in Backticks', () => {
    // What is in backticks and looks like a type name is a type, a page kind, a section, a
    // configuration key or a known value — otherwise it is invented (`api-card`).
    const bekannt = new Set<string>([
      ...TYPEN,
      ...PAGE_ARCHETYPES.map((a) => a.key),
      ...SECTION_KINDS,
      ...[...SCHLUESSEL.values()].flatMap((s) => [...s]),
      // The own name (heading), values: chart shapes and cell formats.
      'element-wahl',
      ...['line', 'bar', 'pie', 'doughnut', 'badge', 'formatter'],
    ]);
    const woerter = [...HILFE.matchAll(/`([a-z][a-z-]*)`/g)].map((m) => m[1]!);
    const fremd = [...new Set(woerter)].filter((w) => !bekannt.has(w));
    expect(fremd).toEqual([]);
  });
});

describe('design.element-wahl widerspricht design.seiten-anatomie nicht', () => {
  const zeilen = tabelle(HILFE);

  it('Kopf: kein Text-Element als Seitenkopf — nur verneint erwähnt', () => {
    expect(ANATOMIE).toContain('**Kopf: der Seitenkopf mit der Hauptaktion — oder gar keiner.**');
    // Every sentence that names `text` and a header negates it.
    const saetze = HILFE.split(/(?<=[.;:])\s+|\n/).filter(
      (s) => s.includes('`text`') && /Kopf|Seitenkopf|Überschrift/.test(s)
    );
    expect(saetze.length).toBeGreaterThan(0);
    for (const s of saetze) expect(s).toMatch(/\b(Kein|kein|nie|nicht|statt)\b/);
    expect(zeilen.get('page-header')![1]).toContain('Regel 1 in `design.seiten-anatomie`');
  });

  it('Kachel: die Regel steht in der Anatomie, hier nur der Verweis — und jedes Beispiel hat ein Ziel', () => {
    expect(ANATOMIE).toContain('**Kacheln nur, wenn sie zu einer Handlung führen.**');
    expect(zeilen.get('kpi')![0]).toContain('Regel 2 in `design.seiten-anatomie`');
    // No numeric rule of its own next to the anatomy (“three, at most four”).
    expect(HILFE).not.toMatch(/3[–-]4 (KPI-)?Kacheln|Vier gleich große/);
    for (const b of beispiele(HILFE)) {
      if (b.type === 'kpi') expect(b.config['url'], 'kpi ohne Ziel').toBeTruthy();
      if (b.type === 'metric-group') {
        for (const m of b.config['metrics'] as Array<Record<string, unknown>>) {
          expect(m['url'], `Metrik ${String(m['label'])} ohne Ziel`).toBeTruthy();
        }
      }
    }
  });

  it('jede genannte Regelnummer trägt in der Anatomie das gemeinte Thema', () => {
    const thema: Record<string, string> = { '1': 'Kopf', '2': 'Kacheln' };
    const nummern = [...HILFE.matchAll(/Regel (\d) in `design\.seiten-anatomie`/g)].map(
      (m) => m[1]!
    );
    expect(nummern.length).toBeGreaterThan(0);
    for (const n of nummern) {
      expect(thema[n], `Regel ${n}`).toBeDefined();
      expect(ANATOMIE, `Regel ${n}`).toContain(`${n}. **${thema[n]}`);
    }
  });
});

describe('metric-group: der Abschnitt aus der Hilfe trägt', () => {
  const breite = (kind: 'full' | 'kpi-row') =>
    composePageLayout([{ kind, elements: [{ elementId: 1, elementType: 'metric-group' }] }]).default
      .items[0]!.w;

  it('`full` und `kpi-row` geben der Gruppe die volle Breite — und die Hilfe sagt es (ADR 0491)', () => {
    const zeile = tabelle(HILFE).get('metric-group')![0];
    expect(breite('full')).toBe(12);
    // Until ADR 0491, `kpi-row` set the group to 4 of 12 columns, and the help worked around it with `full`.
    // If the composer changes back, the sentence is no longer true.
    expect(zeile).toContain('im Abschnitt `full` wie in `kpi-row`');
    expect(breite('kpi-row')).toBe(12);
    expect(zeile).not.toMatch(/nur ein Drittel/);
  });
});

describe('„Noch nicht auf der Abschnittskarte“ stimmt mit der Registry der Karte überein', () => {
  it('kein dort genannter Baustein trägt die Karte', () => {
    const absatz = HILFE.split('\n').find((z) =>
      z.startsWith('**Noch nicht auf der Abschnittskarte:**')
    );
    expect(absatz).toBeDefined();
    const genannt = [...absatz!.matchAll(/`([a-z-]+)`/g)]
      .map((m) => m[1]!)
      .filter((t) => TYPEN.has(t));
    // ADR 0495 put `timeline`, `status` and `progress` on the card.
    expect(new Set(genannt)).toEqual(new Set(['detail-card']));
    // If someone moves one of them onto the card, the help must be updated.
    for (const t of genannt) expect(Object.keys(ABSCHNITTSKARTE_TYPEN), t).not.toContain(t);
  });
});

describe('Wegweiser im Prompt und an add_element', () => {
  it('die Katalogzeile des Prompts nennt nur echte Typen, darunter die Bausteine aus Phase 2', () => {
    const zeile = SYSTEM_PROMPT.split('\n').find((z) =>
      z.includes('set of configurable elements')
    )!;
    const liste = /\(([^)]*)\)/.exec(zeile)![1]!;
    const namen = liste
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '…' && s !== 'input types');
    for (const n of namen) expect(TYPEN, n).toContain(n);
    for (const n of ['page-header', 'tabs', 'metric-group', 'detail-card']) {
      expect(namen, n).toContain(n);
    }
  });

  it('der Prompt verweist vor der Wahl von Kacheln und Reitern auf die Hilfe', () => {
    expect(SYSTEM_PROMPT).toMatch(
      /Read 'design\.element-wahl'\s+BEFORE picking tiles, tabs, charts or a detail view/
    );
  });

  it('add_element nennt als Beispiele echte Typen und zeigt auf die Hilfe', () => {
    const def = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!.definition;
    const props = (
      def.input_schema as unknown as { properties: Record<string, { description?: string }> }
    ).properties;
    const text = props['elementType']!.description!;
    const beispielTypen = [...text.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]!);
    expect(beispielTypen.length).toBeGreaterThan(0);
    for (const t of beispielTypen) expect(TYPEN, t).toContain(t);
    expect(text).toContain('design.element-wahl');
  });
});
