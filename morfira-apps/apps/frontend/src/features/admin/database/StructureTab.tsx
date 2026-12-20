import { useTranslation } from 'react-i18next';

import type { SchemaColumn } from '../../sql/use-schema.js';

interface Props {
  /** The columns from the introspection. */
  columns: SchemaColumn[];
}

const th = 'px-2 py-1 text-left text-xs font-semibold uppercase text-content-subtle';
const td = 'px-2 py-1 text-content-muted';

/**
 * “Struktur” (structure) tab of a read-only object (shared or external table): the columns as
 * the database reports them. Own tables are edited by the tab itself (`StructureEditor`,
 * ADR 0264).
 */
export default function StructureTab({ columns }: Props) {
  const { t } = useTranslation();
  if (columns.length === 0) {
    return <p className="text-sm text-content-muted">{t('database.noColumns')}</p>;
  }
  return (
    <table className="w-full border-collapse text-sm" data-testid="database-structure">
      <thead>
        <tr className="border-b border-edge">
          <th className={th}>{t('database.colField')}</th>
          <th className={th}>{t('database.colType')}</th>
        </tr>
      </thead>
      <tbody>
        {columns.map((c) => (
          <tr key={c.name} className="border-b border-edge last:border-b-0">
            <td className={`${td} font-mono text-content`}>{c.name}</td>
            <td className={`${td} font-mono`}>{c.dataType}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
