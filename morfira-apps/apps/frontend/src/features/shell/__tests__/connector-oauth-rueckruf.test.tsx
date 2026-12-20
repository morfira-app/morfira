import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The callback page of connecting (ADR 0442, `/oauth/connector-callback/<key>`): `code` and
 * `state` are taken from the address **before** any redirect (`merkeRueckruf`, K1), picked up once
 * and sent **signed in** together with the key to the server. The result is a sentence of its own,
 * translated; the provider's text follows verbatim. Without a callback (back, reload) there is
 * nothing to complete — no error (K5). The way back leads only to a path of this interface.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    // Framed, so that “no text present” (return value = key) does not hold for every key.
    t: (key: string, o?: Record<string, unknown>) =>
      o ? `«${key}» ${JSON.stringify(o)}` : `«${key}»`,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<object>()),
  useParams: () => ({ schluessel: 'KEY-7' }),
}));

let antwort: unknown = null;
let fehler: unknown = null;
const post = vi.fn(async (..._a: unknown[]) => {
  if (fehler) throw fehler;
  return { data: antwort };
});
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: { post: (...a: unknown[]) => post(...a) },
}));

const { default: Rueckruf } = await import('../ConnectorOAuthCallback.js');
const {
  grundSatz,
  holeRueckweg,
  merkeRueckweg,
  merkeRueckruf,
  nimmRueckruf,
  rueckrufAusAdresse,
  verbindenFehlerSatz,
} = await import('../../admin/connector-oauth.js');
const { ApiClientError } = await import('../../../lib/api-client.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  antwort = {
    connectorId: 7,
    state: 'connected',
    account: { source: 'id_token', label: 'Erika', tls: true },
  };
  fehler = null;
  post.mockClear();
  sessionStorage.clear();
  window.history.replaceState(
    null,
    '',
    '/oauth/connector-callback/KEY-7?code=CODE-1&state=STATE-1&iss=x'
  );
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

async function zeige() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(Rueckruf));
  });
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('Rückruf merken (K1)', () => {
  it('liest state/code/error aus der Adresse — ohne state nichts; Anbietertext gekürzt (K6)', () => {
    expect(rueckrufAusAdresse('?state=s&code=c', 'K')).toEqual({
      schluessel: 'K',
      state: 's',
      code: 'c',
    });
    expect(
      rueckrufAusAdresse(`?state=s&error=access_denied&error_description=${'x'.repeat(3000)}`, 'K')
        ?.errorDescription
    ).toHaveLength(1000);
    expect(rueckrufAusAdresse('?code=c', 'K')).toBeNull();
  });

  it('merkt einmalig, nur für den eigenen Schlüssel, und liefert die saubere Adresse', () => {
    expect(merkeRueckruf('?state=s&code=GEHEIM', 'K')).toBe('/oauth/connector-callback/K');
    expect(nimmRueckruf('ANDERER')).toBeNull(); // wrong key — and consumed
    merkeRueckruf('?state=s&code=GEHEIM', 'K');
    expect(nimmRueckruf('K')).toMatchObject({ state: 's', code: 'GEHEIM' });
    expect(nimmRueckruf('K')).toBeNull();
    expect(merkeRueckruf('', 'K')).toBeNull();
  });
});

