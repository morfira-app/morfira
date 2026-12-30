import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Guard for ADR 0174 in the frontend:
 *
 * - **Finding 2:** before importing a bundle there is a preview with confirmation — pages,
 *   actions with external effect, connectors, JS functions and what arrives disabled.
 * - **Finding 5:** a new MCP access does not silently get “all apps”; the form
 *   used to always send `appIds: []`, and the backend read that as “every released app”.
 * - **Finding 6:** “Neu generieren” (regenerate) on the webhook asks back, because the old address dies immediately.
 */

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { post, get, delete: vi.fn() } }));

import '../lib/i18n.js';
import i18n from 'i18next';
import {
  formatImportPreview,
  formatImportResult,
  type ImportPreview,
} from '../features/admin/import-preview.js';
import { mcpClientRequest } from '../features/admin/AdminMcpClients.js';
import { WebhookPanel } from '../features/admin/WebhookPanel.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';

const t = i18n.t.bind(i18n);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const VORSCHAU: ImportPreview = {
  application: { slug: 'fremd', name: 'Fremde App' },
  slugTaken: false,
  pages: [{ slug: 'start', title: 'Startseite' }],
  actionCount: 2,
  externalSteps: [
    {
      action: 'melden',
      type: 'http_request',
      target: 'https://hook.example/x',
      usesInstanceSecret: true,
    },
  ],
  connectors: [
    {
      kind: 'http',
      name: 'intranet',
      target: 'http://10.0.0.5',
      privateHosts: ['10.0.0.5'],
      usesInstanceSecret: false,
    },
  ],
  jsFunctions: ['rechne'],
  stylesheetCount: 0,
  deactivations: [
    { kind: 'http_connector', name: 'intranet', reasons: ['private_hosts'] },
    { kind: 'js_function', name: 'rechne', reasons: ['js_code'] },
  ],
};

describe('Webhook-Fundstelle in der Vorschau (ADR 0441, Schlussrunde)', () => {
  it('nennt eine ungültige Webhook-Einstellung schon vor dem Import, mit übersetztem Feld', () => {
    const text = formatImportPreview(
      {
        ...VORSCHAU,
        webhookFehler: { action: 'Eingang', path: ['signature', 'toleranceSeconds'] },
      },
      t
    );
    expect(text).toContain(
      t('importPreview.webhookInvalid', { action: 'Eingang', feld: t('actions.webhook.tolerance') })
    );
  });
});

describe('Zweite Runde N1: was ein importierter Connector tut', () => {
  it('nennt jede Operation (Heikles zuerst, „liest per POST — nicht bestätigt“), Kopfzeilen mit Wert und POST-Quellen', () => {
    const text = formatImportPreview(
      {
        ...VORSCHAU,
        connectors: [
          {
            kind: 'http',
            name: 'dienst',
            target: 'https://x.example.org',
            privateHosts: [],
            usesInstanceSecret: false,
            defaultHeaders: { 'X-A': '1' },
            operations: [
              {
                key: 'liste',
                label: 'Liste',
                effect: 'read',
                method: 'GET',
                path: '/l',
                params: [],
              },
              {
                key: 'weg',
                label: 'Weg',
                effect: 'delete',
                method: 'DELETE',
                path: '/w',
                params: [],
              },
              {
                key: 'suche',
                label: 'Suche',
                effect: 'read',
                method: 'POST',
                path: '/s',
                params: [],
              },
            ],
          },
        ],
        postSources: [{ ort: 'start', name: 'treffer', connector: 'dienst', operation: 'suche' }],
        deactivations: [{ kind: 'http_connector', name: 'dienst', reasons: ['operations'] }],
      },
      t
    );
    expect(text).toContain(t('importPreview.connectorDoes', { name: 'dienst' }));
    expect(text).toContain(`${t('httpConnectors.defaultHeadersSent')}: X-A=1`);
    expect(text).toContain(`POST /s — ${t('httpConnectors.postReadUnconfirmed')}`);
    expect(text.indexOf('(weg)')).toBeLessThan(text.indexOf('(liste)'));
    expect(text).toContain('• start · treffer → dienst · suche');
    expect(text).toContain(t('importPreview.reason.operations'));
  });
});

describe('Schlussrunde M-a: ein ungültiger Connector steht vorher in der Vorschau', () => {
  it('nennt Connector und Feld', () => {
    const text = formatImportPreview(
      {
        ...VORSCHAU,
        connectorFehler: {
          connector: 'dienst',
          path: ['defaultHeaders', 'X-HTTP-Method-Override'],
          message: 'x',
        },
      },
      t
    );
    expect(text).toContain(
      t('importPreview.connectorInvalid', {
        connector: 'dienst',
        feld: 'defaultHeaders.X-HTTP-Method-Override',
      })
    );
  });
});

