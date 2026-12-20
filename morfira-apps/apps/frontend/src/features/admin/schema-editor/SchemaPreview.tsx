import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { cellText } from '../../elements/table/formatters.js';
import type { DraftField } from './schema-draft.js';

/**
 * Preview of the existing records in the column form of the **draft**. It answers the
 * question that a field type list does not: does the model fit what is actually in the
 * collection? A column that stays empty throughout almost always means the
 * field name does not fit the data — you see that in two seconds and otherwise not at all.
 */

interface Props {
  appId: number;
  collection: string;
  fields: DraftField[];
}

export default function SchemaPreview({ appId, collection, fields }: Props) {
  const { t } = useTranslation();
  const named = fields.filter((f) => f.name.trim().length > 0);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['schema-preview', appId, collection],
    queryFn: () =>
      api.get<{ data: Array<Record<string, unknown>> }>(
        `/api/admin/apps/${appId}/records/${encodeURIComponent(collection)}/sample`
      ),
    select: (r) => r.data,
    enabled: collection.length > 0,
    staleTime: 30_000,
  });

  if (named.length === 0) return null;

  return (
    <section className="mt-6">
      <h3 className="mb-2 text-sm font-semibold text-content">
        {t('schemaEditor.previewTitle', { collection })}
      </h3>
      {isLoading && <p className="text-sm text-content-subtle">{t('common.loading')}</p>}
      {!isLoading && rows.length === 0 && (
        <p className="text-sm text-content-subtle">{t('schemaEditor.previewEmpty')}</p>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded border border-edge">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-edge bg-surface-sunken text-left text-xs uppercase text-content-subtle">
                {named.map((f) => (
                  <th key={f.rowId} className="px-2 py-1 font-mono">
                    {f.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((data, i) => (
                <tr key={i} className="border-b border-edge last:border-b-0">
                  {named.map((f) => (
                    <td key={f.rowId} className="px-2 py-1 text-content-muted">
                      {data[f.name] === undefined ? (
                        <span className="text-content-faint">—</span>
                      ) : (
                        cellText(data[f.name])
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
