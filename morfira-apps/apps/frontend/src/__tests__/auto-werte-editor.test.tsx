import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Auto values in the data model editor (ADR 0259) — the way the occasion demanded: “Nr” is to be
 * a key and count itself up. Switching on at the field row, format with preview, and
 * from the guidance on the finding (step 3) with one click — saving happens as always only with
 * “Speichern” (save).
 */

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

const put = vi.fn((_url: string, _body: unknown) => Promise.resolve({ data: {} }));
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
                  { name: 'nummer', label: 'Nr', type: 'text', required: true },
                  { name: 'titel', type: 'text' },
                ],
              },
            ]
          : url.includes('/preview')
            ? { rows: [], issues: [] }
            : [],
      })
    ),
    // Impact measurement: an auto value affects future records only.
    post: vi.fn(() =>
      Promise.resolve({
        data: {
          collection: 'rechnungen',
          totalRecords: 3,
          changes: [{ kind: 'auto_changed', field: 'nummer', touchesData: false }],
          impacts: [
            {
              change: { kind: 'auto_changed', field: 'nummer', touchesData: false },
              affected: 0,
              examples: [],
              backfillable: false,
            },
          ],
          usages: [],
        },
      })
    ),
    put: (url: string, body: unknown) => put(url, body),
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
  put.mockClear();
});

async function render(focus: { field: string; reason: 'key' } | null = null) {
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
          recordCount: 3,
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

const CONFIRM = i18n.t('schemaImpact.confirm');

const buttonByText = (el: Element, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

/** Sets an input value so that React sees it as a change. */
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Auto-Wert an der Feldzeile', () => {
  it('schaltet ein, zeigt die Einstellungen und die nächsten Werte nach dem Format', async () => {
    const el = await render();
    const toggle = el.querySelector<HTMLButtonElement>(
      'button[aria-label="Automatisch vergeben (fortlaufende Nummer)"]'
    )!;
    await act(async () => toggle.click());
    const auto = el.querySelector('[data-testid="schema-field-auto"]')!;
    expect(auto.textContent).toContain('Nächste Werte: 1 · 2 · 3');
    expect(auto.textContent).toContain('Mit Bestand');

    const format = auto.querySelector<HTMLInputElement>('input.font-mono')!;
    await act(async () => type(format, 'R-{YYYY}-{0000}'));
    const jahr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
    }).format(new Date());
    expect(el.querySelector('[data-testid="schema-field-auto"]')!.textContent).toContain(
      `R-${jahr}-0001 · R-${jahr}-0002`
    );
    // The format shows the year — the restart is suggested.
    const reset = el.querySelector<HTMLSelectElement>('[data-testid="schema-field-auto"] select')!;
    expect(reset.value).toBe('yearly');
  });

  it('speichert den Auto-Wert mit dem Schema', async () => {
    const el = await render();
    await act(async () =>
      el
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Automatisch vergeben (fortlaufende Nummer)"]'
        )!
        .click()
    );
    await act(async () => buttonByText(el, 'Speichern')!.click());
    // Existing schema: first the impact (future records only), then confirm.
    expect(document.body.textContent).toContain('Automatischer Wert von „nummer“ geändert');
    // The impact's confirm button sits above the dialog — the last of its name.
    const bestaetigen = [...document.body.querySelectorAll('button')]
      .filter((b) => b.textContent?.trim() === CONFIRM)
      .at(-1);
    await act(async () => bestaetigen!.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const body = put.mock.calls[0]?.[1] as { fields: Array<{ name: string; auto?: unknown }> };
    expect(body.fields.find((f) => f.name === 'nummer')?.auto).toEqual({ kind: 'sequence' });
  });
});

describe('Anleitung zum Befund: „Automatisch vergeben" (Stufe 3)', () => {
  it('steht beim Schlüssel als erster Schritt, löst den Anlass im Entwurf und öffnet die Einstellungen', async () => {
    const el = await render({ field: 'nummer', reason: 'key' });
    const panel = () => el.querySelector('[data-testid="schema-focus"]')!;
    const erster = panel().querySelector('li');
    expect(erster?.textContent).toContain('Automatisch vergeben');

    await act(async () => buttonByText(panel(), 'Automatisch vergeben')!.click());
    expect(panel().textContent).toContain('Im Entwurf gelöst');
    expect(el.querySelector('[data-testid="schema-field-auto"]')).not.toBeNull();
  });
});
