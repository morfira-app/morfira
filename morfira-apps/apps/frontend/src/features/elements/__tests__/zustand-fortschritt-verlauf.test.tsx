// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * GUARD for ADR 0495: state, progress and history.
 *
 * 1. **Generation 1 renders character-identical to `master` before ADR 0495** — the expected strings are
 *    produced with the same cases from the state `9dcfee39` (the three building blocks occur in no demo app,
 *    the zero-deviation measurement across the pages would not see them).
 * 2. **Generation 2:** section card, the accent instead of `#3b82f6` without color, tones from the tone tokens with
 *    symbol and read-aloud text, set hex colors win.
 */

vi.mock('../EmptyState.js', async () => {
  const { createElement: c } = await import('react');
  return { default: () => c('div', { 'data-leer': '' }), emptyReason: () => 'leer' };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'de' } }),
}));

const { OptikGenerationBereich } = await import('../../shell/optik-generation.js');
const { default: Status, statusTon } = await import('../status/StatusElement.js');
const { default: Progress, fortschrittFarbe } = await import('../progress/ProgressElement.js');
const { default: Timeline, verlaufPunkt } = await import('../timeline/TimelineElement.js');

const el = (typ: string, config: Record<string, unknown>) =>
  ({ id: 1, page_id: 1, element_type: typ, config, sort_order: 0 }) as never;

const FAELLE = {
  'status-treffer': [
    Status,
    el('status', {
      label: 'Schnittstelle',
      valueColumn: 'z',
      mappings: [{ value: 'ok', label: 'Läuft', color: '#16a34a' }],
    }),
    [{ z: 'ok' }],
  ],
  'status-ohne': [Status, el('status', { valueColumn: 'z' }), [{ z: 'x' }]],
  'status-ohne-farbe': [
    Status,
    el('status', { valueColumn: 'z', mappings: [{ value: 'ok', label: 'L' }] }),
    [{ z: 'ok' }],
  ],
  progress: [
    Progress,
    el('progress', { label: 'Budget', valueColumn: 'v', max: 200, unit: ' €' }),
    [{ v: 50 }],
  ],
  'progress-schwelle': [
    Progress,
    el('progress', { valueColumn: 'v', thresholds: [{ value: 10, color: '#22c55e' }] }),
    [{ v: 50 }],
  ],
  timeline: [
    Timeline,
    el('timeline', { dateColumn: 'd', titleColumn: 't', descriptionColumn: 'b', colorColumn: 'c' }),
    [
      { d: '2026-11-01', t: 'A', b: 'x', c: '#ff0000' },
      { d: '2026-11-02', t: 'B', c: '' },
    ],
  ],
  'timeline-leer': [Timeline, el('timeline', {}), []],
} as const;

/** Produced from `9dcfee39` (before ADR 0495) with the same cases. */
const GEN1_MASTER: Record<keyof typeof FAELLE, string> = {
  'status-treffer':
    '<div class="h-full flex flex-col justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm"><p class="text-sm font-medium text-gray-500 dark:text-gray-400 mb-1.5">Schnittstelle</p><div class="flex items-center gap-2"><span class="w-3 h-3 rounded-full shrink-0" style="background-color:#16a34a"></span><span class="text-sm font-semibold text-gray-900 dark:text-gray-100">Läuft</span></div></div>',
  'status-ohne':
    '<div class="h-full flex flex-col justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm"><div class="flex items-center gap-2"><span class="w-3 h-3 rounded-full shrink-0" style="background-color:#9ca3af"></span><span class="text-sm font-semibold text-gray-900 dark:text-gray-100">x</span></div></div>',
  'status-ohne-farbe':
    '<div class="h-full flex flex-col justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm"><div class="flex items-center gap-2"><span class="w-3 h-3 rounded-full shrink-0"></span><span class="text-sm font-semibold text-gray-900 dark:text-gray-100">L</span></div></div>',
  progress:
    '<div class="h-full flex flex-col justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm"><div class="flex items-baseline justify-between mb-1.5"><span class="text-sm font-medium text-gray-600 dark:text-gray-300">Budget</span><span class="text-sm font-semibold text-gray-900 dark:text-gray-100">50 €</span></div><div class="w-full h-2.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden"><div class="h-full rounded-full transition-all" style="width:25%;background-color:#3b82f6"></div></div></div>',
  'progress-schwelle':
    '<div class="h-full flex flex-col justify-center px-4 py-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm"><div class="flex items-baseline justify-between mb-1.5"><span class="text-sm font-semibold text-gray-900 dark:text-gray-100">50</span></div><div class="w-full h-2.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden"><div class="h-full rounded-full transition-all" style="width:50%;background-color:#22c55e"></div></div></div>',
  timeline:
    '<div class="h-full overflow-auto bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm p-4"><ol class="relative border-l border-gray-200 dark:border-gray-700 ml-2"><li class="mb-5 ml-5 last:mb-0"><span class="absolute -left-[7px] w-3.5 h-3.5 rounded-full border-2 border-white" style="background:#ff0000"></span><time class="text-xs font-medium text-gray-400 dark:text-gray-500">1. Nov. 2026</time><p class="text-sm font-semibold text-gray-800 dark:text-gray-100">A</p><p class="text-sm text-gray-600 dark:text-gray-300">x</p></li><li class="mb-5 ml-5 last:mb-0"><span class="absolute -left-[7px] w-3.5 h-3.5 rounded-full border-2 border-white" style="background:#3b82f6"></span><time class="text-xs font-medium text-gray-400 dark:text-gray-500">2. Nov. 2026</time><p class="text-sm font-semibold text-gray-800 dark:text-gray-100">B</p></li></ol></div>',
  'timeline-leer':
    '<div class="h-full rounded-lg border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800"><div data-leer=""></div></div>',
};