describe('Rückruf-Seite', () => {
  it('schickt einmal angemeldet ab — mit Schlüssel — und nimmt Code und state aus der Adresszeile', async () => {
    await zeige();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]![0]).toBe('/api/admin/http-connectors/oauth/complete');
    expect(post.mock.calls[0]![1]).toEqual({
      schluessel: 'KEY-7',
      state: 'STATE-1',
      code: 'CODE-1',
      iss: 'x',
    });
    expect(window.location.search).toBe('');
    expect(window.location.href).not.toContain('CODE-1');
    expect(container!.textContent).toContain('connectorOAuth.completedAs');
  });

  it('nimmt den vom Router gemerkten Rückruf (nach dem Login)', async () => {
    merkeRueckruf('?state=GEMERKT&code=C2', 'KEY-7');
    window.history.replaceState(null, '', '/oauth/connector-callback/KEY-7');
    await zeige();
    expect(post.mock.calls[0]![1]).toMatchObject({ state: 'GEMERKT', code: 'C2' });
  });

  it('ohne TLS dieselbe Aussage wie die Liste: ungeprüft (K3)', async () => {
    antwort = {
      connectorId: 7,
      state: 'connected',
      account: { source: 'id_token', label: 'Erika', tls: false },
    };
    await zeige();
    expect(container!.textContent).toContain('connectorOAuth.completedAsUnverified');
  });

  it('N3: konnte der alte Zugang beim Anbieter nicht widerrufen werden, sagt die Seite es', async () => {
    antwort = {
      connectorId: 7,
      state: 'connected',
      account: { source: 'none' },
      previousRevoked: 'failed',
    };
    await zeige();
    expect(
      container!.querySelector('[data-testid="connector-oauth-alt-nicht-widerrufen"]')
    ).not.toBeNull();
  });

  it('N4: bei falschem Aussteller steht da, was kam', async () => {
    fehler = new ApiClientError(
      {
        code: 'CONNECTOR_OAUTH_FAILED',
        message: 'x',
        details: {
          grund: 'issuer_mismatch',
          received: 'https://a.example/',
          expected: 'https://a.example',
        },
      },
      400
    );
    await zeige();
    expect(container!.textContent).toContain('connectorOAuth.fail.issuerReceived');
    expect(container!.textContent).toContain('https://a.example/');
  });

  it('Zurück/Neuladen ohne Rückruf: nichts abzuschließen, kein roter Fehler (K5)', async () => {
    window.history.replaceState(null, '', '/oauth/connector-callback/KEY-7');
    await zeige();
    expect(post).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="connector-oauth-nichts"]')).not.toBeNull();
    expect(container!.querySelector('[role="alert"]')).toBeNull();
  });

  it('ein fremder state wird als eigener Satz gemeldet', async () => {
    fehler = new ApiClientError(
      { code: 'CONNECTOR_OAUTH_FAILED', message: 'x', details: { grund: 'state_foreign' } },
      403
    );
    await zeige();
    expect(container!.textContent).toContain('connectorOAuth.fail.state_foreign');
  });

  it('die Absage des Anbieters steht wörtlich hinter dem eigenen Satz', async () => {
    fehler = new ApiClientError(
      {
        code: 'CONNECTOR_OAUTH_FAILED',
        message: 'x',
        details: { grund: 'provider_error', error: 'access_denied', description: 'User declined' },
      },
      400
    );
    await zeige();
    expect(container!.textContent).toContain(
      '«connectorOAuth.fail.provider_error» — access_denied: User declined'
    );
  });
});

describe('Sätze zu Fehlern und Gründen (ADR 0442, Schlussrunde)', () => {
  const t = ((key: string, o?: Record<string, unknown>) =>
    o ? `«${key}» ${JSON.stringify(o)}` : `«${key}»`) as unknown as Parameters<
    typeof verbindenFehlerSatz
  >[1];
  it('ungültige gespeicherte Deklaration nennt das Feld', () => {
    expect(
      verbindenFehlerSatz({ grund: 'invalid_descriptor', path: ['auth', 'revocationUrl'] }, t)
    ).toContain('connectorOAuth.revocationUrlLabel');
  });
  it('ohne deklarierten Aussteller: erwartet ist der Ursprung der Autorisierung, nicht „—“', () => {
    const satz = verbindenFehlerSatz(
      {
        grund: 'issuer_mismatch',
        received: 'https://b.example',
        expected: 'https://a.example',
        expectedArt: 'authorize_origin',
      },
      t
    );
    expect(satz).toContain('issuerReceivedOrigin');
    expect(satz).toContain('https://a.example');
  });
  it('geänderter Geheimnis-Verweis wird beim Namen genannt', () => {
    const satz = grundSatz(
      {
        connectorId: 1,
        state: 'reconnect_required',
        reason: 'config_changed',
        changedFields: ['clientSecretRef'],
        redirectUri: 'x',
      },
      t
    );
    expect(satz).toContain('config_changed_fields');
    expect(satz).toContain('clientSecretRefLabel');
  });
});

describe('Rückweg', () => {
  it('nur ein Pfad dieser Oberfläche', () => {
    merkeRueckweg('/test/admin/integrations?tab=data-sources');
    expect(holeRueckweg()).toBe('/test/admin/integrations?tab=data-sources');
    merkeRueckweg('//boese.example/x');
    expect(holeRueckweg()).toBe('/admin-global/connections?tab=data-sources');
    merkeRueckweg('https://boese.example/x');
    expect(holeRueckweg()).toBe('/admin-global/connections?tab=data-sources');
  });
});
