import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { api, ApiClientError } from '../../lib/api-client.js';
import type { IntakeListItem } from './AdminIntake.js';
import ErrorNotice from './ErrorNotice.js';
import OAuth2ClientFields from './OAuth2ClientFields.js';
import { parseAllowHosts, useOAuth2ClientForm } from './oauth2-client-form.js';

type IntakeType = 'imap' | 'filesystem' | 'webdav';
type ProcessedAction = 'none' | 'delete' | 'move';
/** Sign-in method of a mailbox (ADR 0438) — stored without a value it means `password`. */
type MailAuthKind = 'password' | 'oauth2_client';
const MAIL_AUTH_KINDS: readonly MailAuthKind[] = ['password', 'oauth2_client'];

interface Props {
  appId: number;
  // When provided the modal edits an existing intake, otherwise it creates a new one.
  intake?: IntakeListItem;
  onSaved: () => void;
  onClose: () => void;
}

export function IntakeFormModal({ appId, intake, onSaved, onClose }: Props) {
  const { t } = useTranslation();
  const isEdit = intake !== undefined;

  const [type, setType] = useState<IntakeType>((intake?.intake_type as IntakeType) ?? 'imap');
  const [name, setName] = useState(intake?.name ?? '');
  // Credentials (imap + webdav)
  const [username, setUsername] = useState(intake?.config.username ?? '');
  const [password, setPassword] = useState('');
  const [secretRef, setSecretRef] = useState(intake?.secret_ref ?? '');
  // imap
  const [host, setHost] = useState(intake?.config.host ?? '');
  const [port, setPort] = useState(intake?.config.port ? String(intake.config.port) : '');
  const [ssl, setSsl] = useState(intake?.config.ssl ?? true);
  const [mailbox, setMailbox] = useState(intake?.config.mailbox ?? '');
  // Sign-in of the mailbox (ADR 0438): password as before or OAuth2 client credentials
  const savedAuth = intake?.config.auth;
  const [authKind, setAuthKind] = useState<MailAuthKind>(
    savedAuth?.kind === 'oauth2_client' ? 'oauth2_client' : 'password'
  );
  const oauth2 = useOAuth2ClientForm(
    savedAuth?.kind === 'oauth2_client' ? savedAuth : undefined,
    t
  );
  const [allowHostsText, setAllowHostsText] = useState(
    (savedAuth?.kind === 'oauth2_client' ? (savedAuth.allowPrivateHosts ?? []) : []).join('\n')
  );
  // filesystem
  const [fsPath, setFsPath] = useState(
    intake?.intake_type === 'filesystem' ? (intake.config.path ?? '') : ''
  );
  const [readyDelay, setReadyDelay] = useState(
    intake?.config.readyDelaySeconds ? String(intake.config.readyDelaySeconds) : ''
  );
  // webdav
  const [baseUrl, setBaseUrl] = useState(intake?.config.baseUrl ?? '');
  const [davPath, setDavPath] = useState(
    intake?.intake_type === 'webdav' ? (intake.config.path ?? '') : ''
  );
  // File providers, shared
  const [recursive, setRecursive] = useState(intake?.config.recursive ?? false);
  const [processedAction, setProcessedAction] = useState<ProcessedAction>(
    intake?.config.processedAction ?? 'none'
  );
  const [movePath, setMovePath] = useState(intake?.config.movePath ?? '');
  // shared
  const [pollInterval, setPollInterval] = useState(
    intake?.config.pollIntervalSeconds ? String(intake.config.pollIntervalSeconds) : ''
  );
  const [targetEvent, setTargetEvent] = useState(intake?.config.targetEvent ?? '');
  const [mimeWhitelist, setMimeWhitelist] = useState(
    (intake?.config.mimeWhitelist ?? []).join(', ')
  );
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState<unknown>(null);

  const isFile = type === 'filesystem' || type === 'webdav';
  const useOAuth2 = type === 'imap' && authKind === 'oauth2_client';
  // Password fields only where one is needed — with OAuth2 a token signs in.
  const hasCredentials = (type === 'imap' && !useOAuth2) || type === 'webdav';

  function buildConfig(): Record<string, unknown> {
    const mimes = mimeWhitelist
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    const common: Record<string, unknown> = {
      ...(pollInterval ? { pollIntervalSeconds: parseInt(pollInterval, 10) } : {}),
      ...(targetEvent.trim() ? { targetEvent: targetEvent.trim() } : {}),
      ...(mimes.length > 0 ? { mimeWhitelist: mimes } : {}),
    };
    if (type === 'imap') {
      let auth: Record<string, unknown> | undefined;
      if (useOAuth2) {
        // The same checks as in the REST API form: plaintext secret, JSON, host with port.
        const allowPrivateHosts = parseAllowHosts(allowHostsText, t);
        auth = {
          ...oauth2.build(),
          ...(allowPrivateHosts.length > 0 ? { allowPrivateHosts } : {}),
        };
      } else if (savedAuth) {
        // Whoever switches from OAuth2 back to password saves it explicitly.
        auth = { kind: 'password' };
      }
      return {
        ...common,
        host,
        username,
        ssl,
        ...(port ? { port: parseInt(port, 10) } : {}),
        ...(mailbox.trim() ? { mailbox: mailbox.trim() } : {}),
        ...(auth ? { auth } : {}),
      };
    }
    const fileCommon: Record<string, unknown> = {
      ...common,
      ...(recursive ? { recursive: true } : {}),
      ...(processedAction !== 'none' ? { processedAction } : {}),
      ...(processedAction === 'move' && movePath.trim() ? { movePath: movePath.trim() } : {}),
    };
    if (type === 'filesystem') {
      return {
        ...fileCommon,
        path: fsPath,
        ...(readyDelay ? { readyDelaySeconds: parseInt(readyDelay, 10) } : {}),
      };
    }
    return {
      ...fileCommon,
      baseUrl,
      username,
      ...(davPath.trim() ? { path: davPath.trim() } : {}),
    };
  }

  const mutation = useMutation({
    mutationFn: () => {
      const config = buildConfig();
      const body = {
        name,
        type,
        config,
        // With OAuth2 no password goes along — a stored one stays untouched, but is not used.
        ...(hasCredentials && password ? { password } : {}),
        ...(hasCredentials && !password && secretRef ? { secretRef } : {}),
      };
      if (isEdit) return api.put(`/api/admin/intakes/${intake.id}`, body);
      return api.post(`/api/admin/apps/${appId}/intakes`, body);
    },
    onSuccess: () => onSaved(),
    // As in the REST API form (ADR 0069/0435): field findings of the server via `ErrorNotice`, a
    // check of the form itself as an already translated sentence.
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setError('');
        setSaveError(err);
      } else {
        setSaveError(null);
        setError(apiErrorLine(err, t));
      }
    },
  });

  const inputCls =
    'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
  const labelCls = 'block text-sm font-medium text-content-strong mb-1';

  const canSave =
    name.trim().length > 0 &&
    (type === 'imap'
      ? host.trim() && username.trim()
      : type === 'filesystem'
        ? fsPath.trim()
        : baseUrl.trim() && username.trim()) &&
    !mutation.isPending;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-surface rounded-xl shadow-2xl p-6 max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto">
        <h3 className="text-base font-semibold text-content mb-4">
          {isEdit ? t('intake.editTitle') : t('intake.createTitle')}
        </h3>

        <div className="space-y-3">
          <div>
            <label className={labelCls}>{t('intake.nameLabel')}</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>{t('intake.typeLabel')}</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as IntakeType)}
              disabled={isEdit}
              className={`${inputCls} disabled:opacity-60`}
            >
              <option value="imap">{t('intake.type_imap')}</option>
              <option value="filesystem">{t('intake.type_filesystem')}</option>
              <option value="webdav">{t('intake.type_webdav')}</option>
            </select>
          </div>

          {type === 'imap' && (
            <>
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className={labelCls}>{t('intake.hostLabel')}</label>
                  <input
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="imap.example.com"
                    className={inputCls}
                  />
                </div>
                <div className="w-24">
                  <label className={labelCls}>{t('intake.portLabel')}</label>
                  <input
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    placeholder={ssl ? '993' : '143'}
                    className={inputCls}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-content-strong">
                <input type="checkbox" checked={ssl} onChange={(e) => setSsl(e.target.checked)} />
                {t('intake.sslLabel')}
              </label>
              <div>
                <label className={labelCls}>{t('intake.authLabel')}</label>
                <select
                  value={authKind}
                  onChange={(e) => {
                    setAuthKind(e.target.value as MailAuthKind);
                    // A message about the other sign-in method no longer applies here.
                    setError('');
                    setSaveError(null);
                  }}
                  className={inputCls}
                >
                  {MAIL_AUTH_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`intake.auth.${k}`)}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {type === 'filesystem' && (
            <div>
              <label className={labelCls}>{t('intake.pathLabel')}</label>
              <input
                type="text"
                value={fsPath}
                onChange={(e) => setFsPath(e.target.value)}
                placeholder="/data/scan/incoming"
                className={`${inputCls} font-mono`}
              />
              <p className="mt-1 text-xs text-content-faint">{t('intake.pathHint')}</p>
            </div>
          )}

          {type === 'webdav' && (
            <div className="flex gap-3">
              <div className="flex-1">
                <label className={labelCls}>{t('intake.baseUrlLabel')}</label>
                <input
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://cloud.example/remote.php/dav/files/user"
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div className="w-28">
                <label className={labelCls}>{t('intake.davPathLabel')}</label>
                <input
                  type="text"
                  value={davPath}
                  onChange={(e) => setDavPath(e.target.value)}
                  placeholder="/Scans"
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>
          )}

          {(hasCredentials || useOAuth2) && (
            <div>
              <label className={labelCls}>{t('intake.usernameLabel')}</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={inputCls}
              />
              {useOAuth2 && (
                <p className="mt-1 text-xs text-content-faint">{t('intake.oauth2UsernameHint')}</p>
              )}
            </div>
          )}

          {useOAuth2 && (
            <OAuth2ClientFields
              form={oauth2}
              hint={t('intake.oauth2Hint')}
              scopePlaceholder="https://outlook.office365.com/.default"
            >
              <div>
                <label className={labelCls}>{t('intake.oauth2AllowHostsLabel')}</label>
                <textarea
                  value={allowHostsText}
                  onChange={(e) => setAllowHostsText(e.target.value)}
                  rows={2}
                  placeholder={'keycloak.intern\n10.0.0.5'}
                  className={`${inputCls} font-mono text-xs`}
                />
                <p className="mt-1 text-xs text-content-faint">
                  {t('intake.oauth2AllowHostsHint')}
                </p>
              </div>
            </OAuth2ClientFields>
          )}

          {hasCredentials && (
            <>
              <div>
                <label className={labelCls}>{t('intake.passwordLabel')}</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isEdit ? t('intake.passwordKeep') : ''}
                  autoComplete="new-password"
                  className={inputCls}
                />
                <p className="mt-1 text-xs text-content-faint">{t('intake.passwordHint')}</p>
              </div>
              <div>
                <label className={labelCls}>{t('intake.secretRefLabel')}</label>
                <input
                  type="text"
                  value={secretRef}
                  onChange={(e) => setSecretRef(e.target.value)}
                  placeholder="db:intake_pass"
                  className={`${inputCls} font-mono`}
                />
                <p className="mt-1 text-xs text-content-faint">{t('intake.secretRefHint')}</p>
              </div>
            </>
          )}

          {type === 'imap' && (
            <div className="flex gap-3">
              <div className="flex-1">
                <label className={labelCls}>{t('intake.mailboxLabel')}</label>
                <input
                  type="text"
                  value={mailbox}
                  onChange={(e) => setMailbox(e.target.value)}
                  placeholder="INBOX"
                  className={inputCls}
                />
              </div>
              <div className="w-32">
                <label className={labelCls}>{t('intake.intervalLabel')}</label>
                <input
                  type="number"
                  value={pollInterval}
                  onChange={(e) => setPollInterval(e.target.value)}
                  placeholder="300"
                  className={inputCls}
                />
              </div>
            </div>
          )}

          {isFile && (
            <>
              <label className="flex items-center gap-2 text-sm text-content-strong">
                <input
                  type="checkbox"
                  checked={recursive}
                  onChange={(e) => setRecursive(e.target.checked)}
                />
                {t('intake.recursiveLabel')}
              </label>
              <div className="flex gap-3">
                {type === 'filesystem' && (
                  <div className="w-40">
                    <label className={labelCls}>{t('intake.readyDelayLabel')}</label>
                    <input
                      type="number"
                      value={readyDelay}
                      onChange={(e) => setReadyDelay(e.target.value)}
                      placeholder="15"
                      className={inputCls}
                    />
                  </div>
                )}
                <div className="w-32">
                  <label className={labelCls}>{t('intake.intervalLabel')}</label>
                  <input
                    type="number"
                    value={pollInterval}
                    onChange={(e) => setPollInterval(e.target.value)}
                    placeholder="300"
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>{t('intake.processedActionLabel')}</label>
                <select
                  value={processedAction}
                  onChange={(e) => setProcessedAction(e.target.value as ProcessedAction)}
                  className={inputCls}
                >
                  <option value="none">{t('intake.processedNone')}</option>
                  <option value="delete">{t('intake.processedDelete')}</option>
                  <option value="move">{t('intake.processedMove')}</option>
                </select>
              </div>
              {processedAction === 'move' && (
                <div>
                  <label className={labelCls}>{t('intake.movePathLabel')}</label>
                  <input
                    type="text"
                    value={movePath}
                    onChange={(e) => setMovePath(e.target.value)}
                    placeholder={type === 'webdav' ? '/Verarbeitet' : '/data/scan/processed'}
                    className={`${inputCls} font-mono`}
                  />
                </div>
              )}
            </>
          )}

          <div>
            <label className={labelCls}>{t('intake.targetEventLabel')}</label>
            <input
              type="text"
              value={targetEvent}
              onChange={(e) => setTargetEvent(e.target.value)}
              placeholder={type === 'imap' ? 'email:received' : 'document:received'}
              className={`${inputCls} font-mono`}
            />
            <p className="mt-1 text-xs text-content-faint">{t('intake.targetEventHint')}</p>
          </div>

          <div>
            <label className={labelCls}>{t('intake.mimeWhitelistLabel')}</label>
            <input
              type="text"
              value={mimeWhitelist}
              onChange={(e) => setMimeWhitelist(e.target.value)}
              placeholder="application/pdf, image/png"
              className={`${inputCls} font-mono`}
            />
            <p className="mt-1 text-xs text-content-faint">{t('intake.mimeWhitelistHint')}</p>
          </div>
        </div>

        {error && <p className="mt-2 text-xs text-red-500 dark:text-red-400">{error}</p>}
        {saveError !== null && <ErrorNotice error={saveError} className="mt-2" />}

        <div className="flex justify-end gap-3 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={() => mutation.mutate()}
            disabled={!canSave}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {mutation.isPending ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
