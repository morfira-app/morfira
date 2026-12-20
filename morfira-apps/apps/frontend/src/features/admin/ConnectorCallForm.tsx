import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectorOperation } from '@morfira/zod-schemas';

import { useHttpConnectors } from './use-http-connectors.js';
import OperationParamInput from './connector-operations/OperationParamInput.js';

const inputCls =
  'w-full px-2 py-1.5 border border-edge-strong rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const monoCls = `${inputCls} font-mono`;

/** What a `connector_call` carries in the editor — action and workflow share the fields. */
export interface ConnectorCallValue {
  httpConnectorId: string;
  operation: string;
  operationParams: Record<string, string>;
  resultKey: string;
}

function Feld({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-xs text-content-subtle mb-0.5">{label}</label>
      {children}
    </div>
  );
}

/**
 * Form of the `connector_call` step (ADR 0440): choose connector → choose operation → one field per
 * parameter. The fields arise from the operation's `params`; it does not offer fixed parameters (`fixed`).
 * Values are token templates (`${vars.id}`) — a value that is exactly one token keeps its type.
 *
 * `appId` is the app whose connectors the step sees (action: its app; workflow: the target app,
 * without it only the instance-wide ones) — the same view as when executing. The selection fields are
 * stacked: in the narrow properties panel they were cut off side by side (acceptance K3).
 */
export default function ConnectorCallForm({
  appId,
  value,
  onChange,
}: {
  appId: number | undefined;
  value: ConnectorCallValue;
  onChange: (patch: Partial<ConnectorCallValue>) => void;
}) {
  const { t } = useTranslation();
  const { data: connectors = [], isSuccess } = useHttpConnectors(appId);
  const connector = connectors.find((c) => String(c.id) === value.httpConnectorId);
  const op: ConnectorOperation | undefined = connector?.operations.find(
    (o) => o.key === value.operation
  );
  // Offered are enabled connectors with operations — and the chosen one, even if it is off.
  const angeboten = connectors.filter(
    (c) => (c.isActive && c.operations.length > 0) || String(c.id) === value.httpConnectorId
  );

  /**
   * Another connector (N6): if it knows an operation with the same key — the test tenant
   * next to the real one —, the operation and the values whose parameters exist there are kept. Otherwise
   * the selection starts anew.
   */
  const connectorWechsel = (id: string): Partial<ConnectorCallValue> => {
    const neu = connectors.find((c) => String(c.id) === id);
    const gleich = neu?.operations.find((o) => o.key === value.operation);
    if (!gleich) return { httpConnectorId: id, operation: '', operationParams: {} };
    const dort = new Set(gleich.params.filter((p) => !p.fixed).map((p) => p.key));
    return {
      httpConnectorId: id,
      operation: gleich.key,
      operationParams: Object.fromEntries(
        Object.entries(value.operationParams).filter(([k]) => dort.has(k))
      ),
    };
  };

  const setParam = (key: string, v: string) =>
    onChange({ operationParams: { ...value.operationParams, [key]: v } });

  return (
    <>
      <Feld label={t('actions.step.connectorCall.connector')}>
        <select
          value={value.httpConnectorId}
          onChange={(e) => onChange(connectorWechsel(e.target.value))}
          className={inputCls}
        >
          <option value="">{t('actions.step.connectorCall.chooseConnector')}</option>
          {angeboten.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.isGlobal ? `${c.name} (${t('actions.step.httpConnectorGlobal')})` : c.name}
            </option>
          ))}
        </select>
      </Feld>
      <Feld label={t('actions.step.connectorCall.operation')}>
        <select
          value={value.operation}
          onChange={(e) => onChange({ operation: e.target.value, operationParams: {} })}
          disabled={!connector}
          className={inputCls}
        >
          <option value="">{t('actions.step.connectorCall.chooseOperation')}</option>
          {(connector?.operations ?? []).map((o) => (
            <option key={o.key} value={o.key}>
              {`${o.label} · ${t(`actions.step.connectorCall.effect.${o.effect}`)}`}
            </option>
          ))}
          {value.operation && connector && !op ? (
            <option value={value.operation}>{value.operation}</option>
          ) : null}
        </select>
      </Feld>

      {isSuccess && angeboten.length === 0 ? (
        <p className="text-xs text-content-faint">
          {connectors.length === 0
            ? t('actions.step.connectorCall.noConnectors')
            : t('actions.step.connectorCall.noOperations')}
        </p>
      ) : null}

      {value.httpConnectorId && isSuccess && !connector ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {t('actions.step.connectorCall.connectorMissing')}
        </p>
      ) : null}
      {connector && !connector.isActive ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {t('actions.step.connectorCall.connectorInactive')}
        </p>
      ) : null}
      {value.operation && connector && !op ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {t('actions.step.connectorCall.operationMissing', { operation: value.operation })}
        </p>
      ) : null}

      {op ? (
        <>
          <p className="text-xs text-content-subtle break-all">
            <span className="font-mono">
              {op.method} {op.path}
            </span>
            {op.description ? ` — ${op.description}` : ''}
          </p>
          {op.params
            .filter((p) => !p.fixed)
            .map((p) => (
              <OperationParamInput
                key={p.key}
                param={p}
                value={value.operationParams[p.key] ?? ''}
                onChange={(v) => setParam(p.key, v)}
                idPrefix="schritt"
              />
            ))}
        </>
      ) : null}

      <Feld label={t('actions.step.resultKeyOptional')}>
        <input
          type="text"
          value={value.resultKey}
          onChange={(e) => onChange({ resultKey: e.target.value })}
          placeholder="ergebnis"
          className={monoCls}
        />
      </Feld>
      <p className="text-xs text-content-faint">
        {op && (op.resultPath !== undefined || op.paginate)
          ? t('actions.step.connectorCall.resultRows')
          : op?.resultHeader
            ? t(
                op.resultHeaderPart === 'lastSegment'
                  ? 'actions.step.connectorCall.resultHeaderSegment'
                  : 'actions.step.connectorCall.resultHeader',
                { header: op.resultHeader }
              )
            : t('actions.step.connectorCall.resultBody')}
      </p>
    </>
  );
}
