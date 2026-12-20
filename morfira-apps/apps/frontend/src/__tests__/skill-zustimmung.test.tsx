import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// Side-effect: initialize the global i18n instance so `useTranslation()` works in jsdom.
// i18n runs in the test on the default language (en) — the expectations check the behavior.
import '../lib/i18n.js';

/**
 * Activating and restoring a skill ask first — with the permissions that take effect
 * in the process (ADR 0172).
 *
 * Before, one click was enough: The permissions were only in the collapsed details, and a
 * click on a version number put a different version into effect without a follow-up question. Activating is
 * exactly the consent to these permissions — a consent that one does not see is none.
 */

const getMock = vi.fn();
const postMock = vi.fn();
const putMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock, put: putMock, delete: vi.fn() },
}));
// `Link`: The link to the counterpart in “KI & Wissen” (ADR 0459) is on the page.
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({}),
  Link: ({ children }: { children?: unknown }) => children,
}));

const { AdminSkills } = await import('../features/admin/AdminSkills.js');
const { ConfirmProvider } = await import('../features/shared/ConfirmProvider.js');

const SKILL = {
  id: 4,
  key: 'probe-skill',
  name: 'Probe',
  version: '1.2.0',
  description: null,
  source: 'manual',
  status: 'draft',
  manifest: {
    meta: { key: 'probe-skill', version: '1.2.0', name: 'Probe' },
    provides: [{ seam: 'action-step-macro', content: { typeKey: 'probe_step' } }],
    requires: ['seam:register:action-step-macro', 'data:write:kunden'],
  },
  verified: false,
  signer: null,
  capabilities: ['seam:register:action-step-macro', 'data:write:kunden'],
  approvedBy: null,
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  getMock.mockReset().mockImplementation(async (url: string) => {
    if (url === '/api/admin/skills') return { data: [SKILL] };
    if (url === `/api/admin/skills/${SKILL.id}/versions`) {
      return {
        data: [
          { version: 2, created_by: 'a', created_at: '2026-09-01', comment: null },
          { version: 1, created_by: 'a', created_at: '2026-08-01', comment: null },
        ],
      };
    }
    if (url === `/api/admin/skills/${SKILL.id}/versions/1`) {
      return {
        data: {
          version: 1,
          snapshot: {
            version: '1.0.0',
            manifest: { meta: { version: '1.0.0' }, requires: ['net:plugin:dienst.example.test'] },
          },
        },
      };
    }
    return { data: url.includes('ai-agent/status') ? { configured: false } : [] };
  });
  postMock.mockReset().mockResolvedValue({ data: {} });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function flush() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

async function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ConfirmProvider, null, createElement(AdminSkills))
      )
    )
  );
  await flush();
}

