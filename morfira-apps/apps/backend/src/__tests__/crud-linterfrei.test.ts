import { describe, it, expect } from 'vitest';
import {
  collectAddRowIssues,
  collectCreateProblems,
  collectDesignProblems,
  collectionModels,
  collectOberflaechenHinweise,
  type CheckedColumn,
  type FormatFeld,
} from '@morfira/builder-shared';
import type { CrudForm } from '@morfira/zod-schemas';
import { buildCrudPage, CRUD_SPALTEN_IMMER } from '../services/crud-generator.js';

/**
 * ADR 0496 (follow-up app look C3): what `generate_crud_page` builds, the interface linter
 * (ADR 0486) does not report. Before, every generated page immediately got two hints (no empty text, delete as the
 * only row action) and from nine fields a third (too many columns) — the assistant built a
 * page and had to repair it right away.
 */

/** A data model as the guide demands it: readable choice values, units, labels. */
const FELDER = [
  { name: 'nr', type: 'text', label: 'Nr.' },
  {
    name: 'kunde',
    type: 'reference',
    label: 'Kunde',
    reference: { collection: 'kunden', display: 'name' },
  },
  { name: 'titel', type: 'text', label: 'Titel', required: true },
  { name: 'status', type: 'select', label: 'Status', options: ['Offen', 'In Arbeit', 'Erledigt'] },
  { name: 'faellig_am', type: 'date', label: 'Fällig am' },
  { name: 'betrag', type: 'number', label: 'Betrag', unit: '€' },
  { name: 'rabatt', type: 'number', label: 'Rabatt', unit: '%' },
  { name: 'stunden', type: 'number', label: 'Stunden', unit: 'h' },
  { name: 'dringend', type: 'boolean', label: 'Dringend' },
  { name: 'notiz', type: 'text', label: 'Notiz' },
] as const;

function seite(form: CrudForm, felder: readonly Record<string, unknown>[] = FELDER) {
  const spec = buildCrudPage('auftraege', felder, { form, icon: 'boxicons:bx-briefcase' });
  const elements = spec.elements.map((e, i) => ({
    id: i + 1,
    type: e.elementType,
    ref: e.refName,
    config: e.config,
    dataSource: e.dataSource ?? undefined,
  }));
  const layouts = Object.fromEntries(
    Object.entries(spec.layouts).map(([bp, l]) => [
      bp,
      { ...l, items: l.items.map(({ index, ...rest }) => ({ ...rest, elementId: index + 1 })) },
    ])
  );
  return { spec, elements, layouts };
}

const FORMEN: CrudForm[] = ['list', 'dialog', 'master-detail'];

describe('generate_crud_page baut linterfrei', () => {
  for (const form of FORMEN) {
    for (const generation of [1, 2]) {
      it(`${form}, Generation ${generation}: keine Oberflächen- und keine Design-Hinweise`, () => {
        const { spec, elements, layouts } = seite(form);
        const felder = new Map<string, readonly FormatFeld[]>([
          ['auftraege', FELDER as unknown as FormatFeld[]],
        ]);
        const hinweise = collectOberflaechenHinweise(elements, layouts, {
          generation,
          felder,
          menue: {
            seiten: [
              { slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
              { slug: 'kunden', meta: { title: 'Kunden' } },
              { slug: 'auftraege', meta: spec.meta },
            ],
            seite: 'auftraege',
          },
        });
        expect(hinweise.map((h) => h.messageKey)).toEqual([]);
        // Counter-check of the menu rule in the same setup: the page without an icon is reported.
        const ohneIcon = collectOberflaechenHinweise(elements, layouts, {
          generation,
          menue: {
            seiten: [
              { slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
              { slug: 'auftraege', meta: { ...spec.meta, icon: undefined } },
            ],
            seite: 'auftraege',
          },
        });
        expect(ohneIcon.map((h) => h.messageKey)).toEqual(['problems.menuPageWithoutIcon']);
        const design = collectDesignProblems(
          elements.map(({ id, type, ref, config }) => ({ id, type, ref, config })),
          layouts as never,
          undefined,
          { generation, seitenMeta: spec.meta as never }
        );
        expect(design.map((p) => p.messageKey)).toEqual([]);
      });
    }
  }

  it('Liste: Leertext, Löschen nur als Symbol, jede Spalte außer der ersten weichend (GL11)', () => {
    const { spec } = seite('list');
    const options = (spec.elements[0]!.config['options'] ?? {}) as Record<string, unknown>;
    expect(options['emptyText']).toBe('Noch nichts in „Auftraege“ erfasst.');
    expect(options['rowActions']).toEqual([
      { type: 'run_action', builtin: 'record_delete', iconOnly: true },
    ]);
    expect(options['responsive']).toBe(true);
    const spalten = spec.elements[0]!.config['columns'] as Array<Record<string, unknown>>;
    // Only the first column is always shown — before (ADR 0496) the first seven.
    expect(spalten.filter((s) => s['responsivePriority'] === undefined)).toHaveLength(1);
    expect(spalten[0]!['responsivePriority']).toBeUndefined();
    expect(spalten.slice(1).every((s) => typeof s['responsivePriority'] === 'number')).toBe(true);
  });

  it('wenige Felder: keine weichenden Spalten, kein responsive', () => {
    const { spec } = seite('list', FELDER.slice(0, CRUD_SPALTEN_IMMER));
    const options = (spec.elements[0]!.config['options'] ?? {}) as Record<string, unknown>;
    expect(options['responsive']).toBeUndefined();
    const spalten = spec.elements[0]!.config['columns'] as Array<Record<string, unknown>>;
    expect(spalten.some((s) => s['responsivePriority'] !== undefined)).toBe(false);
  });
});

describe('generate_crud_page baut Seiten, die speichern können (ADR 0641)', () => {
  /** The order needs its customer — the case in which every generated page used to fail (BP1). */
  const pflichtKunde = FELDER.map((f) => (f.name === 'kunde' ? { ...f, required: true } : f));
  const models = collectionModels([{ collection: 'auftraege', fields: pflichtKunde }]);

  for (const form of ['list', 'dialog'] as const) {
    it(`${form}: fragt nach dem Pflichtverweis, ohne dass das Fenster etwas ergänzen muss`, () => {
      const { elements } = seite(form, pflichtKunde);
      const config = elements[0]!.config as {
        columns: CheckedColumn[];
        options: { editing: { addRow: { mode?: 'dialog' | 'inline'; builtin: string } } };
      };
      expect(config.columns.find((c) => c.field === 'kunde_label')?.edit).toEqual({
        editable: true,
        inputType: 'reference',
        required: true,
      });
      const { mode = 'dialog', builtin } = config.options.editing.addRow;
      expect(
        collectAddRowIssues({
          columns: config.columns,
          mode,
          builtin,
          collection: 'auftraege',
          schema: models.get('auftraege'),
        })
      ).toEqual([]);
    });
  }

  it('meldet in keiner Bauform ein Speichern, das nie gelingen kann', () => {
    for (const form of FORMEN) {
      const elements = seite(form, pflichtKunde).elements.map((e) => ({ ...e, ref_name: e.ref }));
      expect(collectCreateProblems(elements, models)).toEqual([]);
    }
  });
});
