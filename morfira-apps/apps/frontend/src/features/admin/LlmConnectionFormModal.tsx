import { useState } from 'react';
import {
  defaultDataLocation,
  FILE_ACTIONS,
  isFileAction,
  isPiiAction,
  PII_ACTIONS,
  type DataLocation,
  type FileAction,
  type PiiAction,
} from '@morfira/builder-shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { useConnectionScope } from './connections/scope.js';
import { LLM_PRESETS, slugify, type LlmPreset } from './connections/llm-presets.js';
import type { LlmConnectionItem, LlmProviderMeta } from './AdminLlm.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface Props {
  /** Existing connection = edit, otherwise create. */
  connection?: LlmConnectionItem;
  providers: LlmProviderMeta[];
  onSaved: () => void;
  onClose: () => void;
}

/**
 * Form of an LLM connection. The key is **never** stored here: the field takes a
 * secret **reference** (`env:NAME` or `db:NAME`) — the plaintext lives in the secret store
 * or the environment (coding rule 15e). The templates only prefill the form.
 */
export default function LlmConnectionFormModal({ connection, providers, onSaved, onClose }: Props) {
  const { t } = useTranslation();
  const { basePath } = useConnectionScope();
  const isEdit = connection !== undefined;

  const [name, setName] = useState(connection?.name ?? '');
  const [slug, setSlug] = useState(connection?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(isEdit);
  const [provider, setProvider] = useState(connection?.provider ?? 'openai-compatible');
  const [baseUrl, setBaseUrl] = useState(String(connection?.config?.['baseUrl'] ?? ''));
  const [defaultModel, setDefaultModel] = useState(
    String(connection?.config?.['defaultModel'] ?? '')
  );
  // The key itself — only on the way in. The server stores it encrypted and
  // keeps only the reference on the connection. Empty when editing: a stored key
  // is never returned, an empty field leaves it untouched.
  const [apiKey, setApiKey] = useState('');
  const [secretRef, setSecretRef] = useState(connection?.secret_ref ?? '');
  const [useExistingSecret, setUseExistingSecret] = useState(Boolean(connection?.secret_ref));
  const [forwardEndUser, setForwardEndUser] = useState(
    connection?.config?.['forwardEndUser'] === true
  );
  // Empty = default from the address; set = the admin's decision (ADR 0186). When editing
  // it must be in the form, otherwise it would be lost on saving (PUT replaces `config`).
  const gespeicherterOrt = connection?.config?.['dataLocation'];
  const [dataLocation, setDataLocation] = useState<DataLocation | ''>(
    gespeicherterOrt === 'local' || gespeicherterOrt === 'external' ? gespeicherterOrt : ''
  );
  // Empty = default (external: pseudonymize, ADR 0255); set = decision. Like `dataLocation`
  // it must be in the form when editing, otherwise it would be lost on saving.
  const gespeicherteAktion = connection?.config?.['piiAction'];
  const [piiAction, setPiiAction] = useState<PiiAction | ''>(
    isPiiAction(gespeicherteAktion) ? gespeicherteAktion : ''
  );
  // Images and PDFs (ADR 0256): empty = default (external: block), set = decision.
  const gespeicherteDateiRegel = connection?.config?.['fileAction'];
  const [fileAction, setFileAction] = useState<FileAction | ''>(
    isFileAction(gespeicherteDateiRegel) ? gespeicherteDateiRegel : ''
  );
  const [headersText, setHeadersText] = useState(
    connection?.config?.['headers'] ? JSON.stringify(connection.config['headers'], null, 2) : ''
  );
  // `timeoutSeconds` is the configuration key (the conversion to milliseconds for the
  // driver is done by `llm-connections.ts`) — here it is only made visible. It used to be
  // evaluated but maintained nowhere.
  const [timeoutSeconds, setTimeoutSeconds] = useState(
    typeof connection?.config?.['timeoutSeconds'] === 'number'
      ? String(connection.config['timeoutSeconds'])
      : ''
  );
  // The output limits per turn (ADR 0323): they were always evaluated, maintained nowhere — and
  // because saving reassembles `config`, every edit deleted a value set via API.
  const zahlAusConfig = (key: string): string =>
    typeof connection?.config?.[key] === 'number' ? String(connection.config[key]) : '';
  const [agentMaxTokens, setAgentMaxTokens] = useState(zahlAusConfig('agentMaxTokens'));
  // How the service switches off thinking (ADR 0550) — empty: Morfira sends nothing.
  const [denkenAus, setDenkenAus] = useState(
    typeof connection?.config?.['denkenAus'] === 'string'
      ? (connection.config['denkenAus'] as string)
      : ''
  );
  const [chatMaxTokens, setChatMaxTokens] = useState(zahlAusConfig('chatMaxTokens'));
  const [error, setError] = useState<string | null>(null);

  const providerMeta = providers.find((p) => p.type === provider);
  // The same computation as on the server (`connectionDataLocation`): the address counts only if the
  // driver reads it — live, while it is being typed.
  const vorgabeOrt = defaultDataLocation(baseUrl.trim(), providerMeta?.needsBaseUrl === true);
  // The protection works only if the connection leaves the house — otherwise there is nothing to choose.
  const wirksamerOrt = dataLocation || vorgabeOrt;

  const applyPreset = (preset: LlmPreset) => {
    if (!name) setName(preset.label);
    if (!slugTouched) setSlug(slugify(preset.label));
    setProvider(preset.provider);
    setBaseUrl(preset.baseUrl ?? '');
    setDefaultModel(preset.defaultModel ?? '');
    setForwardEndUser(preset.forwardEndUser === true);
    setHeadersText(preset.headers ? JSON.stringify(preset.headers, null, 2) : '');
    setTimeoutSeconds('');
    setAgentMaxTokens('');
    setChatMaxTokens('');
    // A template brings its address along — the classification follows it automatically again.
    setDataLocation('');
  };

  const save = useMutation({
    mutationFn: () => {
      let headers: Record<string, string> | undefined;
      if (headersText.trim()) {
        headers = JSON.parse(headersText) as Record<string, string>;
      }
      const config = {
        ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
        ...(defaultModel.trim() ? { defaultModel: defaultModel.trim() } : {}),
        ...(headers ? { headers } : {}),
        ...(forwardEndUser ? { forwardEndUser: true } : {}),
        ...(denkenAus && provider === 'openai-compatible' ? { denkenAus } : {}),
        ...(Number(timeoutSeconds) > 0 ? { timeoutSeconds: Number(timeoutSeconds) } : {}),
        ...(Number(agentMaxTokens) > 0 ? { agentMaxTokens: Number(agentMaxTokens) } : {}),
        ...(Number(chatMaxTokens) > 0 ? { chatMaxTokens: Number(chatMaxTokens) } : {}),
        ...(dataLocation ? { dataLocation } : {}),
        ...(piiAction ? { piiAction } : {}),
        ...(fileAction ? { fileAction } : {}),
      };
      const body = {
        name: name.trim(),
        provider,
        config,
        // Either the plaintext key (which the server encrypts) OR a reference to an
        // existing secret — never both, and the plaintext never ends up in a DB column.
        ...(useExistingSecret
          ? secretRef.trim()
            ? { secretRef: secretRef.trim() }
            : {}
          : apiKey.trim()
            ? { apiKey: apiKey.trim() }
            : {}),
      };
      if (isEdit) return api.put(`/api/admin/llm-connections/${connection.id}`, body);
      return api.post(`${basePath}/llm-connections`, { ...body, slug: slug.trim() });
    },
    onSuccess: onSaved,
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const onSubmit = () => {
    setError(null);
    if (!name.trim()) return setError(t('llm.errName'));
    if (!isEdit && !/^[a-z0-9][a-z0-9-]{1,59}$/.test(slug.trim()))
      return setError(t('llm.errSlug'));
    if (providerMeta?.needsBaseUrl && !baseUrl.trim()) return setError(t('llm.errBaseUrl'));
    if (useExistingSecret && secretRef.trim() && !/^(env|db):.+/.test(secretRef.trim())) {
      return setError(t('llm.errSecretRef'));
    }
    if (!isEdit && !useExistingSecret && !apiKey.trim()) return setError(t('llm.errApiKey'));
    if (headersText.trim()) {
      try {
        JSON.parse(headersText);
      } catch {
        return setError(t('llm.errHeaders'));
      }
    }
    save.mutate();
  };

  const input =
    'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface text-content focus:outline-none focus:ring-2 focus:ring-blue-500';
  const label = 'block text-xs font-medium text-content-muted mb-1';

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-surface rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
        <h2 className="text-lg font-semibold text-content mb-4">
          {isEdit ? t('llm.editTitle') : t('llm.createTitle')}
        </h2>

        {!isEdit && (
          <div className="mb-4">
            <span className={label}>{t('llm.presetLabel')}</span>
            <div className="flex flex-wrap gap-2">
              {LLM_PRESETS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className="px-3 py-1 text-xs rounded-lg border border-edge-strong text-content-strong hover:bg-surface-muted"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className={label} htmlFor="llm-name">
              {t('llm.nameLabel')}
            </label>
            <input
              id="llm-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!slugTouched && !isEdit) setSlug(slugify(e.target.value));
              }}
              className={input}
            />
          </div>

          <div>
            <label className={label} htmlFor="llm-slug">
              {t('llm.slugLabel')}
            </label>
            <input
              id="llm-slug"
              value={slug}
              disabled={isEdit}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
              className={`${input} font-mono disabled:opacity-60`}
              spellCheck={false}
            />
            <p className="mt-1 text-xs text-content-faint">
              {t('llm.slugHint', { example: `@${slug || 'slug'}/modell` })}
            </p>
          </div>

          <div>
            <label className={label} htmlFor="llm-provider">
              {t('llm.providerLabel')}
            </label>
            <select
              id="llm-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className={input}
            >
              {providers.map((p) => (
                <option key={p.type} value={p.type}>
                  {p.type}
                </option>
              ))}
            </select>
          </div>

          {providerMeta?.needsBaseUrl !== false && (
            <div>
              <label className={label} htmlFor="llm-base-url">
                {t('llm.baseUrlLabel')}
              </label>
              <input
                id="llm-base-url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://openrouter.ai/api/v1"
                className={`${input} font-mono`}
                spellCheck={false}
              />
            </div>
          )}

          <div>
            <label className={label} htmlFor="llm-data-location">
              {t('llm.dataLocationLabel')}
            </label>
            <select
              id="llm-data-location"
              value={dataLocation}
              onChange={(e) => setDataLocation(e.target.value as DataLocation | '')}
              className={input}
            >
              <option value="">
                {t('llm.dataLocationOptionAuto', {
                  value: t(
                    vorgabeOrt === 'local' ? 'llm.dataLocationLocal' : 'llm.dataLocationExternal'
                  ),
                })}
              </option>
              <option value="local">{t('llm.dataLocationOptionLocal')}</option>
              <option value="external">{t('llm.dataLocationOptionExternal')}</option>
            </select>
            <p className="mt-1 text-xs text-content-faint">{t('llm.dataLocationHint')}</p>
          </div>

          {wirksamerOrt === 'external' ? (
            <div>
              <label className={label} htmlFor="llm-pii-action">
                {t('llm.piiActionLabel')}
              </label>
              <select
                id="llm-pii-action"
                value={piiAction}
                onChange={(e) => setPiiAction(e.target.value as PiiAction | '')}
                className={input}
              >
                <option value="">
                  {t('llm.piiActionOptionAuto', { value: t('llm.piiAction_pseudonymize') })}
                </option>
                {PII_ACTIONS.map((a) => (
                  <option key={a} value={a}>
                    {t(`llm.piiAction_${a}`)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-content-faint">
                {t(`llm.piiActionHint_${piiAction || 'pseudonymize'}`)}
              </p>
              <label className={`${label} mt-3`} htmlFor="llm-file-action">
                {t('llm.fileActionLabel')}
              </label>
              <select
                id="llm-file-action"
                value={fileAction}
                onChange={(e) => setFileAction(e.target.value as FileAction | '')}
                className={input}
              >
                <option value="">
                  {t('llm.fileActionOptionAuto', { value: t('llm.fileAction_block') })}
                </option>
                {FILE_ACTIONS.map((a) => (
                  <option key={a} value={a}>
                    {t(`llm.fileAction_${a}`)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-content-faint">
                {t(`llm.fileActionHint_${fileAction || 'block'}`)}
              </p>
            </div>
          ) : (
            <p className="text-xs text-content-faint" data-testid="llm-pii-local">
              {t('llm.piiActionLocal')}
            </p>
          )}

          <div>
            <label className={label} htmlFor="llm-api-key">
              {t('llm.apiKeyLabel')}
            </label>
            <input
              id="llm-api-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              disabled={useExistingSecret}
              placeholder={isEdit ? t('llm.apiKeyKeep') : 'sk-…'}
              className={`${input} font-mono disabled:opacity-50`}
              autoComplete="new-password"
              spellCheck={false}
            />
            <p className="mt-1 text-xs text-content-faint">{t('llm.apiKeyHint')}</p>

            <label className="mt-2 flex items-center gap-2 text-xs text-content-muted">
              <input
                type="checkbox"
                checked={useExistingSecret}
                onChange={(e) => setUseExistingSecret(e.target.checked)}
              />
              {t('llm.useExistingSecret')}
            </label>
            {useExistingSecret && (
              <>
                <input
                  id="llm-secret-ref"
                  value={secretRef}
                  onChange={(e) => setSecretRef(e.target.value)}
                  placeholder="db:mein_schluessel"
                  className={`${input} font-mono mt-2`}
                  spellCheck={false}
                />
                <p className="mt-1 text-xs text-content-faint">{t('llm.secretRefHint')}</p>
              </>
            )}
          </div>

          <div>
            <label className={label} htmlFor="llm-default-model">
              {t('llm.defaultModelLabel')}
            </label>
            <input
              id="llm-default-model"
              value={defaultModel}
              onChange={(e) => setDefaultModel(e.target.value)}
              placeholder="anthropic/claude-sonnet-4"
              className={`${input} font-mono`}
              spellCheck={false}
            />
          </div>

          <details className="text-xs">
            <summary className="cursor-pointer select-none text-content-subtle">
              {t('llm.advanced')}
            </summary>
            <div className="mt-3 space-y-3">
              <div>
                <label className={label} htmlFor="llm-timeout">
                  {t('llm.timeoutLabel')}
                </label>
                <input
                  id="llm-timeout"
                  type="number"
                  min="1"
                  value={timeoutSeconds}
                  onChange={(e) => setTimeoutSeconds(e.target.value)}
                  placeholder="120"
                  className={input}
                />
                <p className="mt-1 text-content-faint">{t('llm.timeoutHint')}</p>
              </div>
              {/* Only the OpenAI-compatible driver reads them; the Anthropic driver has fixed limits
                  (ADR 0271 — beyond that its SDK requires streaming). */}
              {provider === 'openai-compatible' && (
                <>
                  <div>
                    <label className={label} htmlFor="llm-agent-max-tokens">
                      {t('llm.agentMaxTokensLabel')}
                    </label>
                    <input
                      id="llm-agent-max-tokens"
                      type="number"
                      min="1"
                      value={agentMaxTokens}
                      onChange={(e) => setAgentMaxTokens(e.target.value)}
                      placeholder="16000"
                      className={input}
                    />
                    <p className="mt-1 text-content-faint">{t('llm.agentMaxTokensHint')}</p>
                  </div>
                  <div>
                    <label className={label} htmlFor="llm-chat-max-tokens">
                      {t('llm.chatMaxTokensLabel')}
                    </label>
                    <input
                      id="llm-chat-max-tokens"
                      type="number"
                      min="1"
                      value={chatMaxTokens}
                      onChange={(e) => setChatMaxTokens(e.target.value)}
                      placeholder="1024"
                      className={input}
                    />
                    <p className="mt-1 text-content-faint">{t('llm.chatMaxTokensHint')}</p>
                  </div>
                </>
              )}
              <div>
                <label className={label} htmlFor="llm-headers">
                  {t('llm.headersLabel')}
                </label>
                <textarea
                  id="llm-headers"
                  value={headersText}
                  onChange={(e) => setHeadersText(e.target.value)}
                  rows={4}
                  className={`${input} font-mono`}
                  spellCheck={false}
                />
              </div>
              {provider === 'openai-compatible' && (
                <div>
                  <label className={label} htmlFor="llm-denken-aus">
                    {t('llm.denkenAusLabel')}
                  </label>
                  <select
                    id="llm-denken-aus"
                    value={denkenAus}
                    onChange={(e) => setDenkenAus(e.target.value)}
                    className={input}
                    data-testid="llm-denken-aus"
                  >
                    <option value="">{t('llm.denkenAusNicht')}</option>
                    <option value="reasoning_effort">reasoning_effort: none</option>
                    <option value="enable_thinking">
                      chat_template_kwargs.enable_thinking: false
                    </option>
                  </select>
                  <p className="mt-1 text-content-faint">{t('llm.denkenAusHint')}</p>
                </div>
              )}
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={forwardEndUser}
                  onChange={(e) => setForwardEndUser(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-xs text-content-muted">
                  {t('llm.forwardEndUserLabel')}
                  <span className="block text-content-faint">{t('llm.forwardEndUserHint')}</span>
                </span>
              </label>
            </div>
          </details>
        </div>

        {error && <p className="mt-3 text-xs text-red-500 dark:text-red-400">{error}</p>}

        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm rounded-lg text-content-muted hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={onSubmit}
            disabled={save.isPending}
            className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {save.isPending ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
