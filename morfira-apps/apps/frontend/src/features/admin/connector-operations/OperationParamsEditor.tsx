import { useTranslation } from 'react-i18next';
import {
  CONNECTOR_DATE_FORMATS,
  CONNECTOR_ENCODERS,
  CONNECTOR_PARAM_LOCATIONS,
  CONNECTOR_PARAM_TYPES,
} from '@morfira/zod-schemas';

import { emptyParamDraft, type ParamDraft } from './operation-draft.js';
import { opInputCls, opMonoCls } from './styles.js';

/**
 * The parameters of an operation (ADR 0439): one card per parameter — key, location, name at the
 * target, type, required, pre-fill; the extras (options, format, encoder, item template) only if the
 * type knows them.
 */
export default function OperationParamsEditor({
  params,
  onChange,
}: {
  params: ParamDraft[];
  onChange: (params: ParamDraft[]) => void;
}) {
  const { t } = useTranslation();
  const set = (i: number, patch: Partial<ParamDraft>) =>
    onChange(params.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  return (
    <div className="space-y-2">
      {params.map((p, i) => (
        <div key={i} className="rounded border border-edge p-2 space-y-1.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <input
              value={p.key}
              onChange={(e) => set(i, { key: e.target.value })}
              placeholder={t('connectorOps.param.key')}
              aria-label={t('connectorOps.param.key')}
              className={opMonoCls}
            />
            <input
              value={p.label}
              onChange={(e) => set(i, { label: e.target.value })}
              placeholder={t('connectorOps.param.label')}
              aria-label={t('connectorOps.param.label')}
              className={opInputCls}
            />
            <select
              value={p.in}
              onChange={(e) => set(i, { in: e.target.value as ParamDraft['in'] })}
              aria-label={t('connectorOps.param.in')}
              className={opInputCls}
            >
              {CONNECTOR_PARAM_LOCATIONS.map((x) => (
                <option key={x} value={x}>
                  {t(`connectorOps.in.${x}`)}
                </option>
              ))}
            </select>
            <select
              value={p.type}
              onChange={(e) => set(i, { type: e.target.value as ParamDraft['type'] })}
              aria-label={t('connectorOps.param.type')}
              className={opInputCls}
            >
              {CONNECTOR_PARAM_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`connectorOps.type.${x}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 items-center">
            <input
              value={p.name}
              onChange={(e) => set(i, { name: e.target.value })}
              disabled={p.in === 'path'}
              placeholder={t('connectorOps.param.name')}
              aria-label={t('connectorOps.param.name')}
              className={opMonoCls}
            />
            <input
              value={p.default}
              onChange={(e) => set(i, { default: e.target.value })}
              placeholder={t('connectorOps.param.default')}
              aria-label={t('connectorOps.param.default')}
              className={opMonoCls}
            />
            <label className="flex items-center gap-1 text-xs text-content">
              <input
                type="checkbox"
                checked={p.required}
                onChange={(e) => set(i, { required: e.target.checked })}
              />
              {t('connectorOps.param.required')}
            </label>
            <div className="flex items-center justify-between gap-1">
              <label className="flex items-center gap-1 text-xs text-content">
                <input
                  type="checkbox"
                  checked={p.fixed}
                  onChange={(e) => set(i, { fixed: e.target.checked })}
                />
                {t('connectorOps.param.fixed')}
              </label>
              <button
                type="button"
                onClick={() => onChange(params.filter((_, j) => j !== i))}
                className="text-xs text-red-600 dark:text-red-400 hover:underline"
              >
                {t('connectorOps.remove')}
              </button>
            </div>
          </div>
          <input
            value={p.description}
            onChange={(e) => set(i, { description: e.target.value })}
            placeholder={t('connectorOps.param.description')}
            aria-label={t('connectorOps.param.description')}
            className={opInputCls}
          />
          {p.type === 'select' && (
            <input
              value={p.options}
              onChange={(e) => set(i, { options: e.target.value })}
              placeholder={t('connectorOps.param.options')}
              aria-label={t('connectorOps.param.options')}
              className={opMonoCls}
            />
          )}
          {(p.type === 'date' || p.type === 'datetime') && (
            <select
              value={p.format}
              onChange={(e) => set(i, { format: e.target.value })}
              aria-label={t('connectorOps.param.format')}
              className={opInputCls}
            >
              <option value="">{t('connectorOps.param.formatDefault')}</option>
              {CONNECTOR_DATE_FORMATS.map((x) => (
                <option key={x} value={x}>
                  {t(`connectorOps.format.${x}`)}
                </option>
              ))}
            </select>
          )}
          {p.type !== 'json' && (
            <select
              value={p.encode}
              onChange={(e) => set(i, { encode: e.target.value })}
              aria-label={t('connectorOps.param.encode')}
              className={opInputCls}
            >
              <option value="">{t('connectorOps.param.encodeNone')}</option>
              {CONNECTOR_ENCODERS.map((x) => (
                <option key={x} value={x}>
                  {t(`connectorOps.encode.${x}`)}
                </option>
              ))}
            </select>
          )}
          {p.encode === 'raw' && (
            // “raw” does not change the value — a user-supplied value can rewrite the query (N4).
            <p className="sm:col-span-full text-xs text-amber-700 dark:text-amber-400" role="note">
              {t('connectorOps.encodeRawWarning')}
            </p>
          )}
          {p.type === 'list' && (
            <textarea
              value={p.itemTemplate}
              onChange={(e) => set(i, { itemTemplate: e.target.value })}
              rows={2}
              placeholder='{ "emailAddress": { "address": "${item}" } }'
              aria-label={t('connectorOps.param.itemTemplate')}
              className={`${opMonoCls} resize-y`}
            />
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...params, emptyParamDraft()])}
        className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
      >
        {t('connectorOps.addParam')}
      </button>
    </div>
  );
}
