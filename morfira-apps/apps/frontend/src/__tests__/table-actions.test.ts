import { describe, it, expect, vi } from 'vitest';
import {
  normalizeConfirm,
  resolveActionForRow,
  resolveConfirmForRow,
  resolveHeaderParams,
  withOwnReload,
  type TableActionDef,
} from '../features/elements/table/table-actions.js';
import { resolveTokens } from '@morfira/token-resolver';
import { executeElementAction, mapResultVars } from '../features/elements/element-action.js';
import type { PageContextState } from '../features/page-context/page-context-state.js';

vi.mock('../lib/api-client.js', async (original) => ({
  ...(await original<typeof import('../lib/api-client.js')>()),
  api: { post: vi.fn() },
}));

const { api } = await import('../lib/api-client.js');

describe('resolveActionForRow', () => {
  const row = { id: 7, name: 'Bestellung A' };

  it('resolves ${row.*} templates in url and params', () => {
    const action: TableActionDef = {
      type: 'navigate',
      url: '/app/orders/${row.id}',
      params: { ORDER_ID: '${row.id}', LABEL: '${row.name}' },
    };
    const resolved = resolveActionForRow(action, row);
    expect(resolved.action).toEqual({ type: 'navigate', url: '/app/orders/7' });
    expect(resolved.extraParams).toEqual({ ORDER_ID: '7', LABEL: 'Bestellung A' });
  });

  it('passes actionId/eventName through untouched', () => {
    const resolved = resolveActionForRow(
      { type: 'run_action', actionId: 3, params: { ID: '${row.id}' } },
      row
    );
    expect(resolved.action).toEqual({ type: 'run_action', actionId: 3 });
    expect(resolved.extraParams).toEqual({ ID: '7' });
  });

  it('carries resultMappings into the resolved action', () => {
    const resolved = resolveActionForRow(
      { type: 'run_action', actionId: 3, resultMappings: { NEW_ID: 'detail' } },
      row
    );
    expect(resolved.action.resultMappings).toEqual({ NEW_ID: 'detail' });
  });
});

describe('mapResultVars', () => {
  it('maps only vars that exist and skips empty keys/refs', () => {
    const applied = mapResultVars(
      { NEW_ID: 42, TOTAL: 99, EMPTY_REF: 1 },
      { NEW_ID: 'detail', MISSING: 'kpi', EMPTY_REF: '', '': 'x' }
    );
    expect(applied).toEqual([{ targetRef: 'detail', value: 42 }]);
  });

  it('follows a dotted path into the envelope of a request (Seite „Bücher")', () => {
    const vars = {
      buch: { status: 200, ok: true, body: { items: [{ volumeInfo: { title: 'Momo' } }] } },
    };
    expect(
      mapResultVars(vars, {
        'buch.body.items.0.volumeInfo.title': 'titel',
        'buch.body.items.0.volumeInfo.publisher': 'verlag',
      })
    ).toEqual([{ targetRef: 'titel', value: 'Momo' }]);
  });

  it('prefers a literal key over a path of the same spelling', () => {
    expect(mapResultVars({ 'a.b': 1, a: { b: 2 } }, { 'a.b': 'x' })).toEqual([
      { targetRef: 'x', value: 1 },
    ]);
  });

  it('preserves non-string values untouched', () => {
    const rows = [{ id: 1 }];
    expect(mapResultVars({ ROWS: rows }, { ROWS: 'liste' })).toEqual([
      { targetRef: 'liste', value: rows },
    ]);
  });
});

describe('resolveConfirmForRow', () => {
  it('resolves row templates in title and text', () => {
    const confirm = resolveConfirmForRow(
      { title: 'Löschen?', text: '„${row.name}" wirklich löschen?' },
      { name: 'Eintrag X' }
    );
    expect(confirm.text).toBe('„Eintrag X" wirklich löschen?');
  });

  it('returns the confirm untouched without a row', () => {
    const confirm = { title: 'T', text: '${row.name}' };
    expect(resolveConfirmForRow(confirm, undefined)).toEqual(confirm);
  });
});

