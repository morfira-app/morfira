// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PageContextState } from '../features/page-context/page-context-state.js';
import { resolveActionForRow } from '../features/elements/table/table-actions.js';

/**
 * ADR 0189 — an action reloads what its `reloadRefs` names after a successful run.
 *
 * 42 buttons and row actions of the shipped bundles carried the setting, and none read it:
 * After “Löschen” (delete), “Freigeben” (approve) or “Bestätigen” (confirm) the list stayed as it was, as if nothing had happened.
 * Form and property list had long known `reloadRefs` — the same meaning now also applies to
 * `run_action`.
 */

const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock } }));
const { executeElementAction } = await import('../features/elements/element-action.js');

function busSpion() {
  const emit = vi.fn();
  const ctx = {
    bus: { emit },
    resolve: (s: string) => s,
    register: vi.fn(),
    getTree: () => ({ app: { APP_ID: 1 }, page: { PAGE_ID: 1, elements: {} }, params: {}, flow: {} }),
  } as unknown as PageContextState;
  return { emit, ctx };
}
const nachladen = (emit: ReturnType<typeof vi.fn>) =>
  emit.mock.calls.filter(([art, evt]) => art === 'custom' && evt?.name === 'reload');

beforeEach(() => postMock.mockReset());

describe('run_action mit reloadRefs', () => {
  it('lädt nach Erfolg genau die genannten Elemente', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'success', events: [] } });
    const { emit, ctx } = busSpion();
    await executeElementAction(
      { type: 'run_action', actionId: 7, reloadRefs: ['notizliste', 'ordnerbaum'] },
      { ctx, navigate: vi.fn(), source: 'notizliste' }
    );
    expect(nachladen(emit)).toEqual([
      ['custom', { name: 'reload', payload: { refs: ['notizliste', 'ordnerbaum'] }, source: 'notizliste' }],
    ]);
  });

  it('nimmt auch die Komma-Form', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'success', events: [] } });
    const { emit, ctx } = busSpion();
    await executeElementAction(
      { type: 'run_action', actionId: 7, reloadRefs: 'a, b' },
      { ctx, navigate: vi.fn() }
    );
    expect(nachladen(emit)[0]?.[1]).toEqual({ name: 'reload', payload: { refs: ['a', 'b'] } });
  });

  it('lädt nach einem gescheiterten Lauf nichts neu', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'error', error: 'HTTP 403', events: [] } });
    const { emit, ctx } = busSpion();
    await executeElementAction(
      { type: 'run_action', actionId: 7, reloadRefs: ['notizliste'] },
      { ctx, navigate: vi.fn() }
    );
    expect(nachladen(emit)).toEqual([]);
  });

  it('ohne Angabe bleibt alles, wie es war — kein Nachladen', async () => {
    postMock.mockResolvedValue({ data: { runId: 1, status: 'success', events: [] } });
    const { emit, ctx } = busSpion();
    await executeElementAction({ type: 'run_action', actionId: 7 }, { ctx, navigate: vi.fn() });
    expect(nachladen(emit)).toEqual([]);
  });
});

describe('Zeilenaktion', () => {
  it('trägt reloadRefs durch die Zeilen-Auflösung', () => {
    const { action } = resolveActionForRow(
      { type: 'run_action', actionId: 7, reloadRefs: ['liste'], params: { id: '${row.id}' } },
      { id: 3 }
    );
    expect(action.reloadRefs).toEqual(['liste']);
  });
});