function html(generation: number, C: unknown, element: unknown, initialData: unknown) {
  return renderToStaticMarkup(
    createElement(OptikGenerationBereich, {
      generation,
      children: createElement(C as never, { element, initialData, appId: 1, pageId: 1 } as never),
    })
  );
}

describe('Generation 1 bleibt zeichengleich', () => {
  for (const [name, [C, element, daten]] of Object.entries(FAELLE)) {
    it(name, () => {
      expect(html(1, C, element, daten)).toBe(GEN1_MASTER[name as keyof typeof FAELLE]);
    });
  }
});

describe('Generation 2: Karte, Akzent, Töne', () => {
  it('alle drei stehen auf der Abschnittskarte und tragen kein festes Blau', () => {
    for (const [name, [C, element, daten]] of Object.entries(FAELLE)) {
      const h = html(2, C, element, daten);
      expect(h, name).toContain('data-abschnitt="');
      expect(h, name).not.toContain('#3b82f6');
      expect(h, name).not.toContain('bg-white');
    }
  });

  it('Fortschritt ohne Angabe im Akzent, mit Ton in der Tonfarbe samt Zeichen und Vorlese-Text', () => {
    const [, element, daten] = FAELLE.progress;
    expect(html(2, Progress, element, daten)).toContain(
      'bg-[var(--accent-linie,var(--app-accent,#2563eb))]'
    );
    const mitTon = html(
      2,
      Progress,
      el('progress', { valueColumn: 'v', thresholds: [{ value: 40, tone: 'kritisch' }] }),
      [{ v: 50 }]
    );
    expect(mitTon).toContain('bg-[var(--ton-kritisch)]');
    expect(mitTon).toContain('elements.kachel.ton.kritisch');
    expect(mitTon).toContain('role="progressbar"');
  });

  it('Zustand mit Ton: Zeichen statt Punkt, Vorlese-Text; Hexfarbe ohne Ton bleibt', () => {
    const mitTon = html(
      2,
      Status,
      el('status', {
        valueColumn: 'z',
        mappings: [{ value: 'f', label: 'Gestört', tone: 'kritisch' }],
      }),
      [{ z: 'f' }]
    );
    expect(mitTon).toContain('data-status-ton="kritisch"');
    expect(mitTon).toContain('elements.kachel.ton.kritisch');
    const [, element, daten] = FAELLE['status-treffer'];
    expect(html(2, Status, element, daten)).toContain('background-color:#16a34a');
  });

  it('Verlauf: Ton-Name wird Tonfarbe, Hexfarbe bleibt, ohne Angabe Akzent; Ring in der Kartenfläche', () => {
    const h = html(2, Timeline, el('timeline', { titleColumn: 't', colorColumn: 'c' }), [
      { t: 'A', c: 'warnung' },
      { t: 'B', c: '#ff0000' },
      { t: 'C', c: '' },
    ]);
    expect(h).toContain('bg-[var(--ton-warnung)]');
    expect(h).toContain('background:#ff0000');
    expect(h).toContain('bg-[var(--accent-linie,var(--app-accent,#2563eb))]');
    expect(h).toContain('border-[color:var(--abschnitt-flaeche,var(--surface))]');
    expect(h).not.toContain('border-white');
  });
});

describe('die Regeln, pur', () => {
  it('statusTon: tone vor Ton-Name in color vor Hexfarbe; ohne alles neutral', () => {
    const m = [
      { value: 'a', tone: 'gut', color: '#000000' },
      { value: 'b', color: 'warnung' },
      { value: 'c', color: '#ff0000' },
      { value: 'd' },
    ];
    expect(statusTon('a', m, {})).toBe('gut');
    expect(statusTon('b', m, {})).toBe('warnung');
    expect(statusTon('c', m, {})).toBeNull();
    expect(statusTon('d', m, {})).toBe('neutral');
    expect(statusTon('x', m, { tone: 'info' })).toBe('info');
    expect(statusTon('x', m, { color: '#123456' })).toBeNull();
    expect(statusTon('x', m, {})).toBe('neutral');
  });

  it('fortschrittFarbe: Ton vor freier Farbe vor Akzent', () => {
    expect(fortschrittFarbe(50, { tone: 'gut' })).toEqual({ ton: 'gut' });
    expect(
      fortschrittFarbe(50, { thresholds: [{ value: 40, tone: 'kritisch' }], tone: 'gut' })
    ).toEqual({ ton: 'kritisch' });
    expect(fortschrittFarbe(50, { thresholds: [{ value: 40, color: '#22c55e' }] })).toEqual({
      farbe: '#22c55e',
    });
    expect(fortschrittFarbe(50, {})).toEqual({ akzent: true });
    expect(fortschrittFarbe(50, { thresholds: [{ value: 40, color: 'url(x)' }] })).toEqual({
      akzent: true,
    });
  });

  it('verlaufPunkt: Ton-Name, CSS-Farbe, sonst Akzent', () => {
    expect(verlaufPunkt('kritisch')).toEqual({ ton: 'kritisch' });
    expect(verlaufPunkt(' #ff0000 ')).toEqual({ farbe: '#ff0000' });
    expect(verlaufPunkt('')).toEqual({ akzent: true });
    expect(verlaufPunkt('expression(alert(1))')).toEqual({ akzent: true });
  });
});
