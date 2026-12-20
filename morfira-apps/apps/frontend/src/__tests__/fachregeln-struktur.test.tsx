import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Rules, status chains and “nur anhängen” (append only) in the tab “Struktur” (ADR 0405/0406, U13 part 3): saved
 * things displayed, formulas checked while typing, chains as a table “from ↓ to →” — and a renamed
 * field moves into the rule with it, because the rule hangs on the rows.
 */

const SCHEMA: Record<string, unknown> = {
  collection: 'zeiten',
  fields: [
    { name: 'nummer', type: 'text', label: 'Nummer' },
    { name: 'status', type: 'select', options: ['entwurf', 'fest', 'versendet'] },
    { name: 'betrag', type: 'number' },
    { name: 'versendet_am', type: 'datetime' },
  ],
};
const MIT_REGELN = {
  appendOnly: true,
  rules: [
    {
      name: 'betrag_positiv',
      when: 'status = "fest"',
      check: 'betrag > 0',
      message: 'Ein fester Beleg braucht einen Betrag.',
    },
  ],
  transitions: { status: { '': ['entwurf'], entwurf: ['fest'], fest: ['versendet'] } },
};
/** The saved protection — set per case. */
let geladen: Record<string, unknown> = {};
/** What the impact check reports — set per case. */
const impactAntwort: { impacts: unknown[] } = { impacts: [] };

const calls: Array<{ method: string; url: string; body?: unknown }> = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      calls.push({ method: 'GET', url });
      return Promise.resolve({
        data: url.includes('/records/schemas') ? [{ ...SCHEMA, ...geladen }] : [],
      });
    }),
    post: vi.fn((url: string, body: unknown) => {
      calls.push({ method: 'POST', url, body });
      return Promise.resolve({
        data: url.endsWith('/impact')
          ? { collection: 'zeiten', totalRecords: 3, changes: [], usages: [], ...impactAntwort }
          : {},
      });
    }),
    put: vi.fn((url: string, body: Record<string, unknown>) => {
      calls.push({ method: 'PUT', url, body });
      return Promise.resolve({ data: { collection: 'zeiten', ...body } });
    }),
  },
}));

const i18n = (await import('../lib/i18n.js')).default;
await i18n.changeLanguage('de');
const t = i18n.t.bind(i18n);
const StructureEditor = (await import('../features/admin/database/StructureEditor.js')).default;
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const onSaved = vi.fn();
const onDirtyChange = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls.length = 0;
  impactAntwort.impacts = [];
  onSaved.mockClear();
  onDirtyChange.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(ConfirmProvider, {
          children: createElement(StructureEditor, {
            appId: 7,
            collection: 'zeiten',
            recordCount: 3,
            onSaved,
            onDirtyChange,
          }),
        })
      )
    );
  });
  await flush();
}

const q = <T extends Element = HTMLElement>(sel: string) => host!.querySelector<T>(sel);
const rowOf = (name: string) =>
  [...host!.querySelectorAll<HTMLTableRowElement>('tr[data-row-id]')].find(
    (tr) => tr.cells[1]?.textContent === name
  )!;