function makeCtx(): {
  ctx: PageContextState;
  emitted: Array<[string, unknown]>;
  registered: Array<[string, unknown]>;
} {
  const emitted: Array<[string, unknown]> = [];
  const registered: Array<[string, unknown]> = [];
  const ctx = {
    resolve: (tpl: string) => tpl.replace('${app.NAME}', 'demo'),
    getTree: () => ({
      app: { APP_ID: 5 },
      page: { PAGE_ID: 2, elements: {} },
      params: { EXISTING: 'x' },
      flow: {},
      user: {},
      sys: {},
    }),
    register: (refName: string, value: unknown) => registered.push([refName, value]),
    bus: { emit: (name: string, payload: unknown) => emitted.push([name, payload]) },
  } as unknown as PageContextState;
  return { ctx, emitted, registered };
}

describe('executeElementAction', () => {
  // No beforeEach mock clearing: vitest 3 flags the sync-throw mock as an unhandled
  // error when cleared between tests. Each test sets its own implementation instead.

  it('navigate resolves page tokens and calls the router', async () => {
    const { ctx } = makeCtx();
    const navigate = vi.fn();
    await executeElementAction({ type: 'navigate', url: '/x/${app.NAME}' }, { ctx, navigate });
    expect(navigate).toHaveBeenCalledWith({ to: '/x/demo' });
  });

  it('emit_event carries payload and source onto the bus', async () => {
    const { ctx, emitted } = makeCtx();
    await executeElementAction(
      { type: 'emit_event', eventName: 'row-picked' },
      { ctx, navigate: vi.fn(), source: 'tbl', payload: { id: 1 } }
    );
    expect(emitted).toEqual([
      ['custom', { name: 'row-picked', payload: { id: 1 }, source: 'tbl' }],
    ]);
  });

  it('run_action merges extraParams over the page params', async () => {
    const { ctx, emitted } = makeCtx();
    vi.mocked(api.post).mockResolvedValue({
      data: { runId: 1, status: 'success', events: [] },
    });
    await executeElementAction(
      { type: 'run_action', actionId: 9 },
      { ctx, navigate: vi.fn(), extraParams: { ORDER_ID: '7' } }
    );
    expect(api.post).toHaveBeenCalledWith(
      '/api/apps/5/actions/9/run',
      expect.objectContaining({ params: { EXISTING: 'x', ORDER_ID: '7' } })
    );
    expect(emitted.some(([name]) => name === 'action:completed')).toBe(true);
  });

  it('run_action applies resultMappings: registers values and emits action:vars-applied first', async () => {
    const { ctx, emitted, registered } = makeCtx();
    vi.mocked(api.post).mockResolvedValue({
      data: { runId: 1, status: 'success', vars: { NEW_ID: 42 }, events: [] },
    });
    await executeElementAction(
      { type: 'run_action', actionId: 9, resultMappings: { NEW_ID: 'detail', MISSING: 'kpi' } },
      { ctx, navigate: vi.fn(), source: 'btn' }
    );
    expect(registered).toEqual([['detail', { value: 42, _type: 'set_by_action' }]]);
    const names = emitted.map(([name]) => name);
    expect(names.indexOf('action:vars-applied')).toBeLessThan(names.indexOf('action:completed'));
    expect(emitted.find(([name]) => name === 'action:vars-applied')?.[1]).toEqual({
      refs: ['detail'],
      source: 'btn',
    });
  });

  it('run_action without mappings registers nothing and skips action:vars-applied', async () => {
    const { ctx, emitted, registered } = makeCtx();
    vi.mocked(api.post).mockResolvedValue({
      data: { runId: 1, status: 'success', vars: { NEW_ID: 42 }, events: [] },
    });
    await executeElementAction({ type: 'run_action', actionId: 9 }, { ctx, navigate: vi.fn() });
    expect(registered).toEqual([]);
    expect(emitted.some(([name]) => name === 'action:vars-applied')).toBe(false);
  });

  it('run_action failure emits action:failed instead of throwing', async () => {
    const { ctx, emitted } = makeCtx();
    vi.mocked(api.post).mockImplementation(() => {
      throw new Error('boom');
    });
    await executeElementAction({ type: 'run_action', actionId: 9 }, { ctx, navigate: vi.fn() });
    expect(emitted.some(([name]) => name === 'action:failed')).toBe(true);
  });
});

