import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';
import { ABFRAGE_TAKT_MIN_S, type ConnectorOperation } from '@morfira/zod-schemas';
import { POLL_MARKER_PARAM_TYPES } from '@morfira/builder-shared';

import { useHttpConnectors } from '../use-http-connectors.js';
import OperationParamInput from '../connector-operations/OperationParamInput.js';
import { inputCls, monoCls } from '../workflow-step-fields/shared.js';
import type { AbfrageFormular } from './abfrage-form.js';

/** Zones that the suggestion offers — any IANA zone remains freely typeable. */
const ZONEN = [
  'Europe/Berlin',
  'UTC',
  'Europe/Vienna',
  'Europe/Zurich',
  'Europe/London',
  'America/New_York',
];

/**
 * A labeled field: the label is linked to the field (`htmlFor`, K5), a hint
 * below explains the consequence of the choice — the choice itself stays short, so that it is not cut off in the narrow
 * properties area.
 */
function Feld({
  label,
  hinweis,
  children,
}: {
  label: string;
  hinweis?: string | undefined;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-content-subtle mb-0.5">
        {label}
      </label>
      {children(id)}
      {hinweis ? (
        <p className="mt-0.5 text-[11px] leading-snug text-content-faint break-words">{hinweis}</p>
      ) : null}
    </div>
  );
}

/**
 * An operation's recommendation for polling on a schedule (`pollHint`, ADR 0447 K7) as fields of the
 * form — a suggestion when choosing the operation; afterwards the human changes it freely.
 */
export function standAusEmpfehlung(
  h: NonNullable<ConnectorOperation['pollHint']>
): Partial<AbfrageFormular> {
  if (h.kind === 'timestamp')
    return {
      kind: 'timestamp',
      field: h.field,
      param: h.param,
      idField: h.idField,
      overlapSeconds: String(h.overlapSeconds),
      ...(h.timeZone ? { timeZone: h.timeZone } : {}),
    };
  if (h.kind === 'delta')
    return { kind: 'delta', deltaPath: h.deltaPath, deltaParam: h.deltaParam ?? '' };
  return { kind: 'seen_ids', idField: h.idField };
}

/**
 * The fields of polling on a schedule (ADR 0445): app → connector → **reading** operation → parameters
 * (the same field building block as the `connector_call` step), then the state kind with its fields,
 * schedule, delivery, first poll and limits. The sentence on delivery “at least once” is always
 * there — it is the promise, not a footnote.
 */
