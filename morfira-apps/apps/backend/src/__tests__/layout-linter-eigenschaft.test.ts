import { describe, expect, it } from 'vitest';
import {
  composePageLayout,
  SECTION_KINDS,
  type PageSection,
} from '../services/ai/layout-composer.js';
import { collectDesignProblems, FILL_DEEP_PX, type DesignLayouts } from '@morfira/builder-shared';

/**
 * Property check (demo finding A9, ADR 0391): every layout that `layout_page` computes from sections
 * passes the design linter — otherwise the assistant calls `layout_page` again for every finding
 * and goes in circles (architecture office: 27 calls in ten runs).
 *
 * The pages are random but **sensible**: a header with a title is at the top, every section carries
 * types that belong in it, and `fill` sits — if at all — on the last section. On a scrolling page it
 * starts in the upper half of the screen (`FILL_DEEP_PX`): lower down it cannot fill anything
 * anymore (demo finding EL9). Anything that deviates is a choice of the assistant; `layout_page`
 * reports it in the same response with a counter-proposal (`layout-befunde.ts`).
 */

/**
 * As an element for the design linter. A text carries a heading here: since ADR 0482 the
 * linter checks the header by the shell's rule (`hatSeitenKopf`) — a text without a heading is not one.
 */
function alsDesignElement(e: { elementId: number; elementType: string }) {
  const kopf =
    e.elementType === 'text'
      ? { config: { renderMode: 'markdown', content: '# Titel\n\nZweck der Seite.' } }
      : e.elementType === 'markdown'
        ? { config: { content: '# Titel' } }
        : {};
  return { id: e.elementId, type: e.elementType, ref: `e${e.elementId}`, ...kopf };
}

const INHALT: Record<string, string[]> = {
  'page-header': ['text', 'markdown', 'page-header'],
  // `metric-group` since ADR 0491: takes a whole row in the tile row.
  'kpi-row': ['kpi', 'status', 'progress', 'computed', 'sparkline', 'metric-group'],
  'filter-bar': ['input', 'search', 'dropdown', 'datepicker', 'date-range', 'toggle', 'button'],
  split: ['chart', 'detail-card', 'tree', 'image', 'ai-chat', 'record-history', 'json'],
  main: ['table', 'kanban', 'calendar', 'chart', 'tabs', 'container', 'timeline'],
  side: ['record-form', 'detail-card', 'chart', 'ai-chat', 'record-history', 'form'],
  form: ['record-form', 'form'],
  lists: ['table', 'timeline', 'record-history'],
  full: [
    'table',
    'kanban',
    'calendar',
    'markdown',
    'text',
    'metric-group',
    'tabs',
    'container',
    'timeline',
    'notebook',
    'record-form',
    'button',
    'dialog',
  ],
};

/** Fixed seed: a finding is repeatable, and the check stays fast. */
function zufall(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

function zufallsSeite(r: () => number): PageSection[] {
  const wahl = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  let id = 0;
  const anzahl = 1 + Math.floor(r() * 5);
  const fuellt = r() < 0.4;
  return Array.from({ length: anzahl }, (_, i) => {
    const kind = i === 0 ? 'page-header' : wahl(SECTION_KINDS.filter((k) => k !== 'page-header'));
    const n = 1 + Math.floor(r() * (kind === 'kpi-row' ? 6 : 3));
    const elements = Array.from({ length: n }, () => ({
      elementId: ++id,
      elementType: wahl(INHALT[kind]!),
    }));
    return { kind, elements, ...(fuellt && i === anzahl - 1 ? { fill: true } : {}) };
  });
}

const kurz = (sections: PageSection[]) =>
  sections
    .map((s) => `${s.kind}${s.fill ? '*' : ''}[${s.elements.map((e) => e.elementType).join(',')}]`)
    .join(' ');

describe('layout_page und der Design-Linter widersprechen sich nicht', () => {
  it('jede sinnvolle Seite aus Abschnitten ist linter-frei — 3000 Zufallsseiten', () => {
    const r = zufall(20261104);
    const befunde: string[] = [];
    for (let n = 0; n < 3000 && befunde.length < 5; n++) {
      const sections = zufallsSeite(r);
      const fit = sections.some((s) => s.fill) && r() < 0.5 ? 'viewport' : 'scroll';
      const letzter = sections[sections.length - 1]!;
      let layouts = composePageLayout(sections, { fit });
      if (fit === 'scroll' && letzter.fill) {
        const ids = new Set(letzter.elements.map((e) => e.elementId));
        const oben = Math.min(
          ...layouts.default.items.filter((i) => ids.has(i.elementId)).map((i) => i.y)
        );
        if (oben * (layouts.default.rowHeight + layouts.default.gap) > FILL_DEEP_PX) {
          delete letzter.fill;
          layouts = composePageLayout(sections, { fit });
        }
      }
      const elements = sections.flatMap((s) => s.elements.map(alsDesignElement));
      const p = collectDesignProblems(elements, layouts as unknown as DesignLayouts);
      if (p.length > 0) befunde.push(`${kurz(sections)} → ${p.map((x) => x.id).join(', ')}`);
    }
    expect(befunde).toEqual([]);
  });

  it('gleicht Liste + Board neben Formular + Chat auf jeder gemeinsamen Kante an', () => {
    // After aligning the first row, board and chat met again on one edge —
    // with different heights (`designUnevenRow`).
    const { default: d } = composePageLayout([
      { kind: 'page-header', elements: [{ elementId: 1, elementType: 'text' }] },
      {
        kind: 'main',
        elements: [
          { elementId: 2, elementType: 'table' },
          { elementId: 3, elementType: 'kanban' },
        ],
      },
      {
        kind: 'side',
        elements: [
          { elementId: 4, elementType: 'record-form' },
          { elementId: 5, elementType: 'ai-chat' },
        ],
      },
    ]);
    const nach = (id: number) => d.items.find((i) => i.elementId === id)!;
    expect([nach(3).y, nach(3).h]).toEqual([nach(5).y, nach(5).h]);
    expect(nach(2).h).toBe(nach(4).h);
  });
});
