import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SqlEditorConfig } from '@morfira/zod-schemas';
import type { ElementProps } from '../registry.js';
import SqlEditor from '../../sql/SqlEditor.js';
import SqlResult from '../../sql/SqlResult.js';
import { connectorTypeToDialect } from '../../sql/dialect.js';
import { useSchema, toCodeMirrorSchema } from '../../sql/use-schema.js';
import { useSqlRunner } from '../../sql/use-sql-runner.js';
import { useAkzent } from '../akzent.js';

/**
 * Runtime element: textual, dialect-aware SQL editor. Authorized users (RBAC `editor`) run
 * read-only queries via `POST /api/apps/:appId/query`; the backend enforces SELECT-only + RBAC.
 */
export default function SqlEditorElement({ element, appId }: ElementProps) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const config = element.config as unknown as SqlEditorConfig;
  const [query, setQuery] = useState(config.query ?? '');
  // The element names itself: on the connector a non-admin asks only via the SQL element that
  // offers it (ADR 0279).
  const via = { pageId: element.page_id, elementId: element.id };
  const { run, result, error, isRunning } = useSqlRunner(appId, via);

  const dialect = connectorTypeToDialect(config.dialect);
  const { data: schema } = useSchema(appId, config.connectorId, true, via);

  const execute = () => void run(query, config.connectorId, config.resultLimit);

  useEffect(() => {
    if (config.autoRun && query.trim()) execute();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-2">
      <SqlEditor
        value={query}
        onChange={setQuery}
        dialect={dialect}
        schema={toCodeMirrorSchema(schema)}
      />
      <button
        onClick={execute}
        disabled={isRunning || !query.trim()}
        className={`px-3 py-1 text-xs rounded disabled:opacity-50 transition-colors ${akzent('knopf')}`}
      >
        {isRunning ? t('sql.running') : t('sql.run')}
      </button>
      <SqlResult result={result} error={error} />
    </div>
  );
}
