import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ReportChartType } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import DataSourceFields from './DataSourceFields.js';
import {
  CHART_TYPES,
  ColorField,
  Field,
  NumberField,
  asText,
  inputCls,
  type BlockOf,
  type ConnectorOption,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `chart` block (chart type + data source + axis fields). */
export default function ChartFields({
  block,
  appId,
  update,
}: ReportBlockFieldsProps<BlockOf<'chart'>>) {
  const { t } = useTranslation();
  const { data: connectors } = useQuery({
    queryKey: ['admin-connectors', appId],
    queryFn: () => api.get<{ data: ConnectorOption[] }>(`/api/admin/apps/${appId}/connectors`),
    select: (r) => r.data,
  });

  return (
    <>
      <Field label={t('reports.field.chartType')}>
        <select
          value={block.chartType}
          onChange={(e) => update({ chartType: e.target.value as ReportChartType })}
          className={inputCls}
        >
          {CHART_TYPES.map((c) => (
            <option key={c} value={c}>
              {t(`reports.chartType.${c}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('reports.field.title')}>
        <input
          type="text"
          value={asText(block.title)}
          onChange={(e) => update({ title: e.target.value })}
          className={inputCls}
        />
      </Field>
      <DataSourceFields block={block} appId={appId} update={update} connectors={connectors} />
      <div className="flex gap-2">
        <Field label={t('reports.field.labelField')} className="flex-1">
          <input
            type="text"
            value={block.labelField}
            onChange={(e) => update({ labelField: e.target.value })}
            className={`${inputCls} font-mono`}
          />
        </Field>
        <Field label={t('reports.field.valueField')} className="flex-1">
          <input
            type="text"
            value={block.valueField}
            onChange={(e) => update({ valueField: e.target.value })}
            className={`${inputCls} font-mono`}
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <NumberField
          label={t('reports.field.height')}
          value={block.height}
          onChange={(v) => update({ height: v })}
          className="w-28"
        />
        <ColorField value={block.color} onChange={(v) => update({ color: v })} />
      </div>
    </>
  );
}
