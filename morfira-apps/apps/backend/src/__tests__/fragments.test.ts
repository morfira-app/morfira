import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  substituteParams,
  expandFragments,
  FRAGMENT_REF_KEYS,
  qualifiedFragmentActionName,
  fragmentActionNames,
  type FragmentDef,
  type PageElement,
  type LayoutItem,
} from '../services/fragments.js';

describe('substituteParams (B8)', () => {
  it('replaces ${param.KEY} in string leaves (config + data_source), keeps other types', () => {
    const out = substituteParams(
      { title: 'Liste: ${param.name}', endpoint: '/api/${param.ep}?limit=10', n: 5, on: true },
      { name: 'Modelle', ep: 'models' }
    );
    expect(out).toEqual({ title: 'Liste: Modelle', endpoint: '/api/models?limit=10', n: 5, on: true });
  });

  it('substitutes a missing param with empty string', () => {
    expect(substituteParams('x=${param.gone}', {})).toBe('x=');
  });

  it('recurses into arrays and nested objects', () => {
    expect(substituteParams({ a: [{ b: '${param.k}' }] }, { k: 'v' })).toEqual({ a: [{ b: 'v' }] });
  });

  it('whole-value: an exact ${param.X} yields the structured value (array/object/number/bool)', () => {
    const fields = [{ name: 'name', type: 'text' }, { name: 'kind', type: 'select' }];
    expect(substituteParams({ fields: '${param.fields}' }, { fields })).toEqual({ fields });
    expect(substituteParams('${param.n}', { n: 42 })).toBe(42);
    expect(substituteParams('${param.on}', { on: true })).toBe(true);
    expect(substituteParams('${param.o}', { o: { a: 1 } })).toEqual({ a: 1 });
  });

  it('interpolation embeds a structured value as JSON, a string verbatim', () => {
    expect(substituteParams('x=${param.o}', { o: { a: 1 } })).toBe('x={"a":1}');
    expect(substituteParams('pre ${param.s} post', { s: 'S' })).toBe('pre S post');
  });

  it('a missing exact param yields empty string (no crash)', () => {
    expect(substituteParams('${param.gone}', {})).toBe('');
  });
});

const frag: FragmentDef = {
  params: [{ key: 'name' }, { key: 'ep', default: 'items' }],
  elements: [
    { element_type: 'markdown', ref_name: 'hd', config: { content: '# ${param.name}' }, data_source: null },
    {
      element_type: 'table',
      ref_name: 'tbl',
      config: { columns: [{ field: 'id' }] },
      data_source: { type: 'api', endpoint: '/api/${param.ep}' },
    },
  ],
  layout: [
    { ref: 'hd', x: 0, y: 0, w: 12, h: 1 },
    { ref: 'tbl', x: 0, y: 1, w: 12, h: 4 },
  ],
};

function el(id: number, type: string, config: Record<string, unknown> = {}): PageElement {
  return { id, element_type: type, ref_name: `e${id}`, config, data_source: null };
}