describe('Befund 2: Vorschau vor dem Import', () => {
  it('nennt Seiten, Außenwirkung samt Ziel, Connectoren, Code und das Deaktivierte', () => {
    const text = formatImportPreview(VORSCHAU, t);
    for (const erwartet of [
      'Startseite',
      'melden: http_request → https://hook.example/x',
      'intranet (HTTP) → http://10.0.0.5',
      '10.0.0.5',
      'rechne',
    ]) {
      expect(text).toContain(erwartet);
    }
    // The section “wird deaktiviert angelegt” (is created disabled) names both objects.
    const abschnitt = text.slice(text.indexOf(t('importPreview.deactivated')));
    expect(abschnitt).toContain('intranet');
    expect(abschnitt).toContain('rechne');
  });

  it('das Ergebnis meldet Deaktiviertes — und schweigt, wenn nichts deaktiviert wurde', () => {
    expect(formatImportResult(VORSCHAU.deactivations, t)).toContain('rechne');
    expect(formatImportResult([], t)).toBe('');
  });

  it('das Ergebnis nennt SQL, das noch auf das Schema der Quell-App zeigt (EL10)', () => {
    const umschrieb = {
      from: 'arch',
      to: 'buero',
      rewritten: 4,
      blocked: ['pages[2].elements[0].data_source.query'],
    };
    const text = formatImportResult([], t, umschrieb);
    expect(text).toContain('arch');
    expect(text).toContain('buero');
    expect(text).toContain('pages[2].elements[0].data_source.query');
    // Successful rewrites alone need no hint.
    expect(formatImportResult([], t, { ...umschrieb, blocked: [] })).toBe('');
  });

  it('beide Import-Wege der App-Liste reichen den Schema-Befund an den Hinweis weiter', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/features/admin/AdminAppsList.tsx'),
      'utf8'
    );
    expect(
      src.match(
        /formatImportResult\(res\.data\.deactivated \?\? \[\], t, res\.data\.schemaRewrite\)/g
      )
    ).toHaveLength(2);
  });

  it('beide Import-Wege holen die Vorschau und fragen, bevor sie importieren', () => {
    // A template file has a preview of its own (ADR 0638): the app preview rejects bilingual templates.
    for (const [datei, adresse] of [
      ['AdminAppsList.tsx', '/api/admin/apps/import/preview'],
      ['AdminTemplates.tsx', '/api/admin/app-templates/import/preview'],
    ] as const) {
      const src = readFileSync(resolve(process.cwd(), 'src/features/admin', datei), 'utf8');
      const vorschau = src.indexOf(`'${adresse}'`);
      const frage = src.indexOf('await confirm(', vorschau);
      const import_ = src.indexOf('importMutation.mutate(', frage);
      expect(vorschau, `${datei}: keine Vorschau`).toBeGreaterThan(0);
      expect(frage, `${datei}: keine Rückfrage nach der Vorschau`).toBeGreaterThan(vorschau);
      expect(import_, `${datei}: Import nicht hinter der Rückfrage`).toBeGreaterThan(frage);
    }
  });
});

describe('Befund 5: MCP-Zugang nur mit bewusster App-Auswahl', () => {
  const basis = { name: ' crm ', scopes: ['records:read' as const], expiresOn: '' };

  it('ohne Auswahl entsteht kein Anfragekörper — „alle" gibt es nicht aus Versehen', () => {
    expect(mcpClientRequest({ ...basis, appIds: [], allApps: false })).toBeNull();
  });

  it('gewählte Apps reisen als Liste, „alle" nur ausdrücklich als leere Liste', () => {
    expect(mcpClientRequest({ ...basis, appIds: [3, 5], allApps: false })?.appIds).toEqual([3, 5]);
    expect(mcpClientRequest({ ...basis, appIds: [3], allApps: true })?.appIds).toEqual([]);
  });

  it('das Ablaufdatum wird ein Zeitpunkt am Ende des gewählten Tages', () => {
    const body = mcpClientRequest({
      ...basis,
      appIds: [3],
      allApps: false,
      expiresOn: '2027-03-31',
    });
    const ende = new Date(body!.expiresAt!);
    expect(ende.getFullYear()).toBe(2027);
    expect(ende.getMonth()).toBe(2);
    expect(ende.getDate()).toBe(31);
    expect(ende.getHours()).toBe(23);
    expect(mcpClientRequest({ ...basis, appIds: [3], allApps: false })).not.toHaveProperty(
      'expiresAt'
    );
  });

  it('das Formular schickt keine fest verdrahtete leere App-Liste mehr', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/features/admin/AdminMcpClients.tsx'),
      'utf8'
    );
    expect(src).not.toMatch(/appIds:\s*\[\],?\s*\n\s*\}\)/);
  });
});

describe('Befund 6: Webhook „Neu generieren" fragt zurück', () => {
  let container: HTMLElement;
  let root: Root;

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('erzeugt kein neues Token, bevor die Rückfrage bestätigt ist', async () => {
    post.mockReset().mockResolvedValue({ data: {} });
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(['action-webhook', 4], { data: { has_webhook: true } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(ConfirmProvider, null, createElement(WebhookPanel, { actionId: 4 }))
        )
      )
    );

    const knopf = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === t('actions.webhook.regenerate')
    );
    expect(knopf).toBeDefined();
    act(() => knopf!.click());
    expect(post).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain(t('actions.webhook.confirmRegenerate'));

    const bestaetigen = [...dialog!.querySelectorAll('button')].find(
      (b) => b.textContent === t('actions.webhook.regenerate')
    );
    await act(async () => bestaetigen!.click());
    expect(post).toHaveBeenCalledWith('/api/admin/actions/4/webhook', {});
  });
});
