import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../lib/i18n.js';
import type { LeitstandInstanzMeta } from '@morfira/zod-schemas';

/**
 * Control center (ADR 0517): What needs action is at the top and is counted; address and secret
 * appear exactly once; the reason for a rejection is on the entry; the report expands; a
 * revocation asks first.
 */

const getMock = vi.fn();
const postMock = vi.fn();
const deleteMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: vi.fn(), delete: deleteMock },
}));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({}) }));
// The report's presentation has its own tests (statusbericht-seite).
vi.mock('../features/admin/StatusberichtAnsicht.js', () => ({
  default: () => createElement('p', { 'data-testid': 'bericht-ansicht' }, 'Bericht'),
}));

const { default: AdminLeitstand } = await import('../features/admin/AdminLeitstand.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

const basis: LeitstandInstanzMeta = {
  id: 1,
  name: 'Kunde Muster',
  kontakt: null,
  angelegtVon: 'verwalterin',
  createdAt: '2026-11-24T08:00:00Z',
  revokedAt: null,
  instanzKennung: '3f1c2b9e-7a4d-4c1e-9b2a-5d6e7f809a1b',
  zuletztAm: '2026-11-24T10:00:00Z',
  meldungen: 12,
  status: 'CRITICAL',
  zustand: 'CRITICAL',
  version: '52ace10c',
  offen: ['sicherungExtern'],
  alarme: ['disk:backups'],
  abgelehntAm: null,
  abgelehntGrund: null,
};
const LISTE: LeitstandInstanzMeta[] = [
  basis,
  {
    ...basis,
    id: 2,
    name: 'Kunde Still',
    zustand: 'veraltet',
    status: 'OK',
    offen: [],
    alarme: [],
  },
  {
    ...basis,
    id: 3,
    name: 'Kunde Gut',
    zustand: 'OK',
    status: 'OK',
    offen: [],
    alarme: [],
    abgelehntAm: '2026-11-24T09:00:00Z',
    abgelehntGrund: 'signatur',
  },
  {
    ...basis,
    id: 4,
    name: 'Kunde Neu',
    zustand: 'wartet',
    status: null,
    zuletztAm: null,
    offen: [],
    alarme: [],
  },
];

async function zeige() {
  getMock
    .mockReset()
    .mockImplementation((pfad: string) =>
      Promise.resolve(
        pfad === '/api/admin/leitstand'
          ? { data: LISTE }
          : { data: { ...basis, bericht: { status: 'CRITICAL' }, berichtAm: basis.zuletztAm } }
      )
    );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(AdminLeitstand))
      )
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}
const $ = (sel: string) => container.querySelector(sel);
const zeilen = () => [...container.querySelectorAll('[data-testid="leitstand-liste"] li')];

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  postMock.mockReset();
  deleteMock.mockReset();
});

describe('AdminLeitstand', () => {
  it('counts what needs action — silence counts like critical', async () => {
    await zeige();
    expect($('[data-testid="leitstand-summe"]')?.textContent).toBe(
      '2 critical or silent · 0 with notes · 1 in order · 1 waiting for the first message'
    );
    expect(zeilen().map((z) => z.getAttribute('data-zustand'))).toEqual([
      'CRITICAL',
      'veraltet',
      'OK',
      'wartet',
    ]);
    expect(zeilen()[0]?.textContent).toContain('sicherungExtern');
    expect(zeilen()[0]?.textContent).toContain('disk:backups');
    expect(zeilen()[2]?.textContent).toContain('signature does not match');
  });

  it('shows address and secret exactly once after adding an instance', async () => {
    postMock.mockResolvedValue({
      data: {
        ...basis,
        id: 5,
        name: 'Kunde Fünf',
        eingangsPfad: '/api/leitstand/eingang/mfl_x',
        geheimnis: 'geheim-einmal',
      },
    });
    await zeige();
    const feld = $('[data-testid="leitstand-name"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(feld, 'Kunde Fünf');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      ($('[data-testid="leitstand-anlegen"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(postMock).toHaveBeenCalledWith('/api/admin/leitstand', { name: 'Kunde Fünf' });
    const neu = $('[data-testid="leitstand-neu"]')?.textContent ?? '';
    expect(neu).toContain(`${window.location.origin}/api/leitstand/eingang/mfl_x`);
    expect(neu).toContain('geheim-einmal');
  });

  it('opens the report of an entry and asks before revoking', async () => {
    deleteMock.mockResolvedValue({ data: basis });
    await zeige();
    const knoepfe = () => [...zeilen()[0]!.querySelectorAll('button')];
    await act(async () => {
      knoepfe()
        .find((k) => k.textContent === 'Report')!
        .click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(getMock).toHaveBeenCalledWith('/api/admin/leitstand/1');
    expect($('[data-testid="bericht-ansicht"]')).not.toBeNull();
    await act(async () => {
      knoepfe()
        .find((k) => k.textContent === 'Revoke')!
        .click();
    });
    expect(deleteMock).not.toHaveBeenCalled();
    const dialog = [...document.querySelector('[role="dialog"]')!.querySelectorAll('button')];
    await act(async () => {
      dialog[dialog.length - 1]!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(deleteMock).toHaveBeenCalledWith('/api/admin/leitstand/1');
  });
});
