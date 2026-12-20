import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * “Demo-Daten entfernen” (remove demo data) in the database administration (ADR 0394/0395): previously only via the
 * assistant or the admin API. The box shows per table what was created as demo data, and deletes
 * only after the follow-up question.
 */

const bestand = { tabellen: {} as Record<string, number> };
const del = vi.fn((_url: string) =>
  Promise.resolve({ data: { tabellen: { rechnungen: 2, positionen: 3 } } })
);
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn(() => Promise.resolve({ data: bestand })),
    delete: (url: string) => del(url),
  },
}));

const i18n = (await import('../lib/i18n.js')).default;
await i18n.changeLanguage('de');
const DemoDatenBox = (await import('../features/admin/database/DemoDatenBox.js')).default;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  del.mockClear();
});

async function render(onMessage = vi.fn()) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(DemoDatenBox, { appId: 459, onMessage }),
      })
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return host;
}

describe('Demo-Daten-Box', () => {
  it('ohne Demo-Daten erscheint nichts', async () => {
    bestand.tabellen = {};
    const el = await render();
    expect(el.querySelector('[data-testid="database-demo-data"]')).toBeNull();
  });

  it('zeigt je Tabelle die Zahl und löscht erst nach der Rückfrage', async () => {
    bestand.tabellen = { positionen: 3, rechnungen: 2 };
    const onMessage = vi.fn();
    const el = await render(onMessage);
    const box = el.querySelector('[data-testid="database-demo-data"]')!;
    expect(box.textContent).toContain('positionen');
    const knopf = [...box.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('5 Demo-Datensätze entfernen')
    )!;
    await act(async () => knopf.click());
    expect(del).not.toHaveBeenCalled();
    const bestaetigen = [...document.querySelectorAll('[role="dialog"] button')].find((b) =>
      b.textContent?.includes('entfernen')
    ) as HTMLButtonElement;
    await act(async () => {
      bestaetigen.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(del).toHaveBeenCalledWith('/api/admin/apps/459/records/demo');
    expect(onMessage).toHaveBeenCalledWith('5 Demo-Datensätze entfernt.', true);
  });
});