function click(el: Element | null | undefined) {
  expect(el, 'Klickziel').toBeTruthy();
  act(() => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The last button with this text — a dialog lies above the page and stands last in the DOM. */
const buttonByText = (text: string) =>
  [...document.body.querySelectorAll('button')]
    .filter((b) => b.textContent?.trim() === text)
    .at(-1);

async function speichern() {
  click(q('[data-testid="structure-save"]'));
  await flush();
  click(buttonByText(t('schemaImpact.confirm')));
  await flush();
  const put = calls.find((c) => c.method === 'PUT');
  return put?.body as {
    rules?: unknown[];
    transitions?: Record<string, Record<string, string[]>>;
    appendOnly?: boolean;
    fields: unknown[];
  };
}

const checkbox = (id: string) => q<HTMLInputElement>(`[data-testid="${id}"]`)!;

const regel = (i: number, teil: string) =>
  q<HTMLInputElement>(`[data-testid="structure-rule-${i}-${teil}"]`)!;

describe('Regeln, Statusketten und „nur anhängen" im Reiter „Struktur"', () => {
  it('zeigt den gespeicherten Stand', async () => {
    geladen = MIT_REGELN;
    await render();
    expect(checkbox('structure-append-only').checked).toBe(true);
    expect(regel(0, 'name').value).toBe('betrag_positiv');
    expect(regel(0, 'when').value).toBe('status = "fest"');
    expect(regel(0, 'check').value).toBe('betrag > 0');
    expect(checkbox('structure-transitions-on-status').checked).toBe(true);
    expect(checkbox('structure-step-status-start-entwurf').checked).toBe(true);
    expect(checkbox('structure-step-status-entwurf-fest').checked).toBe(true);
    expect(checkbox('structure-step-status-entwurf-versendet').checked).toBe(false);
    // “versendet” (sent) leads nowhere: end state.
    expect(q('[data-testid="structure-transitions-status"]')?.textContent).toContain(
      t('database.structure.transitionsEnd')
    );
  });

  it('eine Regel anlegen: beim Tippen geprüft, gespeichert mit der Meldung', async () => {
    geladen = {};
    await render();
    click(q('[data-testid="structure-rule-add"]'));
    type(regel(0, 'check'), 'betrag > nummer');
    // Number against text — the type check reports it under the rule, saving is blocked.
    expect(q('[data-testid="structure-rule-0"]')?.textContent).toContain(
      t('schemaEditor.ruleFormula_typ', { rule: 'regel_1' })
    );
    expect(q<HTMLButtonElement>('[data-testid="structure-save"]')!.disabled).toBe(true);
    type(regel(0, 'check'), 'betrag >= 0');
    type(regel(0, 'message'), 'Kein negativer Betrag.');
    expect(q<HTMLButtonElement>('[data-testid="structure-save"]')!.disabled).toBe(false);
    const body = await speichern();
    expect(body.rules).toEqual([
      { name: 'regel_1', check: 'betrag >= 0', message: 'Kein negativer Betrag.' },
    ]);
  });

  it('das umbenannte Feld zieht in Regel und Kette mit', async () => {
    geladen = MIT_REGELN;
    await render();
    click(rowOf('betrag'));
    type(q<HTMLInputElement>('[data-testid="structure-field-form"] input')!, 'summe');
    expect(regel(0, 'check').value).toBe('summe > 0');
    click(rowOf('status'));
    type(q<HTMLInputElement>('[data-testid="structure-field-form"] input')!, 'zustand');
    const body = await speichern();
    expect(body.rules).toEqual([
      {
        name: 'betrag_positiv',
        when: 'zustand = "fest"',
        check: 'summe > 0',
        message: 'Ein fester Beleg braucht einen Betrag.',
      },
    ]);
    expect(body.transitions).toEqual({
      zustand: { '': ['entwurf'], entwurf: ['fest'], fest: ['versendet'] },
    });
    expect(body.appendOnly).toBe(true);
  });

  // ADR 0412: rules across several rows are visibly there — and saving here does not take them
  // away: the editor does not send them, the server keeps them (`keepFachregeln`).
  it('zeigt Regeln über mehrere Zeilen und lässt sie beim Speichern stehen', async () => {
    geladen = {
      groupRules: [
        {
          name: 'einmal_versenden',
          kind: 'unique',
          groupBy: ['nummer'],
          when: 'status = "versendet"',
          message: 'Diese Nummer ist schon versendet.',
        },
      ],
    };
    await render();
    const zeile = q('[data-testid="structure-group-rule-einmal_versenden"]')?.textContent ?? '';
    expect(zeile).toContain(t('database.structure.groupRuleKind_unique', { group: 'nummer' }));
    expect(zeile).toContain('Diese Nummer ist schon versendet.');
    click(rowOf('betrag'));
    type(q<HTMLInputElement>('[data-testid="structure-field-form"] input')!, 'summe');
    const body = (await speichern()) as Record<string, unknown>;
    expect(body).not.toHaveProperty('groupRules');
  });

  it('Kette einschalten, Schritt setzen; alles wegnehmen schickt den leeren Stand', async () => {
    geladen = {};
    await render();
    click(checkbox('structure-transitions-on-status'));
    click(checkbox('structure-step-status-entwurf-versendet'));
    let body = await speichern();
    expect(body.transitions).toEqual({
      status: { '': ['entwurf'], entwurf: ['fest', 'versendet'], fest: ['versendet'] },
    });

    act(() => root?.unmount());
    host?.remove();
    calls.length = 0;
    geladen = MIT_REGELN;
    await render();
    click(checkbox('structure-transitions-on-status'));
    click(q(`[aria-label="${t('database.structure.ruleRemove')}"]`));
    click(checkbox('structure-append-only'));
    body = await speichern();
    expect(body).toMatchObject({ rules: [], transitions: {}, appendOnly: false });
  });
});
