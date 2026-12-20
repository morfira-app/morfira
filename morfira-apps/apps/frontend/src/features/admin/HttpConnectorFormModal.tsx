import { useEffect, useMemo, useRef, useState } from 'react';
import { pfadAnBasis } from '@morfira/builder-shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import type {
  ConnectorOperation,
  HttpConnectorConfig,
  HttpConnectorAuth,
} from '@morfira/zod-schemas';
import { httpConnectorConfigSchema, istMethodenKopfzeile } from '@morfira/zod-schemas';

import { api, ApiClientError } from '../../lib/api-client.js';
import { useConfirmOptional } from '../shared/ConfirmProvider.js';
import { useDialogFokus } from '../shared/use-dialog-fokus.js';
import ErrorNotice from './ErrorNotice.js';
import {
  DIALOG_FORMULAR,
  FUSS,
  HUELLE,
  INHALT,
  KOPF,
  MELDUNGEN,
} from './connector-vorlagen/dialog-bauform.js';
import type { HttpConnectorListItem } from './AdminHttpConnectors.js';
import { useConnectionScope } from './connections/scope.js';
import OAuth2ClientFields from './OAuth2ClientFields.js';
import { parseAllowHosts, useOAuth2ClientForm } from './oauth2-client-form.js';
import OAuth2UserFields from './OAuth2UserFields.js';
import { useOAuth2UserForm } from './oauth2-user-form.js';
import ConnectorOperationsSection from './connector-operations/ConnectorOperationsSection.js';
import BeschreibungLaden from './connector-operations/BeschreibungLaden.js';
import { useBeschreibung } from './connector-operations/use-beschreibung.js';
import {
  operationUsageText,
  operationUsagesOf,
  type OperationUsage,
} from './connector-operations/operation-usages.js';

interface Props {
  connector?: HttpConnectorListItem;
  /** `oauthDisconnected`: saving ended a connected account (ADR 0442, N3). */
  onSaved: (ergebnis?: { oauthDisconnected?: { revoked: string } }) => void;
  onClose: () => void;
}

type AuthKind = HttpConnectorAuth['kind'];
const AUTH_KINDS: readonly AuthKind[] = [
  'none',
  'bearer',
  'header',
  'query',
  'basic',
  'oauth2_client',
  'oauth2_user',
];

const inputCls =
  'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const monoCls = `${inputCls} font-mono`;
const labelCls = 'block text-sm font-medium text-content-strong mb-1';

/** Reads a `${secret:…}`-style ref from an auth field, tolerating a missing key. */
function refOf(auth: HttpConnectorAuth | undefined, key: string): string {
  return auth && key in auth ? String((auth as unknown as Record<string, unknown>)[key] ?? '') : '';
}

/** The sign-in with a connected account of a descriptor (ADR 0442), nothing else. */
function oauth2UserOf(auth: HttpConnectorAuth | undefined) {
  return auth?.kind === 'oauth2_user' ? auth : undefined;
}

/** The OAuth2 sign-in of a descriptor, nothing else. */
function oauth2Of(auth: HttpConnectorAuth | undefined) {
  return auth?.kind === 'oauth2_client' ? auth : undefined;
}

/**
 * Does the base address point to the own installation? Basis for the warning on `forwardEndUser`:
 * these headers tell a remote system who is currently working and
 * which groups they are in — they do not belong on a foreign host. Compose-internal
 * names and local/private addresses are recognized; everything else counts as foreign.
 */
function zeigtAufEigeneSuite(baseUrl: string): boolean {
  let host: string;
  try {
    host = new URL(baseUrl.replace(/\$\{[^}]*\}/g, 'x')).hostname.toLowerCase();
  } catch {
    return true; // Incomplete input while typing should not warn right away.
  }
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (!host.includes('.')) return true; // Compose service name like `core-backend`
  return /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
}