describe('expandFragments (B8)', () => {
  const fragments = new Map([['resource', frag]]);

  it('expands a fragment reference into its (param-substituted) elements + layout', () => {
    const elements: PageElement[] = [
      el(1, 'markdown'),
      { id: 2, element_type: 'fragment', ref_name: 'r', config: { fragmentName: 'resource', params: { name: 'Modelle', ep: 'models' } }, data_source: null },
    ];
    const layout: LayoutItem[] = [
      { elementId: 1, x: 0, y: 0, w: 12, h: 1 },
      { elementId: 2, x: 0, y: 5, w: 12, h: 5 },
    ];
    const out = expandFragments(elements, layout, fragments);

    // Real element kept, fragment replaced by its two elements (negative synthetic ids).
    expect(out.elements.map((e) => e.id)).toEqual([1, -(2 * 100 + 1), -(2 * 100 + 2)]);
    const [, md, tbl] = out.elements;
    expect(md!.ref_name).toBe('r__hd');
    expect(md!.config['content']).toBe('# Modelle');
    expect((tbl!.data_source as Record<string, unknown>)['endpoint']).toBe('/api/models');

    // Fragment layout offset by the reference slot (y+5); real element's layout untouched.
    expect(out.layoutItems).toEqual([
      { elementId: 1, x: 0, y: 0, w: 12, h: 1 },
      { elementId: -(2 * 100 + 1), x: 0, y: 5, w: 12, h: 1 },
      { elementId: -(2 * 100 + 2), x: 0, y: 6, w: 12, h: 4 },
    ]);
  });

  it('Höhe nach Inhalt reist mit auf die Seite — und nur, wo das Fragment sie setzt (ADR 0454)', () => {
    const mitInhalt = new Map([
      [
        'resource',
        {
          ...frag,
          layout: [
            { ref: 'hd', x: 0, y: 0, w: 12, h: 1 },
            { ref: 'tbl', x: 0, y: 1, w: 12, h: 4, fitContent: true },
          ],
        },
      ],
    ]);
    const out = expandFragments(
      [{ id: 7, element_type: 'fragment', ref_name: 'r', config: { fragmentName: 'resource', params: { name: 'X' } }, data_source: null }],
      [{ elementId: 7, x: 0, y: 2, w: 12, h: 6 }],
      mitInhalt
    );
    expect(out.layoutItems).toEqual([
      { elementId: -(7 * 100 + 1), x: 0, y: 2, w: 12, h: 1 },
      { elementId: -(7 * 100 + 2), x: 0, y: 3, w: 12, h: 4, fitContent: true },
    ]);
  });

  it('uses a param default when the reference omits it', () => {
    const elements: PageElement[] = [
      { id: 3, element_type: 'fragment', ref_name: 'r2', config: { fragmentName: 'resource', params: { name: 'X' } }, data_source: null },
    ];
    const out = expandFragments(elements, [{ elementId: 3, x: 0, y: 0, w: 12, h: 6 }], fragments);
    const tbl = out.elements.find((e) => e.ref_name === 'r2__tbl')!;
    expect((tbl.data_source as Record<string, unknown>)['endpoint']).toBe('/api/items'); // default ep
  });

  it('drops an unknown fragment reference (element + layout gone)', () => {
    const out = expandFragments(
      [{ id: 4, element_type: 'fragment', ref_name: 'r', config: { fragmentName: 'nope' }, data_source: null }],
      [{ elementId: 4, x: 0, y: 0, w: 12, h: 1 }],
      fragments
    );
    expect(out.elements).toEqual([]);
    expect(out.layoutItems).toEqual([]);
  });
});

// Actions in fragments: fragment element configs reference actions by name; expandFragments binds
// them via the actionIdFor resolver to the materialized `<fragment>::<action>` ids (late binding).
const crud: FragmentDef = {
  params: [{ key: 'resource' }],
  elements: [
    {
      element_type: 'record-form',
      ref_name: 'form',
      config: { _submitActionName: 'create', submitParams: { resource: '${param.resource}' } },
      data_source: null,
    },
    {
      element_type: 'table',
      ref_name: 'list',
      config: {
        options: {
          rowActions: [
            { type: 'run_action', label: 'Löschen', _actionName: 'delete', params: { resource: '${param.resource}', id: '${row.id}' } },
          ],
        },
      },
      data_source: { type: 'api', endpoint: '/api/v1/admin/${param.resource}' },
    },
  ],
  layout: [
    { ref: 'form', x: 0, y: 0, w: 12, h: 4 },
    { ref: 'list', x: 0, y: 4, w: 12, h: 6 },
  ],
};

