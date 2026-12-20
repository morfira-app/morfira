import { describe, it, expect, afterEach, vi } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SqlQueryModel } from '@morfira/zod-schemas';

/**
 * GUARD against silent text loss — the **fallback without a parser**.
 *
 * The graphical draft writes `buildSql(model)` over the **whole** SQL text on every change.
 * Since ADR 0206 it reads the text beforehand (`sql-field-entwurf.test.tsx`); if the parser cannot be
 * loaded, it may overwrite hand-written SQL only after explicit confirmation — before, the text
 * was lost without replacement on the first checkbox.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// The parser cannot be loaded here — exactly the fallback that this test holds.
vi.mock('../sql-parser-loader.js', () => ({
  loadSqlParser: () => Promise.reject(new Error('offline')),
}));

vi.mock('../use-schema.js', () => ({
  useSchema: () => ({ data: undefined }),
  toCodeMirrorSchema: () => ({}),
}));

// CodeMirror needs a real layout — a text field suffices for this rule.
vi.mock('../SqlEditor.js', () => ({
  default: ({ value }: { value: string }) => createElement('pre', { 'data-testid': 'text' }, value),
}));

const MODEL: SqlQueryModel = {
  from: { table: 'kunden' },
  joins: [],
  columns: [],
  filters: [],
  groupBy: [],
  orderBy: [],
};

// The draft itself: a button that reports a change.
vi.mock('../SqlBuilder.js', () => ({
  emptyQueryModel: () => ({
    from: { table: '' },
    joins: [],
    columns: [],
    filters: [],
    groupBy: [],
    orderBy: [],
  }),
  default: ({ onChange }: { onChange: (m: SqlQueryModel) => void }) =>
    createElement('button', { 'data-testid': 'builder', onClick: () => onChange(MODEL) }, 'x'),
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

function mount(value: string, model?: SqlQueryModel) {
  const onChange = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(SqlField, { appId: 1, value, onChange, ...(model ? { model } : {}) })
    )
  );
  const click = async (label: string) => {
    const btn = [...host!.querySelectorAll('button')].find((b) => b.textContent === label);
    if (!btn) throw new Error(`Knopf ${label} fehlt`);
    await act(async () => {
      btn.click();
      await new Promise((r) => setTimeout(r, 0));
    });
  };
  const builder = () => host!.querySelector('[data-testid="builder"]') as HTMLButtonElement | null;
  return { onChange, click, builder, host: host! };
}

describe('SqlField — Grafik überschreibt handgeschriebenes SQL nicht ungefragt', () => {
  it('fragt vor dem Überschreiben und lässt den Text unangetastet', async () => {
    const f = mount('SELECT name FROM kunden WHERE ort = $1 -- von Hand');
    await f.click('sql.mode.visual');
    expect(f.host.querySelector('[role="alert"]')).not.toBeNull();
    expect(f.builder()).toBeNull();
    expect(f.onChange).not.toHaveBeenCalled();

    await f.click('sql.overwrite.backToText');
    expect(f.host.querySelector('[data-testid="text"]')?.textContent).toContain('von Hand');
  });

  it('überschreibt erst nach der Bestätigung', async () => {
    const f = mount('SELECT 1');
    await f.click('sql.mode.visual');
    await f.click('sql.overwrite.confirm');
    act(() => f.builder()!.click());
    expect(f.onChange).toHaveBeenCalledWith('SELECT *\nFROM "kunden"');
  });

  it('öffnet den Entwurf direkt, wenn der Text leer ist', async () => {
    const f = mount('');
    await f.click('sql.mode.visual');
    expect(f.builder()).not.toBeNull();
  });

  it('öffnet den Entwurf direkt, wenn der Text aus dem Modell stammt', async () => {
    const f = mount('SELECT *\nFROM "kunden"', MODEL);
    await f.click('sql.mode.visual');
    expect(f.builder()).not.toBeNull();
  });
});
