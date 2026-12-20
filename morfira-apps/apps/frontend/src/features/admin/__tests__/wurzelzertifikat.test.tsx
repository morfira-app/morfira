import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Root certificate (“Wurzelzertifikat”) in the operations check and notice (ADR 0584):
 * - The notice shows the QR code and fingerprint **only** for a confirmed root. Any other one
 *   would otherwise end up on paper, and paper is the second way to the reconciliation.
 * - On a change it is confirmed in two steps, and exactly the fingerprint that was
 *   displayed is sent along.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => (o ? `${key} ${JSON.stringify(o)}` : key),
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const FP = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase()).join(
  ':'
);
let auskunft: Record<string, unknown> = {};
const post = vi.fn(async () => ({ data: {} }));
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: {
    get: async () => ({ data: auskunft }),
    post: (...a: unknown[]) => post(...(a as [])),
  },
}));

const { default: WurzelAushang, inGruppen } = await import('../WurzelAushang.js');
const { default: WurzelZusatz } = await import('../WurzelZusatz.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

let root: Root | null = null;
let container: HTMLElement | null = null;
async function zeige(el: ReactElement): Promise<HTMLElement> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client: qc }, el));
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
  return container;
}
const klick = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
};

const bestaetigt = {
  adresse: 'https://192.0.2.10',
  interneCa: true,
  ausgeliefert: true,
  passtZurKette: true,
  fingerabdruck: FP,
  fingerabdruckSha1: 'AB:CD',
  name: 'Caddy Local Authority - 2026 ECC Root',
  gueltigBis: '2036-06-21T12:01:33.000Z',
  gemerkt: { fingerabdruck: FP, seit: '2026-12-03T19:00:00.000Z', bestaetigtVon: null },
  bestaetigt: true,
};

beforeEach(() => {
  auskunft = { ...bestaetigt };
  post.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe('Aushang', () => {
  it('shows QR code on the setup page, both fingerprints and the address', async () => {
    const c = await zeige(createElement(WurzelAushang));
    const qr = c.querySelector('[data-testid="aushang-qr"]');
    expect(qr?.getAttribute('aria-label')).toBe('https://192.0.2.10/geraet-einrichten');
    expect(qr?.querySelectorAll('rect').length).toBeGreaterThan(10);
    const fp = c.querySelector('[data-testid="aushang-fingerabdruck"]')!.textContent!;
    for (const g of inGruppen(FP)) expect(fp).toContain(g);
    expect(fp).toContain('AB:CD');
    expect(c.textContent).toContain('https://192.0.2.10');
  });

  it('refuses a root that is not confirmed — no QR code, no fingerprint', async () => {
    auskunft = { ...bestaetigt, bestaetigt: false };
    const c = await zeige(createElement(WurzelAushang));
    expect(c.querySelector('[data-testid="aushang-nicht-bestaetigt"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="aushang-qr"]')).toBeNull();
    expect(c.textContent).not.toContain(inGruppen(FP)[0]);
  });

  it('says so when the instance needs no notice', async () => {
    auskunft = { ...bestaetigt, interneCa: false };
    const c = await zeige(createElement(WurzelAushang));
    expect(c.textContent).toContain('betriebsCheck.aushang.keineInterneCa');
  });

  it('groups a fingerprint in blocks of eight bytes', () => {
    expect(inGruppen(FP)).toHaveLength(4);
    expect(inGruppen(FP)[0]).toBe('00:01:02:03:04:05:06:07');
  });
});

describe('Zusatz im Betriebs-Check', () => {
  it('offers the notice while the root applies, not after a change', async () => {
    const c = await zeige(createElement(WurzelZusatz, { status: 'ok' }));
    expect(c.querySelector('[data-testid="wurzel-aushang-link"]')?.getAttribute('href')).toBe(
      '/admin/aushang/wurzelzertifikat'
    );
    act(() => root?.unmount());
    const d = await zeige(createElement(WurzelZusatz, { status: 'todo', grund: 'gewechselt' }));
    expect(d.querySelector('[data-testid="wurzel-aushang-link"]')).toBeNull();
  });

  it('confirms a change in two steps with exactly the fingerprint shown', async () => {
    auskunft = { ...bestaetigt, bestaetigt: false };
    const c = await zeige(createElement(WurzelZusatz, { status: 'todo', grund: 'gewechselt' }));
    expect(c.querySelector('[data-testid="wurzel-bestaetigen-ja"]')).toBeNull();
    await klick(c.querySelector('[data-testid="wurzel-bestaetigen"]'));
    expect(c.textContent).toContain(FP);
    expect(post).not.toHaveBeenCalled();
    await klick(c.querySelector('[data-testid="wurzel-bestaetigen-ja"]'));
    expect(post).toHaveBeenCalledWith('/api/admin/operations/wurzelzertifikat/bestaetigen', {
      fingerabdruck: FP,
    });
    expect(c.textContent).toContain('betriebsCheck.wurzel.bestaetigt');
  });
});