describe('normalizeConfirm', () => {
  const standard = { title: 'Löschen?', text: 'Wirklich?' };

  it('turns the shorthand `true` into the standard question', () => {
    // The shape that Core Console and Knowledge carry in 27 places — and that until 2026-09-17
    // made the element crash on click.
    expect(normalizeConfirm(true, standard)).toEqual(standard);
  });

  it('asks nothing for false, a missing value or nonsense', () => {
    expect(normalizeConfirm(false, standard)).toBeUndefined();
    expect(normalizeConfirm(undefined, standard)).toBeUndefined();
    expect(normalizeConfirm('ja', standard)).toBeUndefined();
  });

  it('keeps own texts and fills only the empty parts', () => {
    expect(normalizeConfirm({ title: 'Modell ${row.name} löschen?', text: '' }, standard)).toEqual({
      title: 'Modell ${row.name} löschen?',
      text: 'Wirklich?',
    });
    // The editor creates exactly that when ticking.
    expect(normalizeConfirm({ title: '', text: '' }, standard)).toEqual(standard);
    expect(normalizeConfirm({ text: 'Endgültig.' }, standard)).toEqual({
      title: 'Löschen?',
      text: 'Endgültig.',
    });
  });
});

describe('Zeilen- und Kopfaktionen lösen Seiten-Tokens auf (Wissen-Ausbau M6)', () => {
  // Like `ctx.resolve`: knows params/page, leaves `${row.*}` standing (unknown scope).
  const seite = (template: string) =>
    resolveTokens(template, {
      params: { note_id: 'n-7' },
      page: { elements: { auswahl: { value: 'A' } } },
      user: {},
      app: {},
      sys: {},
      flow: {},
    } as never);

  it('setzt erst die Seite, dann die Zeile ein', () => {
    const { extraParams } = resolveActionForRow(
      {
        type: 'run_action',
        label: 'x',
        params: {
          id: '${params.note_id}',
          title: '${row.title}',
          wahl: '${page.elements.auswahl.value}',
        },
      },
      { title: 'Dachrinnen' },
      seite
    );
    expect(extraParams).toEqual({ id: 'n-7', title: 'Dachrinnen', wahl: 'A' });
  });

  it('ein Zellwert, der wie ein Token aussieht, bleibt ein Wert (ADR 0173)', () => {
    const { extraParams } = resolveActionForRow(
      { type: 'run_action', label: 'x', params: { title: '${row.title}' } },
      { title: '${params.note_id}' },
      seite
    );
    expect(extraParams['title']).toBe('${params.note_id}');
  });

  it('Kopf-Aktionen schicken ihre Parameter mit', () => {
    expect(
      resolveHeaderParams(
        { type: 'run_action', label: 'x', params: { id: '${params.note_id}' } },
        seite
      )
    ).toEqual({ id: 'n-7' });
  });
});

describe('withOwnReload — die Tabelle lädt nach ihrer eigenen Aktion neu (Demo-Befunde L6/A7)', () => {
  it('nimmt die eigene Tabelle bei run_action ohne reloadRefs auf', () => {
    expect(withOwnReload({ type: 'run_action', actionId: 7 }, 'liste').reloadRefs).toEqual([
      'liste',
    ]);
  });
  it('stellt sie vor die zusätzlich genannten Elemente', () => {
    expect(
      withOwnReload(
        { type: 'run_action', actionId: 7, reloadRefs: 'kpi_offen, kpi_abnahme' },
        'liste'
      ).reloadRefs
    ).toEqual(['liste', 'kpi_offen', 'kpi_abnahme']);
  });
  it('lässt eine Angabe, die die Tabelle schon nennt, unverändert', () => {
    const a = { type: 'run_action', actionId: 7, reloadRefs: ['kpi', 'liste'] };
    expect(withOwnReload(a, 'liste')).toBe(a);
  });
  it('rührt Navigation und Ereignisse nicht an — sie ändern keine Daten', () => {
    const a = { type: 'navigate', url: '/x' };
    expect(withOwnReload(a, 'liste')).toBe(a);
  });
  it('ohne Referenznamen gibt es nichts gezielt nachzuladen', () => {
    const a = { type: 'run_action', actionId: 7 };
    expect(withOwnReload(a, undefined)).toBe(a);
  });
});
