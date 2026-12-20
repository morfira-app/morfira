import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * ADR 0446 § 4 in the UI: the connector calls in the “Aufsicht” (Oversight) page (filterable by
 * connector, operation, effect, trigger; “alle der Instanz” (all of the instance) travels along) and the concise overview at the
 * connector (count, error rate, by agents, latest calls; hint to the free path).
 */

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { get, post: vi.fn(), delete: vi.fn() } }));

import '../lib/i18n.js';
import i18n from 'i18next';
import ConnectorAufrufe from '../features/aufsicht/ConnectorAufrufe.js';
import { currentFormatLocale } from '../lib/format-locale.js';
import ConnectorAufrufUebersicht from '../features/admin/ConnectorAufrufUebersicht.js';

const t = i18n.t.bind(i18n);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  get.mockReset();
});

function zeige(el: ReturnType<typeof createElement>): void {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(QueryClientProvider, { client: qc }, el)));
}
const warte = async () => {
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};

const AUFRUF = {
  id: '1',
  zeit: '2026-11-13T10:00:00.000Z',
  appName: 'Service',
  connector: 'jira',
  operation: 'vorgang_loeschen',
  wirkung: 'delete',
  methode: 'DELETE',
  quelle: 'schritt',
  werkzeug: null,
  ausfuehrend: 'mcp',
  ausloeser: 'mcp:claude#4',
  verantwortlich: 'anna',
  status: 204,
  ergebnis: 'ok',
  fehlerArt: null,
  dauerMs: 120,
  zeilen: null,
  anzahl: 1,
};

