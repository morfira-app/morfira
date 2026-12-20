import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The consent page for foreign agents (ADR 0426, `/oauth/authorize`): it passes the request on to
 * the server unchanged, shows who asks and where it goes back (with a warning for `localhost`),
 * and forwards only after the person's decision — with the address that the **server**
 * names. An invalid request is displayed, not forwarded.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

let info: unknown;
let infoFehler: Error | null = null;
const get = vi.fn(async (_p: string) => {
  if (infoFehler) throw infoFehler;
  return { data: info };
});
const post = vi.fn(async (..._a: unknown[]) => ({
  data: { redirect: 'http://localhost:1/cb?code=abc&state=s' },
}));
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: { get: (p: string) => get(p), post: (...a: unknown[]) => post(...a) },
}));

const { default: OAuthZustimmung, anfrageAusAdresse } = await import('../OAuthZustimmung.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;
const assign = vi.fn();

const SUCHE =
  '?client_id=dcr_x&redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcb&response_type=code' +
  '&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=s&fremd=1';

beforeEach(() => {
  info = {
    clientId: 'dcr_x',
    clientName: 'Claude Code',
    art: 'dcr',
    redirectHost: 'localhost:1',
    localhost: true,
    hoechstensTage: 90,
  };
  infoFehler = null;
  post.mockClear();
  assign.mockClear();
  window.history.replaceState(null, '', `/oauth/authorize${SUCHE}`);
  vi.stubGlobal('location', { ...window.location, search: SUCHE, assign });
});

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

async function zeige() {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    r.render(createElement(QueryClientProvider, { client: qc }, createElement(OAuthZustimmung)))
  );
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });
  return container;
}

describe('Zustimmungsseite', () => {
  it('reicht nur die Felder der Anfrage durch — Fremdes nicht', () => {
    expect(anfrageAusAdresse(SUCHE)).toEqual({
      client_id: 'dcr_x',
      redirect_uri: 'http://localhost:1/cb',
      response_type: 'code',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      state: 's',
    });
  });

  it('zeigt Client und Ziel, warnt bei localhost', async () => {
    const el = await zeige();
    expect(el.textContent).toContain('dcr_x');
    expect(el.querySelector('[data-testid="oauth-redirect"]')?.textContent).toBe('localhost:1');
    expect(el.querySelector('[data-testid="oauth-localhost"]')).not.toBeNull();
  });

  it('erst die Entscheidung, dann die Weiterleitung, die der Server nennt', async () => {
    const el = await zeige();
    expect(assign).not.toHaveBeenCalled();
    await act(async () =>
      (el.querySelector('[data-testid="oauth-erlauben"]') as HTMLButtonElement).click()
    );
    expect(post).toHaveBeenCalledWith(
      '/api/oauth/entscheidung',
      expect.objectContaining({ client_id: 'dcr_x', erlaubt: true, tage: 30 })
    );
    expect(assign).toHaveBeenCalledWith('http://localhost:1/cb?code=abc&state=s');
  });

  it('„auch bauen“ nur, wenn der Server es anbietet (ADR 0427) — und dann mitgeschickt', async () => {
    const ohne = await zeige();
    expect(ohne.querySelector('[data-testid="oauth-bauen"]')).toBeNull();
    act(() => root!.unmount());
    container!.remove();

    info = { ...(info as object), bauenMoeglich: true };
    const el = await zeige();
    await act(async () =>
      (el.querySelector('[data-testid="oauth-bauen"]') as HTMLInputElement).click()
    );
    await act(async () =>
      (el.querySelector('[data-testid="oauth-erlauben"]') as HTMLButtonElement).click()
    );
    expect(post).toHaveBeenCalledWith(
      '/api/oauth/entscheidung',
      expect.objectContaining({ erlaubt: true, bauen: true })
    );
  });

  it('nach einem Entzug: Hinweis, Erlauben erst nach dem Haken, Bestätigung reist mit (B13)', async () => {
    const ohne = await zeige();
    expect(ohne.querySelector('[data-testid="oauth-entzogen"]')).toBeNull();
    expect(
      (ohne.querySelector('[data-testid="oauth-erlauben"]') as HTMLButtonElement).disabled
    ).toBe(false);
    act(() => root!.unmount());
    container!.remove();

    info = { ...(info as object), entzogenAm: '2026-11-10T05:14:23.000Z' };
    const el = await zeige();
    expect(el.querySelector('[data-testid="oauth-entzogen"]')?.textContent).toContain(
      'oauth.entzogen'
    );
    const erlauben = el.querySelector('[data-testid="oauth-erlauben"]') as HTMLButtonElement;
    expect(erlauben.disabled).toBe(true);
    await act(async () => erlauben.click());
    expect(post).not.toHaveBeenCalled();
    // Declining remains possible without the checkbox.
    expect(
      (el.querySelector('[data-testid="oauth-ablehnen"]') as HTMLButtonElement).disabled
    ).toBe(false);

    await act(async () =>
      (el.querySelector('[data-testid="oauth-trotz-entzug"]') as HTMLInputElement).click()
    );
    expect(erlauben.disabled).toBe(false);
    await act(async () => erlauben.click());
    expect(post).toHaveBeenCalledWith(
      '/api/oauth/entscheidung',
      expect.objectContaining({ erlaubt: true, trotzEntzug: true })
    );
  });

  it('eine ungültige Anfrage wird angezeigt, nicht weitergeleitet', async () => {
    infoFehler = new Error('Die Weiterleitung ist für diesen Client nicht eingetragen.');
    const el = await zeige();
    expect(el.querySelector('[data-testid="oauth-fehler"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="oauth-erlauben"]')).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });
});
