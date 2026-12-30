import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SqlBuilderConfig, SqlQueryModel } from '@morfira/zod-schemas';
import type { ElementProps } from '../registry.js';
import SqlBuilder, { emptyQueryModel } from '../../sql/SqlBuilder.js';
import SqlResult from '../../sql/SqlResult.js';
import { buildSql } from '../../sql/build-sql.js';
import { builderDialect } from '../../sql/dialect.js';
import { useSchema } from '../../sql/use-schema.js';
import { useSqlRunner } from '../../sql/use-sql-runner.js';
import { useAkzent } from '../akzent.js';

/**
 * Runtime element: graphical multi-table SQL builder. Produces read-only SQL and runs it via the
 * RBAC-gated query route. The dialect controls the SQL generation (LIMIT vs. TOP, quoting).
 */
export default function SqlBuilderElement({ element, appId }: ElementProps) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const config = element.config as unknown as SqlBuilderConfig;
  const [model, setModel] = useState<SqlQueryModel>(config.model ?? emptyQueryModel());
  // The element names itself: on the connector a non-admin asks only via the SQL element that
  // offers it (ADR 0279).
  const via = { pageId: element.page_id, elementId: element.id };
  const { run, result, error, isRunning } = useSqlRunner(appId, via);

  const dialect = builderDialect(config.dialect);
  const { data: schema } = useSchema(appId, config.connectorId, true, via);

  const query = useMemo(() => (model.from.table ? buildSql(model, dialect) : ''), [model, dialect]);

  const execute = () => void run(query, config.connectorId, config.resultLimit);

  useEffect(() => {
    if (config.query && config.model)
      void run(config.query, config.connectorId, config.resultLimit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-2">
      <SqlBuilder
        model={model}
        onChange={setModel}
        dialect={dialect}
        {...(schema ? { schema } : {})}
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
