import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import DataSourceFields from './DataSourceFields.js';
import TableColumnsEditor from './TableColumnsEditor.js';
import {
  Checkbox,
  NumberField,
  type BlockOf,
  type ConnectorOption,
  type ReportBlockFieldsProps,
} from './shared.js';

/** Fields of the `table` block (data source + columns + presentation). */
export default function TableFields({
  block,
  appId,
  update,
}: ReportBlockFieldsProps<BlockOf<'table'>>) {
  const { t } = useTranslation();
  const { data: connectors } = useQuery({
    queryKey: ['admin-connectors', appId],
    queryFn: () => api.get<{ data: ConnectorOption[] }>(`/api/admin/apps/${appId}/connectors`),
    select: (r) => r.data,
  });

  return (
    <>
      <DataSourceFields block={block} appId={appId} update={update} connectors={connectors} />
      <TableColumnsEditor columns={block.columns} onChange={(columns) => update({ columns })} />
      <div className="flex gap-2">
        <NumberField
          label={t('reports.field.fontSize')}
          value={block.fontSize}
          onChange={(v) => update({ fontSize: v })}
          className="w-24"
        />
        <Checkbox
          label={t('reports.field.striped')}
          checked={block.striped}
          onChange={(v) => update({ striped: v })}
        />
      </div>
      <Checkbox
        label={t('reports.field.showSummary')}
        checked={block.showSummary}
        onChange={(v) => update({ showSummary: v })}
      />
    </>
  );
}
