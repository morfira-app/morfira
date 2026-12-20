import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * “So bindest du deinen Agenten an” (How to connect your agent) (ADR 0425, E29): per client the
 * finished building block with the instance's MCP address — with the fresh token, otherwise with a
 * placeholder — and the download of the root certificate **only** if the instance really has its
 * own CA (recognized by the content type; without a TLS proxy the SPA answers every path with 200).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const { einbindung, mcpAdresse, TOKEN_PLATZHALTER } = await import('../einbindung.js');
const { default: AgentEinbinden } = await import('../AgentEinbinden.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;
let kopfTyp = 'application/x-x509-ca-cert';

beforeEach(() => {
  kopfTyp = 'application/x-x509-ca-cert';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, headers: new Headers({ 'content-type': kopfTyp }) }))
  );
});

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

async function zeige(token: string | null) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  await act(async () => r.render(createElement(AgentEinbinden, { token })));
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });
  return container;
}

describe('Bausteine je Client (rein)', () => {
  const ORIGIN = 'https://192.0.2.10';

  it('nennt die MCP-Adresse der Instanz und das Token', () => {
    expect(mcpAdresse(`${ORIGIN}/`)).toBe(`${ORIGIN}/mcp`);
    const cc = einbindung('claude-code', { origin: ORIGIN, token: 'tok', eigeneCa: true });
    expect(cc.code).toBe(
      `claude mcp add --transport http morfira ${ORIGIN}/mcp --header "Authorization: Bearer tok"`
    );
    expect(cc.brauchtZertifikat).toBe(true);
    const json = JSON.parse(
      einbindung('mcp-json', { origin: ORIGIN, token: 'tok', eigeneCa: false }).code!
    );
    expect(json.mcpServers.morfira).toEqual({
      type: 'http',
      url: `${ORIGIN}/mcp`,
      headers: { Authorization: 'Bearer tok' },
    });
  });

  it('ohne frisches Token steht der Platzhalter — nie ein leerer Wert', () => {
    const e = einbindung('claude-code', { origin: ORIGIN, token: null, eigeneCa: false });
    expect(e.code).toContain(`Bearer ${TOKEN_PLATZHALTER}`);
  });

  it('Copilot Studio und die Cloud-Clients brauchen das Zertifikat nicht (sie rufen aus fremden Netzen)', () => {
    expect(
      einbindung('copilot-studio', { origin: ORIGIN, token: 't', eigeneCa: true }).brauchtZertifikat
    ).toBe(false);
    // Claude and ChatGPT sign in via OAuth (ADR 0426): only the address, never a token.
    expect(einbindung('cloud', { origin: ORIGIN, token: 't', eigeneCa: true })).toEqual({
      code: `${ORIGIN}/mcp`,
      brauchtZertifikat: false,
    });
  });
});

describe('Anzeige in „Mein Konto → Agenten“', () => {
  it('zeigt den Baustein mit dem frischen Token und bei eigener CA den Download', async () => {
    const el = await zeige('frisch-123');
    expect(el.querySelector('[data-testid="agent-einbinden-code"]')?.textContent).toContain(
      'Bearer frisch-123'
    );
    const ca = el.querySelector('[data-testid="agent-einbinden-ca"] a');
    expect(ca?.getAttribute('href')).toBe('/morfira-root.crt');
  });

  it('kein Download, wenn die Antwort kein Zertifikat ist (SPA-Startseite ohne TLS-Proxy)', async () => {
    kopfTyp = 'text/html';
    const el = await zeige(null);
    expect(el.querySelector('[data-testid="agent-einbinden-ca"]')).toBeNull();
    expect(el.querySelector('[data-testid="agent-einbinden-code"]')?.textContent).toContain(
      TOKEN_PLATZHALTER
    );
  });
});
