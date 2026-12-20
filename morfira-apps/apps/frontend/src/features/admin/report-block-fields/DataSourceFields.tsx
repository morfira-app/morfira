import { useTranslation } from 'react-i18next';
import type { ReportChartBlock, ReportTableBlock } from '@morfira/zod-schemas';

import SqlPopupField from '../../sql/SqlPopupField.js';
import { dialectOf } from '../../sql/dialect.js';
import { Field, inputCls, type ConnectorOption } from './shared.js';

/**
 * Data source fields of the data-driven blocks (`table`/`chart`). Either a
 * `sourceKey` supplies the rows from the run context — then the own query is dropped — or the block
 * brings its own SQL source.
 */
export default function DataSourceFields({
  block,
  appId,
  update,
  connectors,
}: {
  block: ReportTableBlock | ReportChartBlock;
  appId: number;
  update: (patch: Record<string, unknown>) => void;
  connectors: ConnectorOption[] | undefined;
}) {
  const { t } = useTranslation();
  // The connection's dialect — for `remote` from its configuration, not from the type (ADR 0205).
  const connType = dialectOf(connectors?.find((c) => c.id === block.dataSource?.connectionId));
  const query = block.dataSource?.query ?? '';
  const setQuery = (q: string) =>
    update({ dataSource: { ...block.dataSource, type: 'sql', query: q } });
  return (
    <>
      <Field label={t('reports.field.sourceKey')}>
        <input
          type="text"
          value={block.sourceKey ?? ''}
          onChange={(e) => update({ sourceKey: e.target.value || undefined })}
          placeholder="rows"
          className={`${inputCls} font-mono`}
        />
      </Field>
      <p className="text-[11px] text-gray-400 dark:text-gray-500">
        {t('reports.field.sourceHint')}
      </p>
      {!block.sourceKey && (
        <>
          <Field label={t('reports.field.connector')}>
            <select
              value={block.dataSource?.connectionId ?? ''}
              onChange={(e) =>
                update({
                  dataSource: {
                    ...block.dataSource,
                    type: 'sql',
                    query,
                    connectionId: e.target.value ? Number(e.target.value) : undefined,
                  },
                })
              }
              className={inputCls}
            >
              <option value="">{t('reports.field.connectorLocal')}</option>
              {(connectors ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('reports.field.query')}>
            <SqlPopupField
              appId={appId}
              value={query}
              onChange={setQuery}
              builder
              {...(connType ? { connectorType: connType } : {})}
              {...(block.dataSource?.connectionId
                ? { connectorId: block.dataSource.connectionId }
                : {})}
            />
          </Field>
        </>
      )}
    </>
  );
}