describe('expandFragments — Actions in Fragmenten', () => {
  const fragments = new Map([['crud', crud]]);
  const ref = (id: number, resource: string): PageElement => ({
    id,
    element_type: 'fragment',
    ref_name: 'cc',
    config: { fragmentName: 'crud', params: { resource } },
    data_source: null,
  });
  // Resolver as in page-service: reads via the full app action map by `<fragment>::<action>`.
  const actByName: Record<string, number> = { 'crud::create': 42, 'crud::delete': 43 };
  const resolve = (frag: string, local: string) => actByName[`${frag}::${local}`];

  it('binds _submitActionName / rowAction _actionName to materialised ids, substitutes ${param}', () => {
    const out = expandFragments([ref(2, 'models')], [{ elementId: 2, x: 0, y: 0, w: 12, h: 10 }], fragments, resolve);
    const form = out.elements.find((e) => e.ref_name === 'cc__form')!;
    const list = out.elements.find((e) => e.ref_name === 'cc__list')!;

    // record-form: _submitActionName → submitActionId (materialized), submitParams param substituted.
    expect(form.config['submitActionId']).toBe(42);
    expect(form.config['_submitActionName']).toBeUndefined();
    expect((form.config['submitParams'] as Record<string, unknown>)['resource']).toBe('models');

    // table rowAction: _actionName → actionId; ${param.resource} substituted, ${row.id} left for runtime.
    const rowAction = (list.config['options'] as { rowActions: Record<string, unknown>[] }).rowActions[0]!;
    expect(rowAction['actionId']).toBe(43);
    expect(rowAction['_actionName']).toBeUndefined();
    expect((rowAction['params'] as Record<string, string>)['resource']).toBe('models');
    expect((rowAction['params'] as Record<string, string>)['id']).toBe('${row.id}');
    // data_source param substituted too.
    expect((list.data_source as Record<string, unknown>)['endpoint']).toBe('/api/v1/admin/models');
  });

  it('namespaces intra-fragment reloadRefs and ${page.elements.*} to the instance refs', () => {
    const withRefs = new Map<string, FragmentDef>([
      ['crud', {
        params: [{ key: 'resource' }],
        elements: [
          { element_type: 'table', ref_name: 'list', config: { options: { rowActions: [{ _actionName: 'delete', reloadRefs: ['list'] }] } }, data_source: null },
          { element_type: 'record-form', ref_name: 'form', config: { _submitActionName: 'create', reloadRefs: 'list, other', hint: 'sum ${page.elements.list.value}' }, data_source: null },
        ],
      }],
    ]);
    const out = expandFragments([ref(2, 'models')], [{ elementId: 2, x: 0, y: 0, w: 12, h: 10 }], withRefs, resolve);
    const list = out.elements.find((e) => e.ref_name === 'cc__list')!;
    const form = out.elements.find((e) => e.ref_name === 'cc__form')!;
    // rowAction reloadRefs: local "list" → namespaced "cc__list"
    expect(((list.config['options'] as { rowActions: Record<string, unknown>[] }).rowActions[0]!)['reloadRefs']).toEqual(['cc__list']);
    // record-form reloadRefs (comma string): known "list" mapped, unknown "other" stays
    expect(form.config['reloadRefs']).toBe('cc__list,other');
    // ${page.elements.list...} → ${page.elements.cc__list...}
    expect(form.config['hint']).toBe('sum ${page.elements.cc__list.value}');
  });

  it('namespaces resultMappings — an action result must reach the renamed element', () => {
    // The values are refs, the keys run variables. Without the mapping the action ran and the
    // result arrived nowhere — silently, because a mapping to an unknown element is
    // not an error. Found only when a fragment used it for the first time.
    const withResult = new Map<string, FragmentDef>([
      ['crud', {
        elements: [
          { element_type: 'table', ref_name: 'list', config: { options: { rowActions: [
            { _actionName: 'test', resultMappings: { resp: 'out', andere: 'unbekannt' } },
          ] } }, data_source: null },
          { element_type: 'json', ref_name: 'out', config: {}, data_source: null },
        ],
      }],
    ]);
    const out = expandFragments([ref(2, 'models')], [{ elementId: 2, x: 0, y: 0, w: 12, h: 10 }], withResult, resolve);
    const list = out.elements.find((e) => e.ref_name === 'cc__list')!;
    const rowAction = (list.config['options'] as { rowActions: Record<string, unknown>[] }).rowActions[0]!;
    // Known target mapped, unknown stays (as with reloadRefs).
    expect(rowAction['resultMappings']).toEqual({ resp: 'cc__out', andere: 'unbekannt' });
  });

  it('kennt JEDEN Config-Schlüssel, dessen Wert ein ref_name ist', () => {
    // The real guard: `resultMappings` and `valueRef` were both missing from the namespacing,
    // each found on its own — and every time the result was the same: a field that stays empty
    // without an error message. Instead of waiting for the next single case, the
    // **set** is checked against the element interfaces here.
    const elemente = fileURLToPath(new URL('../../../frontend/src/features/elements/', import.meta.url));
    const dateien: string[] = [];
    const sammle = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const pfad = `${dir}/${e.name}`;
        if (e.isDirectory()) sammle(pfad);
        else if (/^[A-Z].*\.tsx$/.test(e.name)) dateien.push(pfad);
      }
    };
    sammle(elemente);
    expect(dateien.length, 'Element-Komponenten gefunden').toBeGreaterThan(30);

    // Convention: a config field whose value is a ref is named `…Ref`.
    const gefunden = new Set<string>();
    for (const datei of dateien) {
      for (const m of readFileSync(datei, 'utf8').matchAll(/^\s{2}(\w+Ref)\??:\s*string/gm)) {
        gefunden.add(m[1]!);
      }
    }
    expect(gefunden.size, 'Ref-Felder in den Element-Configs').toBeGreaterThan(2);

    const fehlend = [...gefunden].filter((k) => !FRAGMENT_REF_KEYS.has(k));
    expect(fehlend, 'Ref-Schlüssel, die das Fragment-Namespacing nicht kennt').toEqual([]);
  });

  it('namespaces valueRef — ein Anzeige-Element muss auf das umbenannte Ziel zeigen', () => {
    // The same class as `resultMappings`: a ref the translation did not know. The
    // `json` element reads the registered value of its `valueRef`; if that points after
    // expansion to the old name, the field stays empty — without an error message.
    const withValueRef = new Map<string, FragmentDef>([
      ['crud', {
        elements: [
          { element_type: 'json', ref_name: 'out', config: { valueRef: 'out', valuePath: 'body' }, data_source: null },
          { element_type: 'json', ref_name: 'fremd', config: { valueRef: 'gibt-es-nicht' }, data_source: null },
        ],
      }],
    ]);
    const out = expandFragments([ref(2, 'models')], [{ elementId: 2, x: 0, y: 0, w: 12, h: 10 }], withValueRef, resolve);
    const eigen = out.elements.find((e) => e.ref_name === 'cc__out')!;
    expect(eigen.config['valueRef']).toBe('cc__out');
    expect(eigen.config['valuePath']).toBe('body'); // untouched
    // Unknown target stays (as with reloadRefs) instead of silently disappearing.
    const fremd = out.elements.find((e) => e.ref_name === 'cc__fremd')!;
    expect(fremd.config['valueRef']).toBe('gibt-es-nicht');
  });

  it('namespaces submitRef, payloadRef und clearRefs — Enter, Nutzlast und Leeren zeigen aufs eigene Element (ADR 0197)', () => {
    const frag = new Map<string, FragmentDef>([
      ['crud', {
        elements: [
          { element_type: 'input', ref_name: 'feld', config: { submitRef: 'knopf' }, data_source: null },
          {
            element_type: 'button',
            ref_name: 'knopf',
            config: { payloadRef: 'feld', clearRefs: ['feld'], action: { type: 'run_action' } },
            data_source: null,
          },
        ],
      }],
    ]);
    const out = expandFragments([ref(2, 'models')], [{ elementId: 2, x: 0, y: 0, w: 12, h: 10 }], frag, resolve);
    expect(out.elements.find((e) => e.ref_name === 'cc__feld')!.config['submitRef']).toBe('cc__knopf');
    const knopf = out.elements.find((e) => e.ref_name === 'cc__knopf')!;
    expect(knopf.config['payloadRef']).toBe('cc__feld');
    expect(knopf.config['clearRefs']).toEqual(['cc__feld']);
  });

  it('the same shared action serves another instance with its own resource', () => {
    const out = expandFragments([ref(5, 'budgets')], [{ elementId: 5, x: 0, y: 0, w: 12, h: 10 }], fragments, resolve);
    const list = out.elements.find((e) => e.ref_name === 'cc__list')!;
    const rowAction = (list.config['options'] as { rowActions: Record<string, unknown>[] }).rowActions[0]!;
    expect(rowAction['actionId']).toBe(43); // the same shared delete action
    expect((rowAction['params'] as Record<string, string>)['resource']).toBe('budgets');
  });

  it('drops an unresolved action reference gracefully when the resolver returns undefined (no crash)', () => {
    const out = expandFragments([ref(2, 'models')], [{ elementId: 2, x: 0, y: 0, w: 12, h: 10 }], fragments, () => undefined);
    const form = out.elements.find((e) => e.ref_name === 'cc__form')!;
    // If the materialization is missing, the reference is dropped (as with the import) instead of crashing.
    expect(form.config['submitActionId']).toBeUndefined();
    expect(form.config['_submitActionName']).toBeUndefined();
  });

  it('without a resolver, action-name refs are left untouched (B8 back-compat)', () => {
    const out = expandFragments([ref(2, 'models')], [{ elementId: 2, x: 0, y: 0, w: 12, h: 10 }], fragments);
    const form = out.elements.find((e) => e.ref_name === 'cc__form')!;
    expect(form.config['_submitActionName']).toBe('create');
    expect(form.config['submitActionId']).toBeUndefined();
  });
});

