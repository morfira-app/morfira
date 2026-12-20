import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import SqlEditor from '../../sql/SqlEditor.js';
import { connectorTypeToDialect } from '../../sql/dialect.js';
import DdlPlanPanel from './DdlPlanPanel.js';

interface Props {
  appId: number;
  collection: string;
  onMessage: (text: string, ok: boolean) => void;
}

/**
 * “SQL” tab of a table (ADR 0237): its definition as `CREATE TABLE`, generated from the
 * data model — and editable. Changes are not made by running the text: “Prüfen” (check) translates
 * it into a change of the data model and shows what it costs the records. `ALTER TABLE`,
 * `CREATE INDEX` or `COMMENT ON COLUMN` work here too.
 */
export default function TableSqlTab({ appId, collection, onMessage }: Props) {
  const { t } = useTranslation();
  const { data: original, isLoading } = useQuery({
    queryKey: ['database-ddl', appId, collection],
    queryFn: () =>
      api.get<{ data: { sql: string } }>(
        `/api/admin/apps/${appId}/db/ddl/${encodeURIComponent(collection)}`
      ),
    select: (r) => r.data.sql,
  });
  const [text, setText] = useState('');
  const [checked, setChecked] = useState<string | null>(null);
  useEffect(() => {
    if (original !== undefined) {
      setText(original);
      setChecked(null);
    }
  }, [original]);

  if (isLoading) return <p className="text-sm text-content-subtle">{t('common.loading')}</p>;
  const changed = text.trim() !== (original ?? '').trim();
  return (
    <div className="space-y-2" data-testid="database-table-sql">
      <SqlEditor
        value={text}
        onChange={(next) => {
          setText(next);
          setChecked(null);
        }}
        dialect={connectorTypeToDialect(undefined)}
        height="260px"
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="database-ddl-check"
          disabled={!text.trim()}
          onClick={() => setChecked(text)}
          className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {t('database.ddl.check')}
        </button>
        {changed && (
          <button
            type="button"
            onClick={() => {
              setText(original ?? '');
              setChecked(null);
            }}
            className="rounded px-2 py-1 text-xs text-content-muted hover:bg-surface-muted"
          >
            {t('database.ddl.reset')}
          </button>
        )}
        <span className="text-[11px] text-content-faint">{t('database.ddl.hint')}</span>
      </div>
      {checked !== null && (
        <DdlPlanPanel
          appId={appId}
          sql={checked}
          onApplied={() => {
            setChecked(null);
            onMessage(t('database.ddl.done'), true);
          }}
        />
      )}
    </div>
  );
}
