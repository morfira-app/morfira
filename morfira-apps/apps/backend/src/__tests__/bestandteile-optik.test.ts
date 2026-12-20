import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { BESTANDTEILE } from '@morfira/zod-schemas';

// GUARD for the look of the built-in parts (ADR 0452 § 4, ADR 0454).
//
// The Core administration's pages render within the administration frame: title and tabs are in the frame,
// the page itself is configuration. What the visual check of phases 3 to 5 found there was never
// an error of the renderer, but of the bundle — and each of them would come back silently at the next
// rebuild of the bundle:
//   - Elements that lay on top of each other (“Werkzeuge” (tools) above the autonomy block of the agent runs);
//   - Build notes on the page (“Liste + Anlegen (Drawer) + Löschen aus einem wiederverwendeten
//     Fragment …” (list + create (drawer) + delete from a reused fragment) on five tabs, “Row-Action”, “Push … statt Polling”);
//   - Headings that repeat the tab, the frame or the dialog (“Kanäle” (channels) under the tab
//     “Kanäle”, “Versionen” (versions) in the dialog “Versionen”) and level-2 headings in the middle of the page;
//   - fixed boxes in which text and forms scrolled inside (a form without a visible button).

const BUENDEL_DIR = new URL('../../../../bundles/', import.meta.url);

type Item = {
  elementId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fitContent?: boolean;
  fillY?: unknown;
};
type Element = {
  element_type: string;
  ref_name?: string;
  config: Record<string, unknown>;
};
type Seite = {
  slug: string;
  meta?: { title?: string; heading?: string };
  elements: Element[];
  layouts: Record<string, { items: Item[]; fit?: string }>;
};
type Fragment = {
  name: string;
  config: {
    elements: Element[];
    layout?: { ref: string; x: number; y: number; w: number; h: number }[];
  };
};
type Buendel = { pages: Seite[]; fragments?: Fragment[]; application: { name: string } };

const buendel = BESTANDTEILE.map((b) => ({
  schluessel: b.schluessel,
  b: JSON.parse(readFileSync(fileURLToPath(new URL(b.buendel, BUENDEL_DIR)), 'utf8')) as Buendel,
}));
const coreVerwaltung = buendel.find((x) => x.schluessel === 'core-verwaltung')!.b;

const ueberlappt = (a: { x: number; y: number; w: number; h: number }, c: typeof a) =>
  a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h;

/** An element that appears only under a condition — two such may share a place. */
const bedingt = (e: Element | undefined) => Array.isArray(e?.config['visibility']);

/** The visible texts of an element — not internal descriptions of actions. */
const SICHTBAR = new Set([
  'content',
  'helpText',
  'title',
  'label',
  'heading',
  'placeholder',
  'emptyText',
  'submitLabel',
]);
function texte(o: unknown, out: string[] = []): string[] {
  if (Array.isArray(o)) o.forEach((x) => texte(x, out));
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      if (k === 'actions') continue; // actions of the fragments: graphs with an internal description
      if (SICHTBAR.has(k) && typeof v === 'string') out.push(v);
      else texte(v, out);
    }
  }
  return out;
}

/**
 * Words that betray that someone wrote here for developers: construction (“Fragment”, “Drawer”,
 * “Wizard”, “Row-Action”), transmission technology (“Polling”, “SSE”), English technical words for things
 * that the UI calls differently (“Restore”, “Diff”), and notes to self.
 */
const BAU_NOTIZ =
  /\b(Fragment|Drawer|Wizard|Row-Action|Polling|SSE|Server-Sent|Restore|Diff|TODO|FIXME|wiederverwendet\w*)\b/;

const markdownUeberschriften = (inhalt: string) =>
  [...inhalt.matchAll(/^(#{1,6})\s+(.+)$/gm)].map((m) => ({
    ebene: m[1]!.length,
    text: m[2]!.trim(),
  }));