// Conditional fragment contents: `when` (element) + `_when` (array entry) depending on the instance param.
describe('expandFragments — konditionale Inhalte (_when/when)', () => {
  const cond: FragmentDef = {
    params: [{ key: 'editable', default: 'false' }],
    elements: [
      {
        element_type: 'table',
        ref_name: 'list',
        config: {
          options: {
            rowActions: [
              { _actionName: 'edit', label: 'Bearbeiten', _when: '${param.editable}' },
              { _actionName: 'delete', label: 'Löschen' },
            ],
          },
        },
        data_source: null,
      },
      { element_type: 'record-form', ref_name: 'edit_form', when: '${param.editable}', config: { _submitActionName: 'update' }, data_source: null },
    ],
    layout: [{ ref: 'list', x: 0, y: 0, w: 12, h: 6 }, { ref: 'edit_form', x: 0, y: 6, w: 12, h: 4 }],
  };
  const frags = new Map([['crud', cond]]);
  const ref = (id: number, editable: string): PageElement => ({ id, element_type: 'fragment', ref_name: 'cc', config: { fragmentName: 'crud', params: { editable } }, data_source: null });

  it('editable=false: drops the edit element and the edit rowAction', () => {
    const out = expandFragments([ref(2, 'false')], [{ elementId: 2, x: 0, y: 0, w: 12, h: 10 }], frags);
    expect(out.elements.find((e) => e.ref_name === 'cc__edit_form')).toBeUndefined();
    const list = out.elements.find((e) => e.ref_name === 'cc__list')!;
    const labels = (list.config['options'] as { rowActions: Record<string, unknown>[] }).rowActions.map((a) => a['label']);
    expect(labels).toEqual(['Löschen']); // edit rowAction removed, _when key stripped
    // no layout entry for the dropped edit_form
    expect(out.layoutItems.some((l) => l.elementId === out.elements.find((e) => e.ref_name === 'cc__edit_form')?.id)).toBe(false);
  });

  it('editable=true: keeps the edit element and both rowActions (no _when leaks through)', () => {
    const out = expandFragments([ref(3, 'true')], [{ elementId: 3, x: 0, y: 0, w: 12, h: 10 }], frags);
    expect(out.elements.find((e) => e.ref_name === 'cc__edit_form')).toBeTruthy();
    const list = out.elements.find((e) => e.ref_name === 'cc__list')!;
    const ras = (list.config['options'] as { rowActions: Record<string, unknown>[] }).rowActions;
    expect(ras.map((a) => a['label'])).toEqual(['Bearbeiten', 'Löschen']);
    expect(ras.every((a) => !('_when' in a))).toBe(true);
  });
});

