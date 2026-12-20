import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { actionWebhookSchema } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0441 in the frontend: An action's webhook declaration can be set in the
 * webhook area, ends up as `config.webhook` (only the secret **reference**), and the
 * latest deliveries show accepted/rejected with the reason in the interface language.
 */

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { post, get, delete: vi.fn() } }));
/** The link to the secrets as a plain `<a>` — without a router, but with its attributes. */
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, target, rel }: { children: unknown; target?: string; rel?: string }) =>
    createElement('a', { target, rel, 'data-testid': 'geheimnis-verweis' }, children as never),
}));

import '../lib/i18n.js';
import i18n from 'i18next';
import { WebhookPanel } from '../features/admin/WebhookPanel.js';
import { ConfirmProvider } from '../features/shared/ConfirmProvider.js';
import {
  feldSchluessel,
  formAusVorlage,
  formAusWebhook,
  hatUnlesbareTeile,
  LEERES_FORMULAR,
  webhookAusForm,
  WEBHOOK_VORLAGEN,
} from '../features/admin/webhook-form.js';

const t = i18n.t.bind(i18n);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Formular ↔ config.webhook', () => {
  it('jede Vorlage ergibt mit Geheimnis-Verweis eine gültige Deklaration', () => {
    for (const [name, vorlage] of Object.entries(WEBHOOK_VORLAGEN)) {
      const w = webhookAusForm({
        ...LEERES_FORMULAR,
        ...vorlage,
        secretRef: '${secret:db:HOOK}',
      });
      expect(actionWebhookSchema.safeParse(w).success, name).toBe(true);
    }
  });

  it('Rundreise: Formular → Deklaration → Formular', () => {
    const w = actionWebhookSchema.parse({
      signature: {
        method: 'hmac_sha256',
        header: 'Stripe-Signature',
        secretRef: '${secret:db:STRIPE}',
        signedPayload: '{timestamp}.{body}',
        fields: { signature: 'v1', timestamp: 't' },
        toleranceSeconds: 120,
      },
      handshake: { source: 'query', param: 'validationToken', respond: 'text' },
      forwardHeaders: ['X-Event'],
    });
    expect(webhookAusForm(formAusWebhook(w))).toEqual(w);
  });

  it('nichts eingestellt ⇒ keine Deklaration', () => {
    expect(webhookAusForm(LEERES_FORMULAR)).toBeUndefined();
  });

  it('nennt bei einem Fehler das Feld, nicht die englische Meldung des Schemas', () => {
    expect(feldSchluessel(['signature', 'signedPayload'])).toBe('actions.webhook.signedPayload');
    expect(feldSchluessel(['signature', 'fields', 'timestamp'])).toBe('actions.webhook.tsName');
    expect(feldSchluessel(['forwardHeaders', 0])).toBe('actions.webhook.forwardHeaders');
  });
});

describe('Vorlagen ersetzen die ganze Deklaration (Nachtrag K2)', () => {
  it('Slack → GitHub → Stripe: kein Handshake, keine Kopfzeilen übrig, der Verweis bleibt', () => {
    let f = { ...LEERES_FORMULAR, secretRef: '${secret:db:HOOK}' };
    for (const name of ['slack', 'github', 'stripe'])
      f = formAusVorlage(WEBHOOK_VORLAGEN[name]!, f);
    const w = webhookAusForm(f) as Record<string, unknown>;
    expect(w['handshake']).toBeUndefined();
    expect(w['forwardHeaders']).toBeUndefined();
    expect(w['signature']).toMatchObject({
      header: 'Stripe-Signature',
      secretRef: '${secret:db:HOOK}',
      fields: { signature: 'v1', timestamp: 't' },
    });
  });
});

describe('Gespeicherte, ungültige Deklaration (Nachtrag M1)', () => {
  it('das Formular liest die lesbaren Felder einer ungültigen Deklaration', () => {
    const f = formAusWebhook({
      signature: {
        method: 'hmac_sha256',
        header: 'X-Sig',
        secretRef: 'klartext',
        toleranceSeconds: 7200,
      },
    });
    expect(f).toMatchObject({ sigMethod: 'hmac_sha256', header: 'X-Sig', tolerance: '7200' });
    expect(formAusWebhook('Unsinn')).toEqual(LEERES_FORMULAR);
  });
});

