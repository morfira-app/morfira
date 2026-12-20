import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../lib/i18n.js';
import type { BetreuerMeta } from '@morfira/zod-schemas';

/**
 * Caretaker administration (ADR 0514) in the tab “Was sieht mein Betreuer?” (what does my caretaker see?).
 *
 * What the customer has to see and do: without an entry nobody can query; the token appears exactly
 * once after creation; queries are visible; a revocation asks first; if the master switch is off,
 * the page says so. Plus the check scripts to download.
 */

const getMock = vi.fn();
const postMock = vi.fn();
const deleteMock = vi.fn();
const putMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: putMock, delete: deleteMock },
  ApiClientError: class extends Error {},
}));

const { default: BetreuerVerwaltung, betreuerZustand } =
  await import('../features/admin/BetreuerVerwaltung.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

const BETREUER: BetreuerMeta = {
  id: 7,
  name: 'Systemhaus Muster',
  kontakt: 'Hotline 0800',
  scopes: ['status:read'],
  expiresAt: null,
  angelegtVon: 'verwalterin',
  createdAt: '2026-11-24T08:00:00.000Z',
  lastUsedAt: '2026-11-24T09:00:00.000Z',
  abrufe: 12,
  revokedAt: null,
  push: null,
  wartung: null,
};

async function zeige(liste: BetreuerMeta[], modul = true) {
  getMock
    .mockReset()
    .mockImplementation((pfad: string) =>
      Promise.resolve(
        pfad === '/api/admin/betreuer' ? { data: liste } : { data: { betreuung: modul } }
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
        createElement(ConfirmProvider, null, createElement(BetreuerVerwaltung))
      )
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const $ = (sel: string) => container.querySelector(sel);

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  postMock.mockReset();
  deleteMock.mockReset();
  putMock.mockReset();
});

describe('BetreuerVerwaltung', () => {
  it('says that nobody can fetch the report without an entry, and offers both scripts', async () => {
    await zeige([]);
    expect($('[data-testid="betreuer-liste"]')).toBeNull();
    const links = [...container.querySelectorAll('a[download]')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/betreuung/check_morfira.sh', '/betreuung/check_morfira.ps1']);
  });

  it('shows the token exactly once after creating a caretaker', async () => {
    postMock.mockResolvedValue({ data: { ...BETREUER, token: 'mfb_einmalig' } });
    await zeige([]);
    const eingabe = $('[data-testid="betreuer-name"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(eingabe, 'Systemhaus Muster');
      eingabe.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      ($('[data-testid="betreuer-anlegen"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(postMock).toHaveBeenCalledWith('/api/admin/betreuer', { name: 'Systemhaus Muster' });
    expect($('[data-testid="betreuer-token"]')?.textContent).toContain('mfb_einmalig');
  });

  it('lists caretakers with their requests and asks before revoking', async () => {
    deleteMock.mockResolvedValue({ data: BETREUER });
    await zeige([BETREUER, { ...BETREUER, id: 8, name: 'Alt', revokedAt: '2026-11-01T00:00:00Z' }]);
    const zeilen = [...container.querySelectorAll('[data-testid="betreuer-liste"] li')];
    expect(zeilen.map((z) => z.getAttribute('data-zustand'))).toEqual(['aktiv', 'widerrufen']);
    expect(zeilen[0]?.textContent).toContain('12');
    // A revoked caretaker has no button any more.
    expect(zeilen[1]?.querySelector('button')).toBeNull();
    await act(async () => {
      // Since ADR 0516 an active row also carries the push buttons — “Revoke” is what is meant.
      [...zeilen[0]!.querySelectorAll('button')].find((k) => k.textContent === 'Revoke')!.click();
    });
    expect(deleteMock).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Systemhaus Muster');
    const knoepfe = [...dialog!.querySelectorAll('button')];
    await act(async () => {
      knoepfe[knoepfe.length - 1]!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(deleteMock).toHaveBeenCalledWith('/api/admin/betreuer/7');
  });

  it('adds bundle:read only when the box is ticked, and shows the rights of each caretaker', async () => {
    postMock.mockResolvedValue({ data: { ...BETREUER, token: 'mfb_einmalig' } });
    await zeige([{ ...BETREUER, scopes: ['status:read', 'bundle:read'] }]);
    expect($('[data-testid="betreuer-rechte"]')?.textContent).toBe(
      'Status report · Support bundle (neutral)'
    );
    const eingabe = $('[data-testid="betreuer-name"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(eingabe, 'Mit Bundle');
      eingabe.dispatchEvent(new Event('input', { bubbles: true }));
      ($('[data-testid="betreuer-bundle"]') as HTMLInputElement).click();
    });
    await act(async () => {
      ($('[data-testid="betreuer-anlegen"]') as HTMLButtonElement).click();
    });
    expect(postMock).toHaveBeenCalledWith('/api/admin/betreuer', {
      name: 'Mit Bundle',
      scopes: ['bundle:read'],
    });
  });

  it('sets up push for an active caretaker and shows the secret exactly once', async () => {
    putMock.mockResolvedValue({ data: { geheimnis: 'push-geheimnis-einmal' } });
    await zeige([BETREUER]);
    await act(async () => {
      ($('[data-testid="betreuer-push-einrichten"]') as HTMLButtonElement).click();
    });
    const feld = $('[data-testid="betreuer-push-url"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(feld, 'https://leitstand.systemhaus.example/eingang');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (feld.closest('form') as HTMLFormElement).requestSubmit();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(putMock).toHaveBeenCalledWith('/api/admin/betreuer/7/push', {
      url: 'https://leitstand.systemhaus.example/eingang',
      privat: false,
    });
    expect($('[data-testid="betreuer-push-geheimnis"]')?.textContent).toContain(
      'push-geheimnis-einmal'
    );
  });

  it('shows the last outcome of push and offers a test', async () => {
    postMock.mockResolvedValue({ data: { ok: false, grund: 'http_503' } });
    await zeige([
      {
        ...BETREUER,
        push: {
          url: 'https://leitstand.example/eingang',
          privat: false,
          zuletztAm: '2026-11-24T10:00:00Z',
          zuletztOk: false,
          grund: 'nicht_erreichbar',
          fehlerInFolge: 2,
        },
      },
    ]);
    const push = $('[data-testid="betreuer-push"]');
    expect(push?.textContent).toContain('nicht_erreichbar');
    const test = [...push!.querySelectorAll('button')].find((k) => k.textContent === 'Send test');
    await act(async () => {
      test!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(postMock).toHaveBeenCalledWith('/api/admin/betreuer/7/push/test', {});
    expect(push?.textContent).toContain('Test failed (http_503)');
  });

  it('sets up the second factor and shows it once', async () => {
    postMock.mockResolvedValue({
      data: { geheimnis: 'GEZDGNBVGY3TQOJQ', otpauth: 'otpauth://totp/x' },
    });
    await zeige([
      {
        ...BETREUER,
        scopes: ['status:read', 'wartung:act'],
        wartung: { totpEingerichtet: false, fenster: null },
      },
    ]);
    await act(async () => {
      ($('[data-testid="betreuer-faktor-einrichten"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(postMock).toHaveBeenCalledWith('/api/admin/betreuer/7/totp', {});
    expect($('[data-testid="betreuer-faktor"]')?.textContent).toContain('GEZDGNBVGY3TQOJQ');
  });

  it('opens a maintenance window with purpose and chosen actions', async () => {
    postMock.mockResolvedValue({ data: {} });
    await zeige([
      {
        ...BETREUER,
        scopes: ['status:read', 'wartung:act'],
        wartung: { totpEingerichtet: true, fenster: null },
      },
    ]);
    const zweck = $('[data-testid="betreuer-fenster-zweck"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(zweck, 'Sicherung prüfen');
      zweck.dispatchEvent(new Event('input', { bubbles: true }));
      ($('[data-testid="betreuer-handlung-sicherung"]') as HTMLInputElement).click();
    });
    await act(async () => {
      ($('[data-testid="betreuer-fenster-oeffnen"]') as HTMLButtonElement).click();
    });
    expect(postMock).toHaveBeenCalledWith('/api/admin/betreuer/7/fenster', {
      stunden: 2,
      zweck: 'Sicherung prüfen',
      handlungen: ['sicherung'],
    });
  });

  it('shows an open window and closes it', async () => {
    deleteMock.mockResolvedValue({ data: { geschlossen: 1 } });
    await zeige([
      {
        ...BETREUER,
        scopes: ['status:read', 'wartung:act'],
        wartung: {
          totpEingerichtet: true,
          fenster: {
            id: 1,
            zweck: 'Sicherung prüfen',
            handlungen: ['sicherung'],
            geoeffnetVon: 'verwalterin',
            geoeffnetAm: '2026-11-24T10:00:00Z',
            endetAm: '2026-11-24T12:00:00Z',
          },
        },
      },
    ]);
    const offen = $('[data-testid="betreuer-fenster-offen"]');
    expect(offen?.textContent).toContain('Start backup');
    await act(async () => {
      [...offen!.querySelectorAll('button')].find((k) => k.textContent === 'Close now')!.click();
    });
    expect(deleteMock).toHaveBeenCalledWith('/api/admin/betreuer/7/fenster');
  });

  it('asks for wartung:act only when its box is ticked', async () => {
    postMock.mockResolvedValue({ data: { ...BETREUER, token: 'mfb_x' } });
    await zeige([]);
    const eingabe = $('[data-testid="betreuer-name"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(eingabe, 'Mit Wartung');
      eingabe.dispatchEvent(new Event('input', { bubbles: true }));
      ($('[data-testid="betreuer-wartung-erlauben"]') as HTMLInputElement).click();
    });
    await act(async () => {
      ($('[data-testid="betreuer-anlegen"]') as HTMLButtonElement).click();
    });
    expect(postMock).toHaveBeenCalledWith('/api/admin/betreuer', {
      name: 'Mit Wartung',
      scopes: ['wartung:act'],
    });
  });

  it('warns while the main switch is off', async () => {
    await zeige([BETREUER], false);
    expect($('[data-testid="betreuer-modul-aus"]')).not.toBeNull();
  });

  it('knows active, expired and revoked', () => {
    const jetzt = Date.parse('2026-11-24T10:00:00Z');
    expect(betreuerZustand(BETREUER, jetzt)).toBe('aktiv');
    expect(betreuerZustand({ ...BETREUER, expiresAt: '2026-11-24T09:00:00Z' }, jetzt)).toBe(
      'abgelaufen'
    );
    expect(betreuerZustand({ ...BETREUER, revokedAt: '2026-11-01T00:00:00Z' }, jetzt)).toBe(
      'widerrufen'
    );
  });
});
