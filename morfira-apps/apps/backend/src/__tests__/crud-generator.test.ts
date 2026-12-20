import { describe, it, expect } from 'vitest';
import { collectDesignProblems, type DesignLayouts } from '@morfira/builder-shared';
import { CRUD_FORMS } from '@morfira/zod-schemas';
import {
  buildCrudPage,
  crudSlugBase,
  crudTitle,
  freeSlug,
  CRUD_DETAIL_REF,
  CRUD_LIST_REF,
  type CrudPageSpec,
} from '../services/crud-generator.js';

const fields = [
  { name: 'ip', type: 'text', required: true },
  { name: 'host', type: 'text' },
  { name: 'aktiv', type: 'boolean' },
];

/** The spec as the design linter sees a saved page (index → ID). */
function designView(spec: CrudPageSpec) {
  const elements = spec.elements.map((e, i) => ({
    id: i + 1,
    type: e.elementType,
    ref: e.refName,
  }));
  const layouts: DesignLayouts = {};
  for (const bp of ['default', 'tablet', 'mobile'] as const) {
    const { items, fit } = spec.layouts[bp];
    layouts[bp] = {
      items: items.map(({ index, ...pos }) => ({ elementId: index + 1, ...pos })),
      ...(fit ? { fit } : {}),
    };
  }
  return { elements, layouts };
}

describe('crud-generator (ADR 0261)', () => {
  it('erzeugt keine eigenen Aktionen und keine zweite Seite — die Tabelle kann alles selbst', () => {
    const spec = buildCrudPage('ip_adressen', fields, { form: 'list' });
    expect(spec.elements.map((e) => e.elementType)).toEqual(['table']);
    const table = spec.elements[0]!;
    expect(table.refName).toBe(CRUD_LIST_REF);
    expect(table.dataSource).toEqual({ type: 'record', collection: 'ip_adressen' });
    expect(table.config['options']).toEqual({
      // Empty text and delete as an icon (ADR 0496): linter-free from the start.
      emptyText: 'Noch nichts in „Ip adressen“ erfasst.',
      rowActions: [{ type: 'run_action', builtin: 'record_delete', iconOnly: true }],
      editing: {
        saveBuiltin: 'record_save_cell',
        addRow: { mode: 'inline', builtin: 'record_create' },
      },
    });
    // No action ID anywhere: before, every click left behind a delete action.
    expect(JSON.stringify(spec)).not.toContain('actionId');
  });

  it('„dialog" unterscheidet sich nur im Anlegen: ein Fenster statt der Entwurfszeile', () => {
    const spec = buildCrudPage('ip_adressen', fields, { form: 'dialog' });
    const options = spec.elements[0]!.config['options'] as {
      editing: { addRow: Record<string, unknown> };
    };
    expect(options.editing.addRow).toEqual({ mode: 'dialog', builtin: 'record_create' });
  });

  it('Vorgabe ist „list"', () => {
    expect(buildCrudPage('x', fields)).toEqual(buildCrudPage('x', fields, { form: 'list' }));
  });

  it('bearbeitet auch ohne Schlüsselfeld — die Standard-Aktionen adressieren über record_key', () => {
    const spec = buildCrudPage('ip_adressen', fields);
    const columns = spec.elements[0]!.config['columns'] as Array<Record<string, unknown>>;
    expect(columns.map((c) => c['field'])).toEqual(['ip', 'host', 'aktiv']);
    expect(columns[0]!['edit']).toEqual({ editable: true, inputType: 'text', required: true });
    expect(columns[1]!['filter']).toEqual({ type: 'text' });
  });

  it('macht das Schlüsselfeld nur beim Anlegen bearbeitbar', () => {
    const spec = buildCrudPage('ip_adressen', fields, { keyField: 'ip' });
    const columns = spec.elements[0]!.config['columns'] as Array<Record<string, unknown>>;
    expect(columns[0]!['edit']).toMatchObject({ scope: 'create' });
  });

  it('master-detail: Liste zum Auswählen, Formular lädt die gewählte Zeile', () => {
    const spec = buildCrudPage('ip_adressen', fields, { form: 'master-detail' });
    const [list, detail] = spec.elements;
    expect(list!.config['options']).toEqual({
      emptyText: 'Noch nichts in „Ip adressen“ erfasst.',
      selectable: 'single',
    });
    // The list does not write here — editing happens in the form next to it.
    const columns = list!.config['columns'] as Array<Record<string, unknown>>;
    expect(columns.some((c) => 'edit' in c)).toBe(false);

    expect(detail!.elementType).toBe('record-form');
    expect(detail!.refName).toBe(CRUD_DETAIL_REF);
    // No `fields`: the form generates them from the data model (avoid a second source of truth for fields).
    expect(detail!.config).toEqual({
      collection: 'ip_adressen',
      title: 'Details',
      allowDelete: true,
      clearOnSuccess: true,
      reloadRefs: [CRUD_LIST_REF],
    });
    expect(detail!.dataSource).toEqual({
      type: 'record',
      collection: 'ip_adressen',
      where: [
        {
          field: 'record_key',
          op: 'eq',
          value: `\${page.elements.${CRUD_LIST_REF}.value.record_key}`,
        },
      ],
    });
  });

  it.each(CRUD_FORMS)(
    '„%s" löst Verweise in der Liste auf, damit die Label-Spalte nicht leer bleibt (D16)',
    (form) => {
      const mitVerweis = [
        ...fields,
        { name: 'kunde', type: 'reference', reference: { collection: 'kunden', display: 'name' } },
      ];
      const [list, detail] = buildCrudPage('ip_adressen', mitVerweis, { form }).elements;
      const columns = list!.config['columns'] as Array<Record<string, unknown>>;
      expect(columns.map((c) => c['field'])).toContain('kunde_label');
      expect(list!.dataSource).toMatchObject({ resolveReferences: true });
      // The form edits the foreign key itself — labels would only be ballast there.
      if (detail) expect(detail.dataSource).not.toHaveProperty('resolveReferences');
    }
  );

  it('löst nichts auf, wenn keine Spalte ein Label zeigt', () => {
    const ohneAnzeige = [
      ...fields,
      { name: 'kunde', type: 'reference', reference: { collection: 'kunden' } },
    ];
    const [list] = buildCrudPage('ip_adressen', ohneAnzeige).elements;
    expect(list!.dataSource).toEqual({ type: 'record', collection: 'ip_adressen' });
  });

  it.each(CRUD_FORMS)('„%s" besteht den Design-Linter auf allen Breakpoints', (form) => {
    const { elements, layouts } = designView(buildCrudPage('ip_adressen', fields, { form }));
    expect(collectDesignProblems(elements, layouts)).toEqual([]);
  });

  it.each(CRUD_FORMS)('„%s" platziert jedes Element genau einmal je Breakpoint', (form) => {
    const spec = buildCrudPage('ip_adressen', fields, { form });
    for (const bp of ['default', 'tablet', 'mobile'] as const) {
      const indices = spec.layouts[bp].items.map((i) => i.index).sort();
      expect(indices).toEqual(spec.elements.map((_, i) => i));
    }
    // No work surface on the phone: it squeezed every element down to a few pixels.
    expect(spec.layouts.mobile.fit).toBeUndefined();
  });

  it('nimmt Titel und Menü-Sichtbarkeit aus den Angaben', () => {
    expect(buildCrudPage('ip_adressen', fields).meta).toEqual({
      title: 'Ip adressen',
      pageType: 'standard',
    });
    expect(
      buildCrudPage('ip_adressen', fields, { title: ' IP-Adressen ', showInMenu: false }).meta
    ).toEqual({ title: 'IP-Adressen', pageType: 'standard', showInMenu: false });
  });
});