describe('Webhook-Bereich der Aktion', () => {
  let container: HTMLElement;
  let root: Root;

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function zeige(
    onChange: (next: Record<string, unknown> | undefined) => void,
    webhook: unknown = undefined,
    appSlug: string | undefined = undefined
  ) {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(['action-webhook', 4], { data: { has_webhook: true } });
    qc.setQueryData(['action-webhook-deliveries', 4], {
      data: [
        {
          name: 'webhook:rejected',
          reason: 'timestamp_outside_tolerance',
          bodyVerified: null,
          createdAt: '2026-11-12T08:00:00.000Z',
        },
        {
          name: 'webhook:received',
          reason: null,
          bodyVerified: true,
          createdAt: '2026-11-12T07:59:00.000Z',
        },
      ],
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(
            ConfirmProvider,
            null,
            createElement(WebhookPanel, {
              actionId: 4,
              webhook,
              onWebhookChange: onChange,
              appSlug,
            })
          )
        )
      )
    );
  }

  it('eine Vorlage füllt die Felder; die Deklaration trägt nur den Verweis', () => {
    const onChange = vi.fn();
    zeige(onChange);
    const vorlage = container.querySelector('select') as HTMLSelectElement;
    act(() => {
      vorlage.value = 'github';
      vorlage.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const letzte = onChange.mock.calls.at(-1)?.[0] as { signature: Record<string, unknown> };
    expect(letzte.signature).toMatchObject({
      method: 'hmac_sha256',
      header: 'X-Hub-Signature-256',
      prefix: 'sha256=',
      secretRef: '',
    });
    // Without a reference the declaration is invalid, and the form says which field.
    expect(container.textContent).toContain(t('actions.webhook.secretRef'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      t('actions.webhook.secretRef')
    );
  });

  it('zeigt die letzten Zustellungen mit Grund in der Sprache der Oberfläche', () => {
    zeige(vi.fn());
    const liste = container.querySelector('[data-testid="webhook-zustellungen"]');
    expect(liste?.textContent).toContain(t('actions.webhook.deliveryRejected'));
    expect(liste?.textContent).toContain(t('actions.webhook.reason.timestamp_outside_tolerance'));
    expect(liste?.textContent).toContain(t('actions.webhook.deliveryReceivedVerified'));
  });

  it('eine gespeicherte, ungültige Deklaration wird als solche gezeigt und nicht still ersetzt', () => {
    const onChange = vi.fn();
    zeige(onChange, {
      signature: {
        method: 'hmac_sha256',
        header: 'X-Sig',
        secretRef: '${secret:db:K}',
        toleranceSeconds: 7200,
      },
    });
    const hinweis = container.querySelector('[data-testid="webhook-gespeichert-ungueltig"]');
    expect(hinweis?.textContent).toContain(t('actions.webhook.storedInvalid'));
    // Without intervention the saved declaration stays as it is.
    expect(onChange).not.toHaveBeenCalled();
    const entfernen = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === t('actions.webhook.storedInvalidRemove')
    )!;
    act(() => entfernen.click());
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('„Aktualisieren" lädt die Zustellungen neu', async () => {
    zeige(vi.fn());
    get.mockReset().mockResolvedValue({ data: [] });
    const knopf = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === t('actions.webhook.deliveriesRefresh')
    )!;
    await act(async () => knopf.click());
    expect(get).toHaveBeenCalledWith('/api/admin/actions/4/webhook/deliveries');
  });

  it('eine nicht lesbare Signatur wird nicht still zu „keine Prüfung“ (Schlussrunde)', async () => {
    const onChange = vi.fn();
    zeige(onChange, { signature: 'sha256-hmac-github', forwardHeaders: ['X-GitHub-Event'] });
    const hinweis = () =>
      container.querySelector('[data-testid="webhook-gespeichert-ungueltig"]')?.textContent ?? '';
    expect(hinweis()).toContain(t('actions.webhook.storedUnreadable'));
    // Change only the header rows: The action gets nothing, the notice stays.
    const kopfzeilen = [...container.querySelectorAll('input')].find(
      (i) => i.value === 'X-GitHub-Event'
    )!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(kopfzeilen, 'X-GitHub-Event, X-Neu');
      kopfzeilen.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(hinweis()).toContain(t('actions.webhook.storedInvalid'));
    // Explicitly choose a method: Only now does a (new) declaration go out — with a signature.
    const verfahren = [...container.querySelectorAll('select')].find((sel) =>
      [...sel.options].some((o) => o.value === 'hmac_sha256')
    )!;
    act(() => {
      verfahren.value = 'hmac_sha256';
      verfahren.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({ signature: { method: 'hmac_sha256' } });
  });

  it('der Verweis auf die Geheimnisse öffnet einen neuen Tab', () => {
    zeige(
      vi.fn(),
      { signature: { method: 'token', header: 'X-T', secretRef: '${secret:db:K}' } },
      'app'
    );
    const a = container.querySelector('[data-testid="geheimnis-verweis"]');
    expect(a?.getAttribute('target')).toBe('_blank');
    expect(a?.getAttribute('rel')).toContain('noopener');
  });
});

describe('hatUnlesbareTeile', () => {
  it('erkennt Teile, die das Formular nicht lesen kann', () => {
    expect(hatUnlesbareTeile(undefined)).toBe(false);
    expect(hatUnlesbareTeile(null)).toBe(false);
    expect(hatUnlesbareTeile({ signature: { method: 'x' } })).toBe(false);
    expect(hatUnlesbareTeile('Unsinn')).toBe(true);
    expect(hatUnlesbareTeile({ signature: 'sha256' })).toBe(true);
    expect(hatUnlesbareTeile({ handshake: 1 })).toBe(true);
    expect(hatUnlesbareTeile({ forwardHeaders: 'X-A' })).toBe(true);
  });
});
