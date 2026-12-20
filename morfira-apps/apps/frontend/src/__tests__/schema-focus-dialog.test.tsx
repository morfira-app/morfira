import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The data model editor, opened from a finding of the creation check (ADR 0258): It names the
 * occasion, offers the steps as buttons that change the draft, and says when only
 * saving is left.
 */

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) =>
      Promise.resolve({
        data: url.includes('/records/schemas')
          ? [
              {
                collection: 'rechnungen',
                keyField: 'nummer',
                fields: [
                  { name: 'nummer', label: 'Nr', type: 'number', required: true },
                  { name: 'titel', type: 'text' },
                ],
              },
            ]
          : url.includes('/preview')
            ? { rows: [], issues: [] }
            : [],
      })
    ),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    put: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

const i18n = (await import('../lib/i18n.js')).default;
await i18n.changeLanguage('de');
const SchemaEditorDialog = (await import('../features/admin/schema-editor/SchemaEditorDialog.js'))
  .default;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function render(focus: { field: string; reason: 'key' | 'required' } | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(SchemaEditorDialog, {
          appId: 1,
          collection: 'rechnungen',
          focus,
          onClose: () => {},
          onSaved: () => {},
          onMessage: () => {},
        })
      )
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return host;
}

const buttonByText = (el: Element, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

describe('Anleitung zum Anlass', () => {
  it('nennt den Anlass und hebt das Feld hervor', async () => {
    const el = await render({ field: 'nummer', reason: 'key' });
    const panel = el.querySelector('[data-testid="schema-focus"]');
    expect(panel?.textContent).toContain('„Nr“ ist der Schlüssel');
    expect(buttonByText(panel!, 'Schlüssel entfernen')).toBeDefined();
    // No default value on the key — a fixed value collides on the second entry.
    expect(buttonByText(panel!, 'Zum Standardwert')).toBeUndefined();
    const row = el.querySelector('tr[data-row-id].bg-amber-50');
    const names = [...(row?.querySelectorAll('input') ?? [])].map((i) => i.value);
    expect(names).toContain('nummer');
  });

  it('führt die Schritte im Entwurf aus und meldet dann „jetzt speichern“', async () => {
    const el = await render({ field: 'nummer', reason: 'key' });
    const panel = () => el.querySelector('[data-testid="schema-focus"]')!;
    await act(async () => buttonByText(panel(), 'Schlüssel entfernen')!.click());
    await act(async () => buttonByText(panel(), 'Pflicht aufheben')!.click());
    expect(panel().textContent).toContain('Im Entwurf gelöst');
    // Nothing is saved yet — the draft is changed, the button is free.
    const save = buttonByText(el, 'Speichern');
    expect(save?.disabled).toBe(false);
  });

  it('zeigt ohne Anlass keine Anleitung', async () => {
    const el = await render(null);
    expect(el.querySelector('[data-testid="schema-focus"]')).toBeNull();
  });
});