describe('Titel- und Adressvorschlag', () => {
  it('leitet Titel und Adresse aus dem Tabellennamen ab — ohne Zeitstempel', () => {
    expect(crudTitle('ip_adressen')).toBe('Ip adressen');
    expect(crudSlugBase('ip_adressen')).toBe('ip-adressen');
    expect(crudSlugBase('Bestellungen_Größe')).toBe('bestellungen-groesse');
    expect(crudSlugBase('___')).toBe('liste');
  });

  it('nimmt die erste freie Adresse', () => {
    expect(freeSlug('kunden', new Set())).toBe('kunden');
    expect(freeSlug('kunden', new Set(['kunden', 'kunden-2']))).toBe('kunden-3');
  });
});

describe('Sprache der erzeugten Texte (Mehrsprachigkeit AP5)', () => {
  const texte = (sprache: string) => {
    const spec = buildCrudPage('ip_adressen', fields, { sprache, form: 'master-detail' });
    const liste = spec.elements.find((e) => e.refName === CRUD_LIST_REF)!;
    const detail = spec.elements.find((e) => e.refName === CRUD_DETAIL_REF)!;
    const options = (liste.config as { options: Record<string, unknown> }).options;
    return { leer: options['emptyText'], titel: (detail.config as { title: unknown }).title };
  };

  it('schreibt in der Sprache der bauenden Person', () => {
    expect(texte('en')).toEqual({
      leer: 'Nothing recorded in “Ip adressen” yet.',
      titel: 'Details',
    });
    expect(texte('de').leer).toBe('Noch nichts in „Ip adressen“ erfasst.');
  });
});
