import { describe, it, expect, afterEach, vi } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SqlQueryModel } from '@morfira/zod-schemas';

/**
 * GUARD “The text is the truth” (ADR 0206) — with the **real** parser.
 *
 * 1. Open, switch to the draft, change nothing, back → the text is **byte-identical** (formatting
 *    and comments stay; writing happens only on a change in the draft).
 * 2. The draft shows the read query, not an old or empty model (before B4/B6).
 * 3. What cannot be represented locks the draft and names the obstacle (E1).
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../use-schema.js', () => ({
  useSchema: () => ({ data: undefined }),
  toCodeMirrorSchema: () => ({}),
}));

vi.mock('../SqlEditor.js', () => ({
  default: ({ value }: { value: string }) => createElement('pre', { 'data-testid': 'text' }, value),
}));

// The draft shows the model as JSON and reports a change on click (column added).
vi.mock('../SqlBuilder.js', () => ({
  emptyQueryModel: () => ({
    from: { table: '' },
    joins: [],
    columns: [],
    filters: [],
    groupBy: [],
    orderBy: [],
  }),
  default: ({ model, onChange }: { model: SqlQueryModel; onChange: (m: SqlQueryModel) => void }) =>
    createElement(
      'button',
      {
        'data-testid': 'builder',
        onClick: () => onChange({ ...model, columns: [...model.columns, { expr: 'k.ort' }] }),
      },
      JSON.stringify(model)
    ),
}));

const { default: SqlField } = await import('../SqlField.js');

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

/** Waits until the dynamically loaded parser is done and something other than “lädt” (loading) appears. */
async function settle(el: HTMLElement): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await flush();
    if (!el.textContent?.includes('sql.design.loading')) return;
  }
  throw new Error('Parser wurde nicht fertig');
}

function mount(initial: string) {
  let value = initial;
  const onChange = vi.fn((next: string) => {
    value = next;
    render();
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const render = () =>
    act(() => root!.render(createElement(SqlField, { appId: 1, value, onChange })));
  render();
  const click = async (label: string) => {
    const btn = [...host!.querySelectorAll('button')].find((b) => b.textContent === label);
    if (!btn) throw new Error(`Knopf ${label} fehlt`);
    await act(async () => btn.click());
    await settle(host!);
  };
  return { onChange, click, host: host!, current: () => value };
}

const HANDGESCHRIEBEN = `-- Kunden in Trier
SELECT k.name,   k.ort
FROM kunden k
WHERE k.ort = 'Trier'   ORDER BY k.name`;

describe('SqlField — Entwurf liest den Text', () => {
  it('zeigt die gelesene Abfrage und lässt den Text byte-gleich, solange nichts geändert wird', async () => {
    const f = mount(HANDGESCHRIEBEN);
    await f.click('sql.mode.visual');
    const shown = f.host.querySelector('[data-testid="builder"]')?.textContent ?? '';
    const model = JSON.parse(shown) as SqlQueryModel;
    expect(model.from).toEqual({ table: 'kunden', alias: 'k' });
    expect(model.columns.map((c) => c.expr)).toEqual(['k.name', 'k.ort']);
    expect(model.where).toEqual({ column: 'k.ort', op: '=', value: 'Trier' });

    await f.click('sql.mode.text');
    expect(f.onChange).not.toHaveBeenCalled();
    expect(f.current()).toBe(HANDGESCHRIEBEN);
    expect(f.host.querySelector('[data-testid="text"]')?.textContent).toBe(HANDGESCHRIEBEN);
  });

  it('schreibt erst bei einer Änderung im Entwurf — dann das Modell als SQL', async () => {
    const f = mount(HANDGESCHRIEBEN);
    await f.click('sql.mode.visual');
    await act(async () => (f.host.querySelector('[data-testid="builder"]') as HTMLElement).click());
    expect(f.onChange).toHaveBeenCalledOnce();
    expect(f.current()).toBe(
      'SELECT k.name, k.ort, k.ort\nFROM "kunden" "k"\nWHERE k.ort = \'Trier\'\nORDER BY k.name ASC'
    );
  });

  it('sperrt den Entwurf bei UNION und nennt das Hindernis', async () => {
    const f = mount('SELECT a FROM x UNION SELECT a FROM y');
    await f.click('sql.mode.visual');
    expect(f.host.querySelector('[data-testid="builder"]')).toBeNull();
    expect(f.host.querySelector('[role="alert"]')?.textContent).toContain('sql.obstacle.union');
    expect(f.onChange).not.toHaveBeenCalled();
  });
});
