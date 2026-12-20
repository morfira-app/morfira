import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import {
  deriveActionRisk,
  normalizeActionConfig,
  paramsUsedBy,
  type ActionConfig,
  type ActionParam,
  type ActionParamType,
  type ActionRiskReason,
  type ConnectorOperationLookup,
} from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';

const PARAM_TYPES: ActionParamType[] = ['text', 'number', 'boolean', 'date'];

const SUB_ACTION_TYPES = new Set(['invoke_action', 'for_each', 'try']);

/** The tables to choose from — a table already referenced stays selectable even if it is not loaded. */
function tabellenMit(tabellen: Tabelle[] | undefined, gewaehlt: string | undefined): string[] {
  const namen = (tabellen ?? []).map((x) => x.collection);
  return gewaehlt && !namen.includes(gewaehlt) ? [gewaehlt, ...namen] : namen;
}

/** The fields a record of the referenced table can be known by — the chosen one always among them. */
function felderMit(
  tabellen: Tabelle[] | undefined,
  reference: { collection: string; display?: string | undefined }
): Array<{ name: string; label?: string }> {
  const felder = tabellen?.find((x) => x.collection === reference.collection)?.fields ?? [];
  return reference.display && !felder.some((f) => f.name === reference.display)
    ? [{ name: reference.display }, ...felder]
    : felder;
}

/** A table of the app, as far as a reference needs it. */
interface Tabelle {
  collection: string;
  fields?: Array<{ name: string; label?: string }>;
  /** Who sees which rows (ADR 0625) — only whether there is a rule matters here. */
  rowAccess?: unknown;
}

interface Props {
  /** The steps including confirmation requirement — basis of the level; `null` for a broken graph. */
  config: ActionConfig | null;
  /** The contract as it currently stands in the editor — even half-typed. */
  params: ActionParam[];
  requireConfirmation: boolean;
  /** “Mit Systemsicht” (ADR 0627): the action sees every row of its app. */
  systemView?: boolean;
  /** The own identifier — a sub-action that points to it is a cycle. */
  actionId?: number | undefined;
  /**
   * Connectors and operations of the app (ADR 0446): A `connector_call` on a reading `GET`
   * operation of an enabled connector does not ask. If the lookup is missing (still loading),
   * every `connector_call` counts as an external effect — like the server when it knows nothing.
   */
  operationen?: ConnectorOperationLookup | undefined;
  /**
   * The app whose tables a parameter can point to (ADR 0606). Without it the reference of a
   * parameter is kept but cannot be chosen.
   */
  appId?: number | undefined;
  onChange: (next: {
    params?: ActionParam[];
    requireConfirmation?: boolean;
    systemView?: boolean;
  }) => void;
}

/**
 * Parameter contract and risk level of an action (ADR 0252).
 *
 * The contract says which `${params.*}` the action expects — for the assistant that calls it via
 * `run_action`, and for everyone who attaches it to a button. The level is derived from the
 * steps (pure data steps run without a follow-up question and can be taken back, everything else asks
 * the human); here the admin can only **tighten** it.
 */