export default function AbfrageAusloeser({
  value,
  apps,
  onChange,
}: {
  value: AbfrageFormular;
  apps: Application[];
  onChange: (patch: Partial<AbfrageFormular>) => void;
}) {
  const { t } = useTranslation();
  const zonenListe = useId();
  const appId = value.appId ? Number(value.appId) : undefined;
  const { data: connectors = [], isSuccess } = useHttpConnectors(appId);
  const connector = connectors.find((c) => String(c.id) === value.httpConnectorId);
  const lesend = (c: { operations: ConnectorOperation[] }) =>
    c.operations.filter((o) => o.effect === 'read');
  const op = connector?.operations.find((o) => o.key === value.operation);
  const angeboten = connectors.filter(
    (c) => (c.isActive && lesend(c).length > 0) || String(c.id) === value.httpConnectorId
  );
  const marke =
    value.kind === 'timestamp' ? value.param : value.kind === 'delta' ? value.deltaParam : '';
  const offeneParams = (op?.params ?? []).filter((p) => !p.fixed);
  const markenKandidaten = offeneParams.filter(
    (p) =>
      value.kind !== 'timestamp' || (POLL_MARKER_PARAM_TYPES as readonly string[]).includes(p.type)
  );

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs font-medium text-amber-700 dark:text-amber-400 break-words">
        {t('workflows.poll.atLeastOnce')}
      </p>
      <Feld label={t('workflows.poll.appLabel')}>
        {(id) => (
          <select
            id={id}
            value={value.appId}
            onChange={(e) =>
              onChange({ appId: e.target.value, httpConnectorId: '', operation: '', params: {} })
            }
            className={inputCls}
          >
            <option value="">{t('actions.step.httpConnectorGlobalOnly')}</option>
            {apps.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        )}
      </Feld>
      <Feld label={t('actions.step.connectorCall.connector')}>
        {(id) => (
          <select
            id={id}
            value={value.httpConnectorId}
            onChange={(e) =>
              onChange({ httpConnectorId: e.target.value, operation: '', params: {} })
            }
            className={inputCls}
          >
            <option value="">{t('actions.step.connectorCall.chooseConnector')}</option>
            {angeboten.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.isGlobal ? `${c.name} (${t('actions.step.httpConnectorGlobal')})` : c.name}
              </option>
            ))}
          </select>
        )}
      </Feld>
      {isSuccess && angeboten.length === 0 ? (
        <p className="text-xs text-content-faint">{t('workflows.poll.noReadOps')}</p>
      ) : null}
      {connector && !connector.isActive ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {t('actions.step.connectorCall.connectorInactive')}
        </p>
      ) : null}
      <Feld
        label={t('actions.step.connectorCall.operation')}
        hinweis={t('workflows.poll.readOnlyHint')}
      >
        {(id) => (
          <select
            id={id}
            value={value.operation}
            onChange={(e) => {
              const gewaehlt = connector?.operations.find((o) => o.key === e.target.value);
              onChange({
                operation: e.target.value,
                params: {},
                ...(gewaehlt?.pollHint ? standAusEmpfehlung(gewaehlt.pollHint) : {}),
              });
            }}
            disabled={!connector}
            className={inputCls}
          >
            <option value="">{t('actions.step.connectorCall.chooseOperation')}</option>
            {(connector ? lesend(connector) : []).map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
            {value.operation && connector && !op ? (
              <option value={value.operation}>{value.operation}</option>
            ) : null}
          </select>
        )}
      </Feld>
      {op?.pollHint ? (
        <p
          className={`text-[11px] break-words ${op.pollHintLautDatei ? 'font-medium text-red-700 dark:text-red-300' : 'text-content-faint'}`}
          data-testid="abfrage-empfehlung"
        >
          {t(
            op.pollHintLautDatei
              ? 'connectorTemplates.pollHintFromFile'
              : 'connectorTemplates.pollHintFromOperation'
          )}
        </p>
      ) : null}
      {op ? (
        <p className="text-xs text-content-subtle break-words">
          <span className="font-mono">
            {op.method} {op.path}
          </span>
          {op.description ? ` — ${op.description}` : ''}
        </p>
      ) : null}

      <Feld
        label={t('workflows.poll.stateLabel')}
        hinweis={t(`workflows.poll.kindHint.${value.kind}`)}
      >
        {(id) => (
          <select
            id={id}
            value={value.kind}
            onChange={(e) => onChange({ kind: e.target.value as AbfrageFormular['kind'] })}
            className={inputCls}
          >
            <option value="timestamp">{t('workflows.poll.kind.timestamp')}</option>
            <option value="delta">{t('workflows.poll.kind.delta')}</option>
            <option value="seen_ids">{t('workflows.poll.kind.seen_ids')}</option>
          </select>
        )}
      </Feld>

      {value.kind === 'timestamp' ? (
        <>
          <Feld label={t('workflows.poll.fieldLabel')}>
            {(id) => (
              <input
                id={id}
                type="text"
                value={value.field}
                onChange={(e) => onChange({ field: e.target.value })}
                placeholder="fields.updated"
                className={monoCls}
              />
            )}
          </Feld>
          <Feld label={t('workflows.poll.paramLabel')}>
            {(id) => (
              <select
                id={id}
                value={value.param}
                onChange={(e) => onChange({ param: e.target.value })}
                disabled={!op}
                className={inputCls}
              >
                <option value="">{t('workflows.poll.chooseParam')}</option>
                {markenKandidaten.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label ?? p.key}
                  </option>
                ))}
              </select>
            )}
          </Feld>
          <Feld label={t('workflows.poll.overlapLabel')}>
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                value={value.overlapSeconds}
                onChange={(e) => onChange({ overlapSeconds: e.target.value })}
                className={inputCls}
              />
            )}
          </Feld>
          <Feld
            label={t('workflows.poll.timeZoneLabel')}
            hinweis={t('workflows.poll.timeZoneHint')}
          >
            {(id) => (
              <>
                <input
                  id={id}
                  type="text"
                  value={value.timeZone}
                  onChange={(e) => onChange({ timeZone: e.target.value })}
                  list={zonenListe}
                  className={monoCls}
                />
                <datalist id={zonenListe}>
                  {ZONEN.map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
              </>
            )}
          </Feld>
        </>
      ) : null}
      {value.kind === 'delta' ? (
        <>
          <Feld label={t('workflows.poll.deltaPathLabel')}>
            {(id) => (
              <input
                id={id}
                type="text"
                value={value.deltaPath}
                onChange={(e) => onChange({ deltaPath: e.target.value })}
                placeholder="@odata.deltaLink"
                className={monoCls}
              />
            )}
          </Feld>
          <Feld label={t('workflows.poll.deltaParamLabel')}>
            {(id) => (
              <select
                id={id}
                value={value.deltaParam}
                onChange={(e) => onChange({ deltaParam: e.target.value })}
                disabled={!op}
                className={inputCls}
              >
                <option value="">{t('workflows.poll.deltaIsAddress')}</option>
                {offeneParams.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label ?? p.key}
                  </option>
                ))}
              </select>
            )}
          </Feld>
        </>
      ) : null}
      {value.kind !== 'delta' ? (
        <Feld label={t('workflows.poll.idFieldLabel')}>
          {(id) => (
            <input
              id={id}
              type="text"
              value={value.idField}
              onChange={(e) => onChange({ idField: e.target.value })}
              placeholder="id"
              className={monoCls}
            />
          )}
        </Feld>
      ) : null}

      {offeneParams
        .filter((p) => p.key !== marke)
        .map((p) => (
          <OperationParamInput
            key={p.key}
            param={p}
            value={value.params[p.key] ?? ''}
            onChange={(v) => onChange({ params: { ...value.params, [p.key]: v } })}
            idPrefix="abfrage"
          />
        ))}
      {marke ? (
        <p className="text-[11px] leading-snug text-content-faint">
          {t('workflows.poll.markerParamNote', { param: marke })}
        </p>
      ) : null}

      <Feld label={t('workflows.poll.intervalLabel', { min: ABFRAGE_TAKT_MIN_S })}>
        {(id) => (
          <input
            id={id}
            type="number"
            min={ABFRAGE_TAKT_MIN_S}
            value={value.intervalSeconds}
            onChange={(e) => onChange({ intervalSeconds: e.target.value })}
            className={inputCls}
          />
        )}
      </Feld>
      <Feld
        label={t('workflows.poll.deliveryLabel')}
        hinweis={t(`workflows.poll.deliveryHint.${value.delivery}`)}
      >
        {(id) => (
          <select
            id={id}
            value={value.delivery}
            onChange={(e) => onChange({ delivery: e.target.value as AbfrageFormular['delivery'] })}
            className={inputCls}
          >
            <option value="item">{t('workflows.poll.delivery.item')}</option>
            <option value="batch">{t('workflows.poll.delivery.batch')}</option>
          </select>
        )}
      </Feld>
      <Feld
        label={t('workflows.poll.firstRunLabel')}
        hinweis={t(`workflows.poll.firstRunHint.${value.firstRun}`, {
          max: value.maxItems || '?',
          count: Number(value.maxItems) || 0,
        })}
      >
        {(id) => (
          <select
            id={id}
            value={value.firstRun}
            onChange={(e) => onChange({ firstRun: e.target.value as AbfrageFormular['firstRun'] })}
            className={inputCls}
          >
            <option value="from_now">{t('workflows.poll.firstRun.from_now')}</option>
            <option value="all">{t('workflows.poll.firstRun.all')}</option>
          </select>
        )}
      </Feld>
      <div className="grid grid-cols-2 gap-2">
        <Feld label={t('workflows.poll.maxItemsLabel')}>
          {(id) => (
            <input
              id={id}
              type="number"
              min={1}
              value={value.maxItems}
              onChange={(e) => onChange({ maxItems: e.target.value })}
              className={inputCls}
            />
          )}
        </Feld>
        <Feld label={t('workflows.poll.maxPagesLabel')}>
          {(id) => (
            <input
              id={id}
              type="number"
              min={1}
              value={value.maxPages}
              onChange={(e) => onChange({ maxPages: e.target.value })}
              className={inputCls}
            />
          )}
        </Feld>
      </div>
    </div>
  );
}