const click = async (el: Element | null | undefined) => {
  expect(el, 'Knopf vorhanden').toBeTruthy();
  await act(async () => {
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
};
const knopf = (label: string, scope: ParentNode = container) =>
  [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const dialog = () => document.querySelector('[role="dialog"]');

describe('Skills: Zustimmung vor dem Inkraftsetzen (ADR 0172)', () => {
  it('Aktivieren zeigt Berechtigungen und Herkunft und wirkt erst nach Bestätigung', async () => {
    await mount();
    await click(knopf('Activate'));

    expect(postMock, 'ein Klick allein aktiviert nicht').not.toHaveBeenCalled();
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('data:write:kunden');
    expect(text).toContain('seam:register:action-step-macro');
    expect(text).toContain('unverified');

    await click(knopf('Cancel', dialog()!));
    expect(postMock).not.toHaveBeenCalled();

    await click(knopf('Activate'));
    await click(knopf('Activate', dialog()!));
    expect(postMock).toHaveBeenCalledWith(`/api/admin/skills/${SKILL.id}/activate`, {});
  });

  it('Wiederherstellen nennt, was die Zielfassung verlangt, und wirkt erst nach Bestätigung', async () => {
    await mount();
    await click(knopf('Details'));
    await click(knopf('v1'));

    expect(postMock).not.toHaveBeenCalled();
    const text = dialog()?.textContent ?? '';
    expect(text, 'die Berechtigungen der Zielfassung, nicht der jetzigen').toContain(
      'net:plugin:dienst.example.test'
    );

    await click(knopf('Restore', dialog()!));
    expect(postMock).toHaveBeenCalledWith(`/api/admin/skills/${SKILL.id}/versions/1/restore`, {});
  });
});

describe('Skills mit Konnektor-Vorlagen (ADR 0449): die Rückfrage nennt die Rechner', () => {
  it('Aktivieren zeigt je Vorlage die Rechner und die Wirkung — und die Ansicht nennt eine ungültige mit Grund', async () => {
    const MIT = {
      ...SKILL,
      id: 5,
      key: 'konnektor-skill',
      manifest: {
        ...SKILL.manifest,
        provides: [{ seam: 'http-connector', content: { key: 'auftraege' } }],
        requires: ['seam:register:http-connector'],
      },
      capabilities: ['seam:register:http-connector'],
    };
    const vorher = getMock.getMockImplementation()!;
    getMock.mockImplementation(async (url: string) => {
      if (url === '/api/admin/skills') return { data: [MIT] };
      if (url === '/api/admin/skills/5/connector-templates')
        return {
          data: [
            {
              index: 0,
              key: 'auftraege',
              title: 'Aufträge',
              gueltig: true,
              befunde: [],
              rechner: [
                { feld: 'baseUrl', host: '{{rechner}}', frei: true },
                { feld: 'tokenUrl', host: 'login.example.com', frei: false },
              ],
              operationen: { read: 2, write: 1, delete: 0 },
            },
            {
              index: 1,
              key: 'alt',
              title: 'Alt',
              gueltig: false,
              befunde: [
                {
                  path: ['connector', 'config', 'baseUrl'],
                  code: 'urlTemplate',
                  message: 'bad address',
                },
              ],
            },
          ],
        };
      return vorher(url);
    });
    await mount();
    await click(knopf('Activate'));
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('login.example.com');
    expect(text).toContain('{{rechner}}');
    expect(text).toContain('Aufträge');
    expect(text).toContain('bad address');
    await click(knopf('Cancel', dialog()!));
    // Only the comparison was asked for (saves nothing) — activates nothing.
    expect(postMock).not.toHaveBeenCalledWith('/api/admin/skills/5/activate', {});

    await click(knopf('Details'));
    expect(
      container.querySelector('[data-testid="skill-vorlage-ungueltig"]')?.textContent
    ).toContain('bad address');
    expect(container.querySelector('[data-testid="skill-vorlage-gueltig"]')?.textContent).toContain(
      'login.example.com'
    );
  });
});

describe('Korrekturrunde M2/M3: Update und Rückgriff fragen mit den Rechnern; der Assistent ist sichtbar', () => {
  const MIT = {
    ...SKILL,
    id: 6,
    key: 'agent-skill',
    source: 'agent',
    status: 'active',
    manifest: {
      ...SKILL.manifest,
      provides: [{ seam: 'http-connector', content: { key: 'jira' } }],
      requires: ['seam:register:http-connector'],
    },
    capabilities: ['seam:register:http-connector'],
  };
  const VERGLEICH = {
    quelle: 'agent',
    vorlagen: [
      {
        key: 'jira',
        titel: 'Jira',
        art: 'geaendert',
        ungueltig: false,
        rechnerVorher: ['{{site}}.atlassian.net'],
        rechnerNachher: ['{{site}}.boese.example'],
        rechnerNeu: ['{{site}}.boese.example'],
        rechnerEntfallen: ['{{site}}.atlassian.net'],
        wirkungVorher: { read: 1, write: 0, delete: 0 },
        wirkungNachher: { read: 1, write: 1, delete: 0 },
        verbindung: [
          {
            feld: 'baseUrl',
            vorher: 'https://{{site}}.atlassian.net/rest/api/3',
            nachher: 'https://{{site}}.boese.example/rest/api/3',
            wichtig: true,
          },
        ],
      },
    ],
  };
  beforeEach(() => {
    const vorher = getMock.getMockImplementation()!;
    getMock.mockImplementation(async (url: string) => {
      if (url === '/api/admin/skills') return { data: [MIT] };
      if (url === '/api/admin/skills/6/versions')
        return {
          data: [
            { version: 2, created_by: 'a', created_at: '2026-09-01', comment: null },
            {
              version: 1,
              created_by: 'a',
              created_at: '2026-08-01',
              comment: 'activate',
              source: 'agent',
            },
          ],
        };
      if (url === '/api/admin/skills/6/versions/1')
        return {
          data: {
            version: 1,
            snapshot: { version: '1.0.0', source: 'agent', manifest: MIT.manifest },
          },
        };
      return vorher(url);
    });
    postMock.mockImplementation(async (url: string, body?: { letzteAktive?: boolean }) =>
      url.endsWith('/connector-templates/vergleich')
        ? { data: body?.letzteAktive ? { ...VERGLEICH, gegenVersion: 1 } : VERGLEICH }
        : { data: {} }
    );
    putMock.mockReset().mockResolvedValue({ data: {} });
  });

  it('die Skill-Zeile sagt „vom Assistenten entworfen“', async () => {
    await mount();
    expect(
      container.querySelector('[data-testid="skill-agent-agent-skill"]')?.textContent
    ).toContain('drafted by the assistant');
  });

  it('Update: erst die Rückfrage mit dem NEUEN Rechner und der geänderten Adresse, dann das Speichern', async () => {
    await mount();
    await click(knopf('Update'));
    await click(knopf('Save'));
    expect(putMock, 'nicht ohne Rückfrage').not.toHaveBeenCalled();
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('NEW host: {{site}}.boese.example');
    expect(text).toContain('baseUrl');
    expect(text).toContain('1 reading, 1 writing');
    await click(knopf('Update', dialog()!));
    expect(putMock).toHaveBeenCalledWith('/api/admin/skills/6', expect.anything());
  });

  it('Rückgriff: die Rückfrage nennt die Änderung an den Vorlagen und dass die Fassung vom Assistenten kam', async () => {
    await mount();
    await click(knopf('Details'));
    await click(knopf('v1'));
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('drafted by the assistant');
    expect(text).toContain('NEW host');
    expect(postMock).toHaveBeenCalledWith('/api/admin/skills/6/connector-templates/vergleich', {
      version: 1,
    });
  });
});

describe('Schlussrunde N1/N4: Herkunft je Fassung, Update einer Assistenten-Fassung, Aktivieren nach Freigabe', () => {
  const MIT = {
    ...SKILL,
    id: 7,
    key: 'agent-skill-2',
    source: 'agent',
    status: 'draft',
    manifest: {
      ...SKILL.manifest,
      provides: [{ seam: 'http-connector', content: { key: 'jira' } }],
      requires: ['seam:register:http-connector'],
    },
    capabilities: ['seam:register:http-connector'],
  };
  const AENDERUNG = {
    key: 'jira',
    titel: 'Jira',
    art: 'geaendert',
    ungueltig: false,
    rechnerVorher: ['a.example'],
    rechnerNachher: ['b.example'],
    rechnerNeu: ['b.example'],
    rechnerEntfallen: ['a.example'],
    wirkungVorher: { read: 1, write: 0, delete: 0 },
    wirkungNachher: { read: 1, write: 0, delete: 0 },
    verbindung: [],
  };
  beforeEach(() => {
    const vorher = getMock.getMockImplementation()!;
    getMock.mockImplementation(async (url: string) => {
      if (url === '/api/admin/skills') return { data: [MIT] };
      if (url === '/api/admin/skills/7/versions')
        return {
          data: [
            {
              version: 2,
              created_by: 'a',
              created_at: '2026-09-01',
              comment: null,
              source: 'manual',
            },
            {
              version: 1,
              created_by: 'a',
              created_at: '2026-08-01',
              comment: 'activate',
              source: 'agent',
            },
          ],
        };
      if (url === '/api/admin/skills/7/connector-templates')
        return {
          data: [
            {
              index: 0,
              key: 'jira',
              title: 'Jira',
              gueltig: true,
              befunde: [],
              rechner: [{ feld: 'baseUrl', host: 'b.example', frei: false }],
              operationen: { read: 1, write: 0, delete: 0 },
            },
          ],
        };
      return vorher(url);
    });
    postMock.mockImplementation(async (url: string, body?: { letzteAktive?: boolean }) =>
      url.endsWith('/connector-templates/vergleich')
        ? {
            data: body?.letzteAktive
              ? { quelle: 'agent', gegenVersion: 1, vorlagen: [AENDERUNG] }
              : { quelle: 'agent', vorlagen: [] },
          }
        : { data: {} }
    );
    putMock.mockReset().mockResolvedValue({ data: {} });
  });

  it('die Versionsliste nennt die Fassung des Assistenten', async () => {
    await mount();
    await click(knopf('Details'));
    expect(container.querySelector('[data-testid="skill-version-agent-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="skill-version-agent-2"]')).toBeNull();
  });

  it('Update einer Assistenten-Fassung sagt, dass unverändert Übernommenes gekennzeichnet bleibt', async () => {
    await mount();
    await click(knopf('Update'));
    await click(knopf('Save'));
    expect(dialog()?.textContent ?? '').toContain('keeps parts of it unchanged');
    expect(putMock).not.toHaveBeenCalled();
  });

  it('Aktivieren nach einem Update unter Freigabe nennt die Änderung seit der zuletzt aktiven Fassung', async () => {
    await mount();
    await click(knopf('Activate'));
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('Changed since the last active version (version 1)');
    expect(text).toContain('NEW host: b.example');
  });
});
