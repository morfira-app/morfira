import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { actionWebhookSchema } from '@morfira/zod-schemas';

import {
  feldSchluessel,
  formAusVorlage,
  hatUnlesbareTeile,
  formAusWebhook,
  LEERES_FORMULAR,
  webhookAusForm,
  WEBHOOK_VORLAGEN,
  type HsSource,
  type SigMethod,
  type TsMode,
  type WebhookForm,
} from './webhook-form.js';

const inputCls =
  'w-full px-2 py-1 border border-edge-strong rounded text-xs bg-surface text-content focus:outline-none focus:ring-1 focus:ring-blue-500';
const monoCls = `${inputCls} font-mono`;
const labelCls = 'block text-content-muted mb-0.5';

/**
 * Signature verification, confirmation handshake and forwarded headers of a webhook (ADR 0441)
 * — part of the action's `config.webhook`, saved with the action. The secret only as a
 * reference; the admin creates the value under “Verbindungen › Geheimnisse”. A template replaces the
 * declaration for common senders, without the server knowing a provider.
 *
 * A **stored, invalid** declaration (ADR 0441, addendum M1) is shown as such — the
 * webhook then rejects every delivery — and stays unchanged when other fields are saved, until
 * the admin changes or removes it here.
 */
export default function WebhookDeklaration({
  value,
  onChange,
  appSlug,
}: {
  /** `config.webhook`, as stored — even if invalid. */
  value: unknown;
  onChange: (next: Record<string, unknown> | undefined) => void;
  /** For the link to the app's secrets; without it only the text is shown. */
  appSlug?: string | undefined;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState<WebhookForm>(() => formAusWebhook(value));
  const [geaendert, setGeaendert] = useState(false);
  /** Has the admin explicitly decided about an unreadable stored declaration? */
  const [entschieden, setEntschieden] = useState(false);
  const gespeichertUngueltig =
    !geaendert && value !== undefined && !actionWebhookSchema.safeParse(value).success;
  // Unreadable parts (final round): changes stay in the form, but enter the action only after an
  // explicit decision — otherwise “invalid, everything rejected” would silently become
  // “no check”.
  const gesperrt = hatUnlesbareTeile(value) && !entschieden;

  const uebernimm = (next: WebhookForm, ausdruecklich = false) => {
    setForm(next);
    if (gesperrt && !ausdruecklich) return;
    if (ausdruecklich) setEntschieden(true);
    setGeaendert(true);
    onChange(webhookAusForm(next));
  };
  const set = (patch: Partial<WebhookForm>) => uebernimm({ ...form, ...patch });
  const entfernen = () => {
    setForm({ ...LEERES_FORMULAR });
    setEntschieden(true);
    setGeaendert(true);
    onChange(undefined);
  };

  const deklaration = webhookAusForm(form);
  const pruefung = deklaration ? actionWebhookSchema.safeParse(deklaration) : null;
  // The schema's messages are English and technical — the fields are named, in the
  // language of the interface.
  const fehler =
    pruefung && !pruefung.success
      ? [...new Set(pruefung.error.issues.map((i) => t(feldSchluessel(i.path))))].join(', ')
      : '';

  const feld = (key: keyof WebhookForm, label: string, placeholder: string, mono = true) => (
    <div>
      <label className={labelCls}>{label}</label>
      <input
        type="text"
        value={form[key]}
        onChange={(e) => set({ [key]: e.target.value } as Partial<WebhookForm>)}
        placeholder={placeholder}
        className={mono ? monoCls : inputCls}
      />
    </div>
  );

  return (
    <div className="space-y-2 mt-2 pt-2 border-t border-edge">
      <h5 className="font-medium text-content-muted">{t('actions.webhook.signatureTitle')}</h5>
      <p className="text-content-faint">{t('actions.webhook.signatureHint')}</p>
      <p className="text-content-faint">{t('actions.webhook.replayHint')}</p>
      {gespeichertUngueltig && (
        <div
          className="rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-2 py-1.5 text-red-700 dark:text-red-300"
          role="alert"
          data-testid="webhook-gespeichert-ungueltig"
        >
          <p>{t('actions.webhook.storedInvalid')}</p>
          {gesperrt && <p className="mt-1">{t('actions.webhook.storedUnreadable')}</p>}
          <button type="button" onClick={entfernen} className="mt-1 underline hover:no-underline">
            {t('actions.webhook.storedInvalidRemove')}
          </button>
        </div>
      )}

      <div>
        <label className={labelCls}>{t('actions.webhook.preset')}</label>
        <select
          value=""
          onChange={(e) => {
            const v = WEBHOOK_VORLAGEN[e.target.value];
            if (v) uebernimm(formAusVorlage(v, form), true);
          }}
          className={inputCls}
        >
          <option value="">{t('actions.webhook.presetChoose')}</option>
          {Object.keys(WEBHOOK_VORLAGEN).map((k) => (
            <option key={k} value={k}>
              {t(`actions.webhook.presetName.${k}`)}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className={labelCls}>{t('actions.webhook.method')}</label>
        <select
          value={form.sigMethod}
          onChange={(e) => uebernimm({ ...form, sigMethod: e.target.value as SigMethod }, true)}
          className={inputCls}
        >
          <option value="">{t('actions.webhook.methodNone')}</option>
          <option value="hmac_sha256">{t('actions.webhook.methodHmac')}</option>
          <option value="token">{t('actions.webhook.methodToken')}</option>
        </select>
      </div>

      {form.sigMethod && (
        <>
          {feld('header', t('actions.webhook.header'), 'X-Hub-Signature-256')}
          <div>
            {feld('secretRef', t('actions.webhook.secretRef'), '${secret:db:webhook_secret}')}
            <p className="mt-0.5 text-content-faint">
              {t('actions.webhook.secretRefHint')}{' '}
              {appSlug && (
                <Link
                  to="/$appSlug/admin/integrations"
                  params={{ appSlug }}
                  search={{ tab: 'secrets' }}
                  // New tab: the editor would otherwise discard unsaved changes without asking.
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:underline dark:text-blue-400"
                >
                  {t('actions.webhook.secretRefLink')}
                </Link>
              )}
            </p>
          </div>
          {feld('prefix', t('actions.webhook.prefix'), 'sha256=')}
        </>
      )}

      {form.sigMethod === 'hmac_sha256' && (
        <>
          <div>
            <label className={labelCls}>{t('actions.webhook.encoding')}</label>
            <select
              value={form.encoding}
              onChange={(e) => set({ encoding: e.target.value as 'hex' | 'base64' })}
              className={inputCls}
            >
              <option value="hex">hex</option>
              <option value="base64">base64</option>
            </select>
          </div>
          <div>
            {feld('signedPayload', t('actions.webhook.signedPayload'), '{body}')}
            <p className="mt-0.5 text-content-faint">{t('actions.webhook.signedPayloadHint')}</p>
          </div>
          {feld('sigField', t('actions.webhook.sigField'), 'v1')}
          <div>
            <label className={labelCls}>{t('actions.webhook.timestamp')}</label>
            <select
              value={form.tsMode}
              onChange={(e) => set({ tsMode: e.target.value as TsMode })}
              className={inputCls}
            >
              <option value="">{t('actions.webhook.tsNone')}</option>
              <option value="header">{t('actions.webhook.tsHeader')}</option>
              <option value="field">{t('actions.webhook.tsField')}</option>
            </select>
          </div>
          {form.tsMode && (
            <>
              {feld(
                'tsName',
                t('actions.webhook.tsName'),
                form.tsMode === 'header' ? 'X-Slack-Request-Timestamp' : 't'
              )}
              {feld('tolerance', t('actions.webhook.tolerance'), '300')}
            </>
          )}
        </>
      )}

      <h5 className="font-medium text-content-muted pt-1">{t('actions.webhook.handshakeTitle')}</h5>
      <p className="text-content-faint">{t('actions.webhook.handshakeHint')}</p>
      <div>
        <select
          value={form.hsSource}
          onChange={(e) => set({ hsSource: e.target.value as HsSource })}
          className={inputCls}
          aria-label={t('actions.webhook.handshakeTitle')}
        >
          <option value="">{t('actions.webhook.hsNone')}</option>
          <option value="body">{t('actions.webhook.hsBody')}</option>
          <option value="query">{t('actions.webhook.hsQuery')}</option>
        </select>
      </div>
      {form.hsSource === 'body' && (
        <>
          {feld('hsWhenField', t('actions.webhook.hsWhenField'), 'type')}
          {feld('hsWhenEquals', t('actions.webhook.hsWhenEquals'), 'url_verification')}
          {feld('hsField', t('actions.webhook.hsField'), 'challenge')}
        </>
      )}
      {form.hsSource === 'query' &&
        feld('hsField', t('actions.webhook.hsParam'), 'validationToken')}
      {form.hsSource && (
        <div>
          <label className={labelCls}>{t('actions.webhook.hsRespond')}</label>
          <select
            value={form.hsRespond}
            onChange={(e) => set({ hsRespond: e.target.value as 'text' | 'json' })}
            className={inputCls}
          >
            <option value="text">{t('actions.webhook.respondText')}</option>
            <option value="json">{t('actions.webhook.respondJson')}</option>
          </select>
        </div>
      )}

      <div className="pt-1">
        {feld('forwardHeaders', t('actions.webhook.forwardHeaders'), 'X-GitHub-Event')}
        <p className="mt-0.5 text-content-faint">{t('actions.webhook.forwardHeadersHint')}</p>
      </div>

      {fehler && (
        <p className="text-red-600 dark:text-red-400" role="alert">
          {t('actions.webhook.invalid', { issue: fehler })}
        </p>
      )}
    </div>
  );
}