describe('Connector-Aufrufe in der Aufsicht (ADR 0446)', () => {
  it('zeigt Auslöser, Wirkung und Ergebnis — ohne Werte; Filter reisen als Parameter', async () => {
    get.mockResolvedValue({
      data: { zeilen: [AUFRUF], connectoren: ['jira'], operationen: ['vorgang_loeschen'] },
    });
    zeige(createElement(ConnectorAufrufe, { tage: 7, alle: true }));
    await warte();
    expect(get.mock.calls[0]?.[0]).toBe('/api/apps/aufsicht/connector-aufrufe?tage=7&alle=1');
    const text = container.textContent ?? '';
    expect(text).toContain(t('connectorAufrufe.introAlle'));
    expect(text).toContain(t('connectorAufrufe.art.mcp'));
    expect(text).toContain(t('connectorAufrufe.imAuftrag', { name: 'anna' }));
    expect(text).toContain('jira · vorgang_loeschen');
    expect(text).toContain(t('connectorAufrufe.wirkung.delete'));

    const waehle = async (testId: string, wert: string) => {
      const sel = container.querySelector(`[data-testid="${testId}"]`) as HTMLSelectElement;
      await act(async () => {
        sel.value = wert;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await warte();
    };
    await waehle('aufrufe-connector', 'jira');
    await waehle('aufrufe-wirkung', 'delete');
    await waehle('aufrufe-ausloeser', 'agent');
    expect(get.mock.calls.at(-1)?.[0]).toBe(
      '/api/apps/aufsicht/connector-aufrufe?tage=7&alle=1&connector=jira&wirkung=delete&ausloeser=agent'
    );
  });

  it('ein Aufruf aus einem Automatismus, den ein Agent gebaut hat, trägt die Herkunft (ADR 0448)', async () => {
    get.mockResolvedValue({
      data: {
        zeilen: [
          {
            ...AUFRUF,
            operation: 'anlegen',
            wirkung: 'write',
            methode: 'POST',
            ausfuehrend: 'workflow',
            ausloeser: 'system:event:action:completed',
            verantwortlich: 'admin',
            automatik: [
              {
                art: 'workflow',
                id: 5,
                name: 'Folge',
                agent: {
                  ausfuehrend: 'mcp',
                  agent: 'mcp:claude-code#3',
                  werkzeug: 'create_workflow',
                  aiRunId: 12,
                  am: '2026-11-13T09:00:00.000Z',
                },
                eingeschaltet: { von: 'admin', art: 'mensch', am: '2026-11-13T09:30:00.000Z' },
              },
              {
                art: 'ausloeser',
                id: 8,
                name: 'hook',
                agent: {
                  ausfuehrend: 'bau-assistent',
                  agent: 'anna',
                  werkzeug: 'update_action',
                  am: '2026-11-13T08:00:00.000Z',
                },
                eingeschaltet: null,
              },
            ],
          },
        ],
        connectoren: ['jira'],
        operationen: ['anlegen'],
      },
    });
    zeige(createElement(ConnectorAufrufe, { tage: 7, alle: false }));
    await warte();
    const zeilen = [...container.querySelectorAll('[data-testid="aufruf-automatik"]')].map(
      (e) => e.textContent
    );
    expect(zeilen.length).toBeGreaterThan(0);
    expect(zeilen[0]).toContain(t('connectorAufrufe.automatik.workflow', { name: 'Folge', id: 5 }));
    expect(zeilen[0]).toContain(
      t('connectorAufrufe.automatik.gebaut', {
        agent: 'mcp:claude-code#3',
        am: new Date('2026-11-13T09:00:00.000Z').toLocaleString(currentFormatLocale()),
      })
    );
    // The triggering action (correction round A): last changed, not “built/changed”.
    expect(zeilen[1]).toContain(t('connectorAufrufe.automatik.ausloeser', { name: 'hook', id: 8 }));
    expect(zeilen[1]).toContain(
      t('connectorAufrufe.automatik.geaendert', {
        agent: t('connectorAufrufe.automatik.bauAssistentVon', { name: 'anna' }),
        am: new Date('2026-11-13T08:00:00.000Z').toLocaleString(currentFormatLocale()),
      })
    );
    expect(zeilen[0]).toContain(t('connectorAufrufe.automatik.lauf', { id: 12 }));
    expect(zeilen[0]).toContain(
      t('connectorAufrufe.automatik.eingeschaltet.mensch', {
        von: 'admin',
        am: new Date('2026-11-13T09:30:00.000Z').toLocaleString(currentFormatLocale()),
      })
    );
  });

  it('der freie Pfad: „freier Pfad“ steht einmal, die Operation heißt „ohne Operation“ (Nachabnahme)', async () => {
    get.mockResolvedValue({
      data: {
        zeilen: [
          { ...AUFRUF, operation: '', wirkung: 'read', methode: 'GET', quelle: 'freier_pfad' },
        ],
        connectoren: ['jira'],
        operationen: [],
      },
    });
    zeige(createElement(ConnectorAufrufe, { tage: 7, alle: true }));
    await warte();
    const zeile = container.querySelector('[data-testid="connector-aufruf-zeile"]')!;
    const text = zeile.textContent ?? '';
    expect(text.split(t('connectorAufrufe.quelle.freier_pfad')).length - 1).toBe(1);
    expect(text).toContain(`jira · ${t('connectorAufrufe.freierPfadOperation')}`);
    // No break in the middle of a word: `break-words` instead of `break-all`.
    expect(zeile.innerHTML).not.toContain('break-all');
  });

  it('ohne Aufrufe sagt es das', async () => {
    get.mockResolvedValue({ data: { zeilen: [], connectoren: [], operationen: [] } });
    zeige(createElement(ConnectorAufrufe, { tage: 1, alle: false }));
    await warte();
    expect(container.textContent).toContain(t('connectorAufrufe.leer'));
    expect(container.textContent).toContain(t('connectorAufrufe.intro'));
  });
});

describe('Übersicht am Connector (ADR 0446)', () => {
  it('Zahl, Fehlerquote, durch Agenten; die letzten Aufrufe auf Wunsch', async () => {
    get.mockResolvedValue({
      data: { tage: 7, aufrufe: 40, fehler: 2, durchAgenten: 5, letzte: [AUFRUF] },
    });
    zeige(createElement(ConnectorAufrufUebersicht, { connectorId: 3, freierPfad: false }));
    await warte();
    expect(get.mock.calls[0]?.[0]).toBe('/api/admin/http-connectors/3/aufrufe?tage=7');
    expect(container.textContent).toContain(
      t('connectorAufrufe.uebersicht.zahlen', { count: 40, fehler: 2, quote: 5, agenten: 5 })
    );
    expect(container.querySelector('[data-testid="connector-freier-pfad"]')).toBeNull();
    expect(container.querySelectorAll('[data-testid="connector-aufruf"]')).toHaveLength(0);
    const knopf = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === t('connectorAufrufe.uebersicht.zeigen')
    )!;
    await act(async () => knopf.click());
    expect(container.querySelectorAll('[data-testid="connector-aufruf"]')).toHaveLength(1);
  });

  it('ohne Operationen: der Hinweis, dass Agenten mit freiem Pfad lesen', async () => {
    get.mockResolvedValue({
      data: { tage: 7, aufrufe: 0, fehler: 0, durchAgenten: 0, letzte: [] },
    });
    zeige(createElement(ConnectorAufrufUebersicht, { connectorId: 3, freierPfad: true }));
    await warte();
    expect(container.textContent).toContain(t('connectorAufrufe.freierPfad'));
    expect(container.textContent).toContain(t('connectorAufrufe.uebersicht.keine', { tage: 7 }));
  });

  it('jeder Text in beiden Sprachen', () => {
    const de = i18n.getResourceBundle('de', 'translation') as { connectorAufrufe: object };
    const en = i18n.getResourceBundle('en', 'translation') as { connectorAufrufe: object };
    const schluessel = (o: object, p = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === 'object' ? schluessel(v as object, `${p}${k}.`) : [`${p}${k}`]
      );
    expect(schluessel(de.connectorAufrufe).sort()).toEqual(schluessel(en.connectorAufrufe).sort());
  });
});