// dialog-in-fragment: children (child refs) → synthetic ids; event names namespaced per instance.
describe('expandFragments — dialog/children + Events', () => {
  const drawer: FragmentDef = {
    params: [{ key: 'resource' }],
    elements: [
      { element_type: 'button', ref_name: 'btn', config: { action: { type: 'emit_event', eventName: 'open-new' }, label: 'Neu' }, data_source: null },
      { element_type: 'dialog', ref_name: 'dlg', config: { variant: 'drawer', openEvent: 'open-new', closeEvent: 'close-new', children: ['form'] }, data_source: null },
      { element_type: 'record-form', ref_name: 'form', config: { _submitActionName: 'create' }, data_source: null },
    ],
    layout: [{ ref: 'btn', x: 0, y: 0, w: 3, h: 1 }, { ref: 'dlg', x: 0, y: 1, w: 1, h: 1 }],
  };
  const frags = new Map([['crud', drawer]]);
  const mkRef = (id: number): PageElement => ({ id, element_type: 'fragment', ref_name: `i${id}`, config: { fragmentName: 'crud', params: { resource: 'x' } }, data_source: null });

  it('remaps dialog children to synthetic ids and namespaces events per instance', () => {
    const out = expandFragments([mkRef(2)], [{ elementId: 2, x: 0, y: 0, w: 12, h: 4 }], frags);
    const dlg = out.elements.find((e) => e.ref_name === 'i2__dlg')!;
    const form = out.elements.find((e) => e.ref_name === 'i2__form')!;
    // children: local "form" → synthetic id of the form
    expect(dlg.config['children']).toEqual([form.id]);
    // Events with instance prefix (emitter + listener consistent)
    const btn = out.elements.find((e) => e.ref_name === 'i2__btn')!;
    expect((btn.config['action'] as Record<string, unknown>)['eventName']).toBe('i2__open-new');
    expect(dlg.config['openEvent']).toBe('i2__open-new');
    expect(dlg.config['closeEvent']).toBe('i2__close-new');
  });

  it('two instances get distinct event names (no cross-talk)', () => {
    const out = expandFragments(
      [mkRef(2), mkRef(3)],
      [{ elementId: 2, x: 0, y: 0, w: 12, h: 4 }, { elementId: 3, x: 0, y: 4, w: 12, h: 4 }],
      frags
    );
    const dlg2 = out.elements.find((e) => e.ref_name === 'i2__dlg')!;
    const dlg3 = out.elements.find((e) => e.ref_name === 'i3__dlg')!;
    expect(dlg2.config['openEvent']).toBe('i2__open-new');
    expect(dlg3.config['openEvent']).toBe('i3__open-new');
    // children each point to the OWN form
    expect(dlg2.config['children']).toEqual([out.elements.find((e) => e.ref_name === 'i2__form')!.id]);
    expect(dlg3.config['children']).toEqual([out.elements.find((e) => e.ref_name === 'i3__form')!.id]);
  });
});

// Naming convention `<fragment>::<action>` — one place for import (materialization), export (filter,
// so that the materialized actions do not travel twice) and render (binding).
describe('qualifiedFragmentActionName / fragmentActionNames', () => {
  it('qualifies as <fragment>::<action>', () => {
    expect(qualifiedFragmentActionName('crud', 'create')).toBe('crud::create');
  });

  it('collects every fragment action name for the export filter', () => {
    const set = fragmentActionNames([
      { name: 'crud', config: { actions: [{ name: 'create' }, { name: 'delete' }] } },
      { name: 'info', config: { elements: [] } }, // without actions
      { name: 'x', config: null },
    ]);
    expect(set).toEqual(new Set(['crud::create', 'crud::delete']));
  });
});