export function HttpConnectorFormModal({ connector, onSaved, onClose }: Props) {
  const { basePath } = useConnectionScope();
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirm = useConfirmOptional();
  const isEdit = connector !== undefined;
  const cfg = connector?.config;

  const [name, setName] = useState(connector?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(cfg?.baseUrl ?? '');
  const [authKind, setAuthKind] = useState<AuthKind>(cfg?.auth?.kind ?? 'none');
  const [tokenRef, setTokenRef] = useState(refOf(cfg?.auth, 'tokenRef'));
  const [headerName, setHeaderName] = useState(refOf(cfg?.auth, 'name'));
  const [valueRef, setValueRef] = useState(refOf(cfg?.auth, 'valueRef'));
  const [userRef, setUserRef] = useState(refOf(cfg?.auth, 'userRef'));
  const [passwordRef, setPasswordRef] = useState(refOf(cfg?.auth, 'passwordRef'));
  const oauth2 = useOAuth2ClientForm(oauth2Of(cfg?.auth), t);
  const oauth2User = useOAuth2UserForm(oauth2UserOf(cfg?.auth), t);
  const [headersText, setHeadersText] = useState(
    cfg?.defaultHeaders ? JSON.stringify(cfg.defaultHeaders, null, 2) : ''
  );
  const [testPath, setTestPath] = useState(cfg?.test?.path ?? '');
  /** The test path from the description, as long as the admin has not changed it themselves (N5). */
  const [scaffoldTest, setScaffoldTest] = useState<{
    pfad: string;
    server: string;
    gesetzt: string;
  } | null>(null);
  useEffect(() => {
    if (!scaffoldTest || testPath !== scaffoldTest.gesetzt) return;
    const neu = pfadAnBasis(scaffoldTest.pfad, scaffoldTest.server, baseUrl).pfad;
    if (neu !== testPath) {
      setTestPath(neu);
      setScaffoldTest({ ...scaffoldTest, gesetzt: neu });
    }
    // Only on a new base; the test path itself is the condition, not a trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl]);
  const [testExpect, setTestExpect] = useState(
    cfg?.test?.expectStatus ? String(cfg.test.expectStatus) : ''
  );
  const [secretRef, setSecretRef] = useState(connector?.secret_ref ?? '');
  const [allowHostsText, setAllowHostsText] = useState((cfg?.allowPrivateHosts ?? []).join('\n'));
  const [forwardRequestId, setForwardRequestId] = useState(cfg?.forwardRequestId ?? false);
  const [forwardEndUser, setForwardEndUser] = useState(cfg?.forwardEndUser ?? false);
  const [operations, setOperations] = useState<ConnectorOperation[]>(cfg?.operations ?? []);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState('');
  /**
   * A stored connector that fails a current rule (final round R4): it no longer
   * loads, every retrieval fails — the form says on opening what is invalid.
   */
  const gespeichertUngueltig = useMemo(() => {
    if (!cfg) return [];
    const r = httpConnectorConfigSchema.safeParse(cfg);
    if (r.success) return [];
    return r.error.issues.slice(0, 5).map((issue) => {
      const p = (issue as { params?: { code?: string; name?: string } }).params;
      const key = p?.code ? `connectorOps.issue.${p.code}` : '';
      const satz = key ? t(key, { name: p?.name ?? '', defaultValue: '' }) : '';
      return `${issue.path.join('.') || 'config'}: ${satz || issue.message}`;
    });
  }, [cfg, t]);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [inUse, setInUse] = useState<OperationUsage[]>([]);

  const buildAuth = (): HttpConnectorAuth => {
    switch (authKind) {
      case 'bearer':
        return { kind: 'bearer', tokenRef };
      case 'header':
        return { kind: 'header', name: headerName, valueRef };
      case 'query':
        return { kind: 'query', name: headerName, valueRef };
      case 'basic':
        return { kind: 'basic', userRef, passwordRef };
      case 'oauth2_client':
        // Shared with the document intake (ADR 0438): the form catches a plaintext secret and broken JSON
        // before submitting.
        return oauth2.build();
      case 'oauth2_user':
        return oauth2User.build();
      default:
        return { kind: 'none' };
    }
  };

  /** Fills the form from a scaffolded descriptor (OpenAPI preview). */
  const applyConfig = (c: HttpConnectorConfig) => {
    setBaseUrl(c.baseUrl ?? '');
    setAuthKind(c.auth?.kind ?? 'none');
    setTokenRef(refOf(c.auth, 'tokenRef'));
    setHeaderName(refOf(c.auth, 'name'));
    setValueRef(refOf(c.auth, 'valueRef'));
    setUserRef(refOf(c.auth, 'userRef'));
    setPasswordRef(refOf(c.auth, 'passwordRef'));
    oauth2.reset(oauth2Of(c.auth));
    oauth2User.reset(oauth2UserOf(c.auth));
    setHeadersText(c.defaultHeaders ? JSON.stringify(c.defaultHeaders, null, 2) : '');
    setTestPath(c.test?.path ?? '');
    setTestExpect(c.test?.expectStatus ? String(c.test.expectStatus) : '');
    setAllowHostsText((c.allowPrivateHosts ?? []).join('\n'));
    setOperations(c.operations ?? []);
  };

  /**
   * Connector from an API description (ADR 0444, acceptance A-M4): address, file or text go through
   * the server's index (JSON and YAML, up to 16 MB) — its draft fills the form, and the same
   * index is then available for search in the “Operationen” (operations) section.
   */
  const beschreibung = useBeschreibung();

  // Unsaved changes (ADR 0449, M1): Escape discards nothing without asking — neither fields nor
  // operations nor an open operation draft. The state is compared with the one at opening.
  const werte = (o: object) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v !== 'function'));
  const stand = JSON.stringify([
    name,
    baseUrl,
    authKind,
    tokenRef,
    headerName,
    valueRef,
    userRef,
    passwordRef,
    werte(oauth2),
    werte(oauth2User),
    headersText,
    testPath,
    testExpect,
    secretRef,
    allowHostsText,
    forwardRequestId,
    forwardEndUser,
    operations,
    // A loaded API description (ADR 0444) counts too — reloading it costs time.
    beschreibung.index?.quelle ?? null,
  ]);
  const anfang = useRef(stand);
  const [entwurfGeaendert, setEntwurfGeaendert] = useState(false);
  const geaendert = stand !== anfang.current || entwurfGeaendert;
  useDialogFokus(dialogRef, onClose, {
    vorDemSchliessen: () =>
      !geaendert ||
      (confirm?.({
        title: t('connectorDialog.discardTitle'),
        text: t('connectorDialog.discardText'),
        confirmLabel: t('connectorDialog.discardConfirm'),
        // Escape and then Enter must discard nothing (N3): the focus is on the text, not on
        // “Verwerfen und schließen” (discard and close) — as with the other confirmations involving loss.
        fokus: 'lesen',
      }) ??
        false),
  });
  const [entwurfVon, setEntwurfVon] = useState<string | null>(null);
  useEffect(() => {
    const i = beschreibung.index;
    if (isEdit || !i?.scaffold || entwurfVon === i.id) return;
    setEntwurfVon(i.id);
    const ops = operations;
    applyConfig(i.scaffold.config);
    // Remember the test path as the description means it against its server — if the admin changes the
    // base (front server: …/jira/rest/api/3), it is moved to the new base (second round N5).
    const test = i.scaffold.config.test?.path;
    setScaffoldTest(test ? { pfad: test, server: i.scaffold.config.baseUrl, gesetzt: test } : null);
    setOperations(ops);
    setWarnings(i.scaffold.notes?.map((n) => t(n.messageKey, n.params)) ?? i.scaffold.warnings);
    setError('');
    // `applyConfig` only sets form state; once per index.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [beschreibung.index]);

  const save = useMutation({
    mutationFn: () => {
      let defaultHeaders: Record<string, string> | undefined;
      if (headersText.trim()) {
        try {
          defaultHeaders = JSON.parse(headersText) as Record<string, string>;
        } catch {
          throw new Error(t('httpConnectors.headersInvalid'));
        }
        // Before submitting, translated (final round R4): otherwise the server rejected with the English
        // “overrides the method at the receiver”.
        const ueberschreiber = Object.keys(defaultHeaders ?? {}).find(istMethodenKopfzeile);
        if (ueberschreiber)
          throw new Error(t('connectorOps.issue.methodOverride', { name: ueberschreiber }));
      }
      const test =
        testPath.trim() || testExpect.trim()
          ? {
              ...(testPath.trim() ? { path: testPath.trim() } : {}),
              ...(testExpect.trim() ? { expectStatus: parseInt(testExpect, 10) } : {}),
            }
          : undefined;
      // A host with a port would never match — the form reports it before submitting.
      const allowPrivateHosts = parseAllowHosts(allowHostsText, t);
      const config = {
        baseUrl,
        auth: buildAuth(),
        ...(defaultHeaders ? { defaultHeaders } : {}),
        ...(test ? { test } : {}),
        ...(allowPrivateHosts.length > 0 ? { allowPrivateHosts } : {}),
        ...(forwardRequestId ? { forwardRequestId } : {}),
        ...(forwardEndUser ? { forwardEndUser } : {}),
        ...(operations.length > 0 ? { operations } : {}),
      };
      const body = { name, config, ...(secretRef ? { secretRef } : {}) };
      if (isEdit) return api.put(`/api/admin/http-connectors/${connector.id}`, body);
      return api.post(`${basePath}/http-connectors`, body);
    },
    onSuccess: (r) =>
      onSaved((r as { data?: { oauthDisconnected?: { revoked: string } } } | undefined)?.data),
    // Server errors via `describeApiError` (ADR 0069): the field findings of the validation
    // (`details.fieldErrors`) appear as a list instead of “Invalid request body”.
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === 'OPERATION_IN_USE') {
        // Own cause with locations — not “changed at the same time” (acceptance M1/K7).
        setError('');
        setSaveError(null);
        setInUse(operationUsagesOf(err.details));
      } else if (err instanceof ApiClientError) {
        setError('');
        setInUse([]);
        setSaveError(err);
      } else {
        // A check of the form itself — already translated, without the frame of a server error.
        setSaveError(null);
        setError(apiErrorLine(err, t));
      }
    },
  });

  // Design of the template dialogs (ADR 0449): header and footer fixed, only the content scrolls — with
  // “Erweitert” (advanced) expanded the top edge used to lie outside the window. Escape, focus trap.
  return (
    <div className={HUELLE}>
      <div
        ref={dialogRef}
        className={DIALOG_FORMULAR}
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? t('httpConnectors.editTitle') : t('httpConnectors.createTitle')}
        data-testid="http-connector-formular"
      >
        <div className={KOPF} data-testid="http-connector-formular-kopf">
          <h3 className="text-base font-semibold text-content">
            {isEdit ? t('httpConnectors.editTitle') : t('httpConnectors.createTitle')}
          </h3>
        </div>

        <div className={`${INHALT} space-y-3`} data-testid="http-connector-formular-inhalt">
          {!isEdit && (
            <div className="rounded-lg border border-dashed border-edge-strong p-3">
              <label className={labelCls}>{t('httpConnectors.scaffoldLabel')}</label>
              <BeschreibungLaden beschreibung={beschreibung} mitText />
              {beschreibung.index ? (
                <p className="mt-1 text-xs text-content-muted" data-testid="scaffold-geladen">
                  {t('connectorOps.import.loaded', {
                    title: beschreibung.index.kopf.title ?? beschreibung.index.quelle,
                    count: beschreibung.index.kopf.operationen,
                  })}
                </p>
              ) : null}
              <p className="mt-1 text-xs text-content-faint">{t('httpConnectors.scaffoldHint')}</p>
            </div>
          )}

          <div>
            <label className={labelCls}>{t('httpConnectors.nameLabel')}</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>{t('httpConnectors.baseUrlLabel')}</label>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.example.com"
              className={monoCls}
            />
          </div>

          <div>
            <label className={labelCls}>{t('httpConnectors.authLabel')}</label>
            <select
              value={authKind}
              onChange={(e) => {
                setAuthKind(e.target.value as AuthKind);
                // A message about the other sign-in method no longer applies here.
                setError('');
                setSaveError(null);
              }}
              className={inputCls}
            >
              {AUTH_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`httpConnectors.auth.${k}`)}
                </option>
              ))}
            </select>
          </div>

          {authKind === 'bearer' && (
            <div>
              <label className={labelCls}>{t('httpConnectors.tokenRefLabel')}</label>
              <input
                type="text"
                value={tokenRef}
                onChange={(e) => setTokenRef(e.target.value)}
                placeholder="${secret:db:api_token}"
                className={monoCls}
              />
            </div>
          )}

          {(authKind === 'header' || authKind === 'query') && (
            <div className="flex gap-3">
              <div className="flex-1">
                <label className={labelCls}>{t('httpConnectors.paramNameLabel')}</label>
                <input
                  type="text"
                  value={headerName}
                  onChange={(e) => setHeaderName(e.target.value)}
                  placeholder={authKind === 'header' ? 'X-Api-Key' : 'api_key'}
                  className={monoCls}
                />
              </div>
              <div className="flex-1">
                <label className={labelCls}>{t('httpConnectors.valueRefLabel')}</label>
                <input
                  type="text"
                  value={valueRef}
                  onChange={(e) => setValueRef(e.target.value)}
                  placeholder="${secret:db:api_key}"
                  className={monoCls}
                />
              </div>
            </div>
          )}

          {authKind === 'basic' && (
            <div className="flex gap-3">
              <div className="flex-1">
                <label className={labelCls}>{t('httpConnectors.userRefLabel')}</label>
                <input
                  type="text"
                  value={userRef}
                  onChange={(e) => setUserRef(e.target.value)}
                  placeholder="${secret:db:api_user}"
                  className={monoCls}
                />
              </div>
              <div className="flex-1">
                <label className={labelCls}>{t('httpConnectors.passwordRefLabel')}</label>
                <input
                  type="text"
                  value={passwordRef}
                  onChange={(e) => setPasswordRef(e.target.value)}
                  placeholder="${secret:db:api_password}"
                  className={monoCls}
                />
              </div>
            </div>
          )}

          {authKind === 'oauth2_client' && (
            <OAuth2ClientFields
              form={oauth2}
              hint={t('httpConnectors.oauth2Hint')}
              scopePlaceholder="https://graph.microsoft.com/.default"
            />
          )}

          {authKind === 'oauth2_user' && <OAuth2UserFields form={oauth2User} />}

          <div className="flex gap-3">
            <div className="flex-1">
              <label className={labelCls}>{t('httpConnectors.testPathLabel')}</label>
              <input
                type="text"
                value={testPath}
                onChange={(e) => setTestPath(e.target.value)}
                placeholder="/health"
                className={monoCls}
              />
            </div>
            <div className="w-28">
              <label className={labelCls}>{t('httpConnectors.testExpectLabel')}</label>
              <input
                type="number"
                value={testExpect}
                onChange={(e) => setTestExpect(e.target.value)}
                placeholder="200"
                className={inputCls}
              />
            </div>
          </div>

          {/* Operations visible before the advanced settings — not collapsed at the end (acceptance K5). */}
          <section className="rounded-lg border border-edge p-3">
            <h4 className="text-sm font-medium text-content-strong mb-1">
              {t('connectorOps.title', { count: operations.length })}
            </h4>
            <ConnectorOperationsSection
              operations={operations}
              onChange={setOperations}
              connectorId={connector?.id}
              baseUrl={baseUrl}
              beschreibung={beschreibung}
              onEntwurfGeaendert={setEntwurfGeaendert}
            />
          </section>

          <details>
            <summary className="text-xs text-content-subtle cursor-pointer">
              {t('httpConnectors.advanced')}
            </summary>
            <div className="mt-2 space-y-3">
              <div>
                <label className={labelCls}>{t('httpConnectors.defaultHeadersLabel')}</label>
                <textarea
                  value={headersText}
                  onChange={(e) => setHeadersText(e.target.value)}
                  rows={2}
                  placeholder={'{ "Accept": "application/json" }'}
                  className={`${monoCls} text-xs`}
                />
              </div>
              <div>
                <label className={labelCls}>{t('httpConnectors.secretRefLabel')}</label>
                <input
                  type="text"
                  value={secretRef}
                  onChange={(e) => setSecretRef(e.target.value)}
                  placeholder="db:api_token"
                  className={monoCls}
                />
                <p className="mt-1 text-xs text-content-faint">
                  {t('httpConnectors.secretRefHint')}
                </p>
              </div>
              <div>
                <label className={labelCls}>{t('httpConnectors.allowHostsLabel')}</label>
                <textarea
                  value={allowHostsText}
                  onChange={(e) => setAllowHostsText(e.target.value)}
                  rows={2}
                  placeholder={'core-backend\n10.0.0.5'}
                  className={`${monoCls} text-xs`}
                />
                <p className="mt-1 text-xs text-content-faint">
                  {t('httpConnectors.allowHostsHint')}
                </p>
              </div>
              <div>
                <label className="flex items-center gap-2 text-sm text-content">
                  <input
                    type="checkbox"
                    checked={forwardRequestId}
                    onChange={(e) => setForwardRequestId(e.target.checked)}
                  />
                  {t('httpConnectors.forwardRequestIdLabel')}
                </label>
                <p className="mt-1 text-xs text-content-faint">
                  {t('httpConnectors.forwardRequestIdHint')}
                </p>
              </div>
              <div>
                <label className="flex items-center gap-2 text-sm text-content">
                  <input
                    type="checkbox"
                    checked={forwardEndUser}
                    onChange={(e) => setForwardEndUser(e.target.checked)}
                  />
                  {t('httpConnectors.forwardEndUserLabel')}
                </label>
                <p className="mt-1 text-xs text-content-faint">
                  {t('httpConnectors.forwardEndUserHint')}
                </p>
                {forwardEndUser && !zeigtAufEigeneSuite(baseUrl) && (
                  <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                    {t('httpConnectors.forwardEndUserWarn')}
                  </p>
                )}
              </div>
            </div>
          </details>
        </div>

        <div className={MELDUNGEN} data-testid="http-connector-formular-meldungen">
          {warnings.length > 0 && (
            <ul className="mt-2 text-xs text-amber-600 dark:text-amber-400 list-disc pl-4">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
          {gespeichertUngueltig.length > 0 ? (
            <div
              className="mt-2 text-xs text-red-600 dark:text-red-400"
              role="alert"
              data-testid="connector-gespeichert-ungueltig"
            >
              <p>{t('httpConnectors.storedInvalid')}</p>
              <ul className="list-disc pl-4">
                {gespeichertUngueltig.map((z) => (
                  <li key={z}>{z}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {error && <p className="mt-2 text-xs text-red-500 dark:text-red-400">{error}</p>}
          {saveError !== null && <ErrorNotice error={saveError} className="mt-2" />}
          {inUse.length > 0 && (
            <div className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">
              <p>{t('connectorOps.inUse.title', { count: inUse.length })}</p>
              <ul className="list-disc pl-4">
                {inUse.map((u, i) => (
                  <li key={i}>{operationUsageText(u, t)}</li>
                ))}
              </ul>
              <p className="mt-1 text-content-faint">{t('connectorOps.inUse.hint')}</p>
            </div>
          )}
        </div>

        <div className={FUSS} data-testid="http-connector-formular-fuss">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={() => save.mutate()}
            disabled={!name || !baseUrl || save.isPending}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {save.isPending ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