export function ActionContractPanel({
  config,
  params,
  requireConfirmation,
  systemView = false,
  actionId,
  operationen,
  appId,
  onChange,
}: Props) {
  const { t } = useTranslation();

  // The tables of the app: a parameter may mean a record of one of them (ADR 0606).
  const { data: tabellen } = useQuery({
    queryKey: ['admin-record-schemas', appId],
    queryFn: () => api.get<{ data: Tabelle[] }>(`/api/admin/apps/${appId}/records/schemas`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  // Reload sub-actions: Their steps help determine the level.
  const subIds = useMemo(() => {
    const ids = new Set<number>();
    for (const n of config?.nodes ?? []) {
      const id = (n as { actionId?: unknown }).actionId;
      if (SUB_ACTION_TYPES.has(n.type) && typeof id === 'number' && id !== actionId) ids.add(id);
    }
    return [...ids].sort((a, b) => a - b);
  }, [config, actionId]);
  const subs = useQueries({
    queries: subIds.map((id) => ({
      queryKey: ['admin-action', id],
      queryFn: () =>
        api.get<{ data: { config: unknown; is_active?: boolean } }>(`/api/admin/actions/${id}`),
      select: (r: { data: { config: unknown; is_active?: boolean } }) => r.data,
    })),
  });
  const subConfigs = useMemo(() => {
    const map = new Map<number, ActionConfig>();
    subs.forEach((q, i) => {
      if (!q.data || q.data.is_active === false) return;
      try {
        map.set(subIds[i]!, normalizeActionConfig(q.data.config));
      } catch {
        /* broken sub-action: stays unfindable → confirm */
      }
    });
    return map;
  }, [subs, subIds]);

  const risk = useMemo(
    () =>
      config
        ? deriveActionRisk(
            config,
            (id) => subConfigs.get(id),
            new Set(actionId !== undefined ? [actionId] : []),
            operationen
          )
        : null,
    [config, subConfigs, actionId, operationen]
  );
  const used = useMemo(() => (config ? paramsUsedBy(config) : []), [config]);
  const undeclared = used.filter((k) => !params.some((p) => p.key === k));

  const reasonText = (r: ActionRiskReason) =>
    r.connector
      ? t(`actions.contract.reason.connector.${r.connector}`, {
          operation: r.operation ?? '',
          felder: r.ungueltig ?? '',
        })
      : t(`actions.contract.reason.${r.kind}`, { step: r.stepType ?? '', id: r.actionId ?? '' });

  const setParams = (next: ActionParam[]) => onChange({ params: next });
  const update = (i: number, patch: Partial<ActionParam>) =>
    setParams(params.map((p, k) => (k === i ? { ...p, ...patch } : p)));

  const field =
    'w-full px-1.5 py-1 border border-edge-strong rounded text-xs bg-surface focus:outline-none focus:ring-1 focus:ring-blue-500';
  const btn = 'px-2 py-0.5 text-xs rounded transition-colors';

  return (
    <div
      data-testid="action-contract"
      className="px-3 py-2 rounded-lg bg-surface-sunken border border-edge text-xs space-y-2"
    >
      <h4 className="font-medium text-content-muted">{t('actions.contract.title')}</h4>

      {risk && (
        <div data-testid="action-risk">
          <p
            className={
              risk.level === 'autonomous'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }
          >
            {risk.level === 'autonomous'
              ? t('actions.contract.autonomous')
              : t('actions.contract.confirm')}
          </p>
          {risk.reasons.length > 0 && (
            <ul className="list-disc pl-4 text-content-faint">
              {risk.reasons.map((r, i) => (
                <li key={i}>{reasonText(r)}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <label className="flex items-center gap-1.5 text-content-muted">
        <input
          type="checkbox"
          checked={requireConfirmation}
          onChange={(e) => onChange({ requireConfirmation: e.target.checked })}
        />
        {t('actions.contract.requireConfirmation')}
      </label>

      {/* Offered where it means something: an app with a row rule — or where it is set already. */}
      {(systemView || (tabellen ?? []).some((tb) => tb.rowAccess !== undefined)) && (
        <label className="flex items-start gap-1.5 text-content-muted">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={systemView}
            onChange={(e) => onChange({ systemView: e.target.checked })}
            data-testid="action-system-view"
          />
          <span>
            {t('actions.contract.systemView')}
            <span className="block text-content-faint">{t('actions.contract.systemViewHint')}</span>
          </span>
        </label>
      )}

      <div>
        <p className="text-content-muted mb-1">{t('actions.contract.params')}</p>
        {params.length === 0 && (
          <p className="text-content-faint mb-1">{t('actions.contract.noParams')}</p>
        )}
        {params.map((p, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-1 mb-1 items-center">
            <input
              aria-label={t('actions.contract.key')}
              placeholder={t('actions.contract.key')}
              value={p.key}
              onChange={(e) => update(i, { key: e.target.value })}
              className={field}
            />
            <input
              aria-label={t('actions.contract.label')}
              placeholder={t('actions.contract.label')}
              value={p.label ?? ''}
              onChange={(e) => update(i, { label: e.target.value || undefined })}
              className={field}
            />
            <button
              onClick={() => setParams(params.filter((_, k) => k !== i))}
              className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
              title={t('common.delete')}
            >
              ×
            </button>
            <select
              aria-label={t('actions.contract.type')}
              value={p.type}
              onChange={(e) => update(i, { type: e.target.value as ActionParamType })}
              className={field}
            >
              {PARAM_TYPES.map((ty) => (
                <option key={ty} value={ty}>
                  {t(`actions.contract.types.${ty}`)}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-content-muted col-span-2">
              <input
                type="checkbox"
                checked={p.required === true}
                onChange={(e) => update(i, { required: e.target.checked || undefined })}
              />
              {t('actions.contract.required')}
            </label>
            {(appId !== undefined || p.reference) && (
              <div className="col-span-3 grid grid-cols-2 gap-1">
                <select
                  aria-label={t('actions.contract.reference')}
                  title={t('actions.contract.referenceHint')}
                  value={p.reference?.collection ?? ''}
                  onChange={(e) =>
                    update(i, {
                      reference: e.target.value ? { collection: e.target.value } : undefined,
                    })
                  }
                  className={field}
                >
                  <option value="">{t('actions.contract.referenceNone')}</option>
                  {tabellenMit(tabellen, p.reference?.collection).map((name) => (
                    <option key={name} value={name}>
                      {t('actions.contract.referenceTo', { tabelle: name })}
                    </option>
                  ))}
                </select>
                {p.reference && (
                  <select
                    aria-label={t('actions.contract.referenceDisplay')}
                    value={p.reference.display ?? ''}
                    onChange={(e) =>
                      update(i, {
                        reference: {
                          collection: p.reference!.collection,
                          ...(e.target.value ? { display: e.target.value } : {}),
                        },
                      })
                    }
                    className={field}
                  >
                    <option value="">{t('actions.contract.referenceDisplayNone')}</option>
                    {felderMit(tabellen, p.reference).map((f) => (
                      <option key={f.name} value={f.name}>
                        {t('actions.contract.referenceKnownBy', { feld: f.label ?? f.name })}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        ))}
        <div className="flex flex-wrap gap-1">
          <button
            onClick={() => setParams([...params, { key: '', type: 'text' }])}
            className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
          >
            {t('actions.contract.add')}
          </button>
          {undeclared.length > 0 && (
            <button
              data-testid="action-contract-adopt"
              onClick={() =>
                setParams([...params, ...undeclared.map((key) => ({ key, type: 'text' as const }))])
              }
              className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
            >
              {t('actions.contract.adopt', { keys: undeclared.join(', ') })}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