describe.each(buendel)('Bestandteil $schluessel: Optik des Bündels', ({ b }) => {
  it('kein Element liegt über einem anderen (außer zwei, die sich über Bedingungen abwechseln)', () => {
    const treffer: string[] = [];
    for (const seite of b.pages) {
      for (const [name, layout] of Object.entries(seite.layouts)) {
        const its = layout.items;
        for (let i = 0; i < its.length; i++) {
          for (let j = i + 1; j < its.length; j++) {
            const a = its[i]!;
            const c = its[j]!;
            if (!ueberlappt(a, c)) continue;
            if (bedingt(seite.elements[a.elementId]) && bedingt(seite.elements[c.elementId]))
              continue;
            treffer.push(`${seite.slug}/${name}: #${a.elementId} ↔ #${c.elementId}`);
          }
        }
      }
    }
    for (const f of b.fragments ?? []) {
      const its = f.config.layout ?? [];
      for (let i = 0; i < its.length; i++)
        for (let j = i + 1; j < its.length; j++)
          if (ueberlappt(its[i]!, its[j]!))
            treffer.push(`Fragment ${f.name}: ${its[i]!.ref} ↔ ${its[j]!.ref}`);
    }
    expect(treffer).toEqual([]);
  });

  it('keine Bau-Notiz in einem sichtbaren Text', () => {
    const treffer = [
      ...b.pages.flatMap((s) =>
        texte(s.elements)
          .filter((t) => BAU_NOTIZ.test(t))
          .map((t) => `${s.slug}: ${t.slice(0, 80)}`)
      ),
      ...(b.fragments ?? []).flatMap((f) =>
        texte(f.config.elements)
          .filter((t) => BAU_NOTIZ.test(t))
          .map((t) => `Fragment ${f.name}: ${t.slice(0, 80)}`)
      ),
    ];
    expect(treffer).toEqual([]);
  });
});

describe('Core-Verwaltung: eine Überschrift je Ebene (ADR 0452 § 4)', () => {
  const titelDerVerwaltung = new Set(coreVerwaltung.pages.map((s) => s.meta?.title ?? ''));

  it('keine Überschrift wiederholt einen Reiter — Titel und Reiter trägt der Rahmen', () => {
    const treffer: string[] = [];
    for (const seite of coreVerwaltung.pages) {
      for (const e of seite.elements) {
        if (e.element_type !== 'markdown') continue;
        for (const u of markdownUeberschriften(String(e.config['content'] ?? '')))
          if (titelDerVerwaltung.has(u.text) && u.text === seite.meta?.title)
            treffer.push(`${seite.slug}: „${u.text}“`);
      }
    }
    // The lists' fragment carried “## ${param.title}” — the tab's title.
    for (const f of coreVerwaltung.fragments ?? [])
      for (const e of f.config.elements)
        if (e.element_type === 'markdown' && /^#{1,6}\s/m.test(String(e.config['content'] ?? '')))
          treffer.push(`Fragment ${f.name}/${e.ref_name}: eigene Überschrift`);
    expect(treffer).toEqual([]);
  });

  it('Abschnitte sind Ebene 3 — Ebene 1 und 2 gehören dem Rahmen', () => {
    const treffer = coreVerwaltung.pages.flatMap((s) =>
      s.elements
        .filter((e) => e.element_type === 'markdown')
        .flatMap((e) => markdownUeberschriften(String(e.config['content'] ?? '')))
        .filter((u) => u.ebene < 3)
        .map((u) => `${s.slug}: ${'#'.repeat(u.ebene)} ${u.text}`)
    );
    expect(treffer).toEqual([]);
  });

  it('kein Text in einem Dialog wiederholt dessen Titel als Überschrift', () => {
    const treffer: string[] = [];
    for (const seite of coreVerwaltung.pages) {
      for (const d of seite.elements) {
        if (d.element_type !== 'dialog') continue;
        const titel = String(d.config['title'] ?? '');
        for (const k of (d.config['children'] as number[] | undefined) ?? []) {
          const kind = seite.elements[k];
          if (kind?.element_type !== 'markdown') continue;
          const erste = markdownUeberschriften(String(kind.config['content'] ?? ''))[0];
          if (erste && erste.text === titel) treffer.push(`${seite.slug}: Dialog „${titel}“`);
        }
      }
    }
    expect(treffer).toEqual([]);
  });

  it('Text, Formulare und Karten wachsen mit ihrem Inhalt statt innen zu scrollen (ADR 0403)', () => {
    // A fixed box of one grid row (60 px) cut off heading + sentence, a form
    // hid its button. The Core administration's pages scroll as a whole — there
    // `fitContent` applies, and the height `h` stays the minimum height.
    const NACH_INHALT = new Set(['markdown', 'record-form', 'detail-card']);
    const treffer: string[] = [];
    for (const seite of coreVerwaltung.pages) {
      const layout = seite.layouts['default']!;
      if (layout.fit === 'viewport') continue;
      for (const it of layout.items) {
        const e = seite.elements[it.elementId];
        if (e && NACH_INHALT.has(e.element_type) && it.fitContent !== true && !it.fillY)
          treffer.push(`${seite.slug}/${e.ref_name}`);
      }
    }
    expect(treffer).toEqual([]);
  });
});
