import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { connectorTypeSchema, type ConnectorType } from '@morfira/zod-schemas';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { useConfirmOptional } from '../shared/ConfirmProvider.js';
import { useDialogFokus } from '../shared/use-dialog-fokus.js';
import {
  DIALOG_SCHMAL,
  FUSS,
  HUELLE,
  INHALT,
  KOPF,
  MELDUNGEN,
} from './connector-vorlagen/dialog-bauform.js';
import type { ConnectorListItem } from './AdminConnectors.js';
import { useConnectionScope } from './connections/scope.js';

interface Props {
  // When provided the modal edits an existing connector, otherwise it creates a new one.
  connector?: ConnectorListItem;
  onSaved: () => void;
  onClose: () => void;
}

// Derived from the schema (no hardcoded drift) — new connector types appear automatically.
const TYPES: readonly ConnectorType[] = connectorTypeSchema.options;

export function ConnectorFormModal({ connector, onSaved, onClose }: Props) {
  const { basePath } = useConnectionScope();
  const { t } = useTranslation();
  const isEdit = connector !== undefined;
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirm = useConfirmOptional();

  const [name, setName] = useState(connector?.name ?? '');
  const [type, setType] = useState<ConnectorType>((connector?.type as ConnectorType) ?? 'postgres');
  const [host, setHost] = useState(connector?.config.host ?? '');
  const [port, setPort] = useState(connector?.config.port ? String(connector.config.port) : '');
  const [database, setDatabase] = useState(connector?.config.database ?? '');
  const [user, setUser] = useState(connector?.config.user ?? '');
  const [ssl, setSsl] = useState(connector?.config.ssl ?? false);
  const [sslVerify, setSslVerify] = useState(connector?.config.sslRejectUnauthorized !== false);
  const [sslCaCert, setSslCaCert] = useState(connector?.config.sslCaCert ?? '');
  const [secretRef, setSecretRef] = useState(connector?.secret_ref ?? '');
  // `remote` only: which SQL the service behind it understands (ADR 0205). Empty = PostgreSQL.
  const [dialect, setDialect] = useState(connector?.config.dialect ?? '');
  const [error, setError] = useState('');

  // Escape does not discard unsaved input without asking (ADR 0449, M1).
  const stand = JSON.stringify([
    name,
    type,
    host,
    port,
    database,
    user,
    ssl,
    sslVerify,
    sslCaCert,
    secretRef,
    dialect,
  ]);
  const anfang = useRef(stand);
  useDialogFokus(dialogRef, onClose, {
    vorDemSchliessen: () =>
      stand === anfang.current ||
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

  const mutation = useMutation({
    mutationFn: () => {
      const config = {
        host,
        database,
        ...(port ? { port: parseInt(port, 10) } : {}),
        ...(user ? { user } : {}),
        ...(ssl ? { ssl: true } : {}),
        ...(ssl && !sslVerify ? { sslRejectUnauthorized: false } : {}),
        ...(ssl && sslCaCert.trim() ? { sslCaCert: sslCaCert.trim() } : {}),
        ...(type === 'remote' && dialect ? { dialect } : {}),
      };
      const body = { name, type, config, ...(secretRef ? { secretRef } : {}) };
      if (isEdit) return api.put(`/api/admin/connectors/${connector.id}`, body);
      return api.post(`${basePath}/connectors`, body);
    },
    onSuccess: () => onSaved(),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  // Design of the connector dialogs (ADR 0449): without a height limit a window with SSL and
  // CA certificate cut off head and buttons. Escape closes, Tab stays in the dialog.
  return (
    <div className={HUELLE}>
      <div
        ref={dialogRef}
        className={DIALOG_SCHMAL}
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? t('connectors.editTitle') : t('connectors.createTitle')}
        data-testid="connector-formular"
      >
        <div className={KOPF}>
          <h3 className="text-base font-semibold text-content">
            {isEdit ? t('connectors.editTitle') : t('connectors.createTitle')}
          </h3>
        </div>

        <div className={`${INHALT} space-y-3`}>
          <div>
            <label className="block text-sm font-medium text-content-strong mb-1">
              {t('connectors.nameLabel')}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-content-strong mb-1">
              {t('connectors.typeLabel')}
            </label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as ConnectorType)}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {TYPES.map((tp) => (
                <option key={tp} value={tp}>
                  {tp}
                </option>
              ))}
            </select>
          </div>

          {type === 'remote' && (
            <div>
              <label className="block text-sm font-medium text-content-strong mb-1">
                {t('connectors.dialectLabel')}
              </label>
              <select
                value={dialect}
                onChange={(e) => setDialect(e.target.value as typeof dialect)}
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">PostgreSQL</option>
                <option value="mysql">MySQL / MariaDB</option>
                <option value="mssql">SQL Server (T-SQL)</option>
              </select>
              <p className="mt-1 text-xs text-content-faint">{t('connectors.dialectHint')}</p>
            </div>
          )}

          <div className="flex gap-3">
            <div className="flex-1">
              <label className="block text-sm font-medium text-content-strong mb-1">
                {t('connectors.hostLabel')}
              </label>
              <input
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="w-24">
              <label className="block text-sm font-medium text-content-strong mb-1">
                {t('connectors.portLabel')}
              </label>
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                placeholder="5432"
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <label className="block text-sm font-medium text-content-strong mb-1">
                {t('connectors.databaseLabel')}
              </label>
              <input
                type="text"
                value={database}
                onChange={(e) => setDatabase(e.target.value)}
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="flex-1">
              <label className="block text-sm font-medium text-content-strong mb-1">
                {t('connectors.userLabel')}
              </label>
              <input
                type="text"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-content-strong mb-1">
              {t('connectors.secretRefLabel')}
            </label>
            <input
              type="text"
              value={secretRef}
              onChange={(e) => setSecretRef(e.target.value)}
              placeholder="env:MY_DB_PASSWORD"
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <p className="mt-1 text-xs text-content-faint">{t('connectors.secretRefHint')}</p>
          </div>

          <label className="flex items-center gap-2 text-sm text-content-strong">
            <input type="checkbox" checked={ssl} onChange={(e) => setSsl(e.target.checked)} />
            {t('connectors.sslLabel')}
          </label>

          {ssl && (
            <>
              <label className="flex items-center gap-2 text-sm text-content-strong pl-6">
                <input
                  type="checkbox"
                  checked={sslVerify}
                  onChange={(e) => setSslVerify(e.target.checked)}
                />
                {t('connectors.sslVerifyLabel')}
              </label>
              {!sslVerify && (
                <p className="pl-6 text-xs text-amber-600 dark:text-amber-400">
                  {t('connectors.sslVerifyWarning')}
                </p>
              )}
              <div className="pl-6">
                <label className="block text-sm font-medium text-content-strong mb-1">
                  {t('connectors.sslCaLabel')}
                </label>
                <textarea
                  value={sslCaCert}
                  onChange={(e) => setSslCaCert(e.target.value)}
                  rows={3}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  className="w-full px-3 py-2 border border-edge-strong rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="mt-1 text-xs text-content-faint">{t('connectors.sslCaHint')}</p>
              </div>
            </>
          )}
        </div>

        <div className={MELDUNGEN}>
          {error && <p className="py-2 text-xs text-red-500 dark:text-red-400">{error}</p>}
        </div>

        <div className={FUSS}>
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={() => mutation.mutate()}
            disabled={!name || !host || !database || mutation.isPending}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {mutation.isPending ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
