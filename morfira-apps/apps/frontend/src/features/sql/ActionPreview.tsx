import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { sqlTouchesAllRows } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { builderDialect, type SqlDialectId } from './dialect.js';
import { countSqlFor } from './build-sql.js';
import { loadSqlParser } from './sql-parser-loader.js';
import { sqlToModel } from './sql-parse-model.js';

interface Props {
  appId: number;
  pageId?: number;
  query: string;
  dialect: SqlDialectId | undefined;
}

type State =
  | { status: 'loading' }
  | { status: 'count'; n: number; countSql: string }
  | { status: 'single' }
  | { status: 'blocked'; reason: string }
  | { status: 'error'; message: string };

/**
 * Preview of an action query (ADR 0220): “n Zeilen betroffen” (n rows affected) — counted with
 * **the same condition**, but read as the app's read role (`test-data-source`). Nothing is
 * changed; only the `write` step is executed, as the app's write role (ADR 0218).
 */
export default function ActionPreview({ appId, pageId, query, dialect }: Props) {
  const { t } = useTranslation();
  const [state, setState] = useState<State>({ status: 'loading' });
  const allRows = sqlTouchesAllRows(query);
  const hasTokens = query.includes('${');

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    (async () => {
      const parser = await loadSqlParser(dialect);
      const outcome = sqlToModel(query, dialect, parser, undefined, { actions: true });
      if (outcome.kind !== 'model' || !outcome.model.kind || outcome.model.kind === 'select') {
        return {
          status: 'blocked',
          reason:
            outcome.kind === 'blocked'
              ? outcome.obstacles.map((o) => t(`sql.obstacle.${o}`)).join(' · ')
              : t('sql.preview.notAction'),
        } as State;
      }
      const countSql = countSqlFor(outcome.model, builderDialect(dialect));
      if (countSql === null) return { status: 'single' } as State;
      const res = await api.post<{ data: { rows: Array<Record<string, unknown>> } }>(
        '/api/admin/test-data-source',
        {
          appId,
          ...(pageId ? { pageId } : {}),
          dataSource: { type: 'sql', query: countSql },
          params: {},
          elements: {},
        }
      );
      return { status: 'count', n: Number(res.data.rows[0]?.['n'] ?? 0), countSql } as State;
    })().then(
      (next) => {
        if (!cancelled) setState(next);
      },
      (err: unknown) => {
        if (!cancelled) {
          setState({ status: 'error', message: apiErrorLine(err, t) });
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [appId, pageId, query, dialect, t]);

  return (
    <div className="space-y-2 text-sm" data-testid="action-preview">
      {state.status === 'loading' && (
        <p className="text-gray-500 dark:text-gray-400">{t('sql.preview.loading')}</p>
      )}
      {state.status === 'count' && (
        <>
          <p
            className="text-base font-semibold text-gray-900 dark:text-gray-100"
            data-testid="action-preview-count"
          >
            {t('sql.preview.affected', { count: state.n })}
          </p>
          <pre className="whitespace-pre-wrap rounded border border-gray-200 bg-gray-50 p-2 font-mono text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">
            {state.countSql}
          </pre>
        </>
      )}
      {state.status === 'single' && (
        <p className="text-gray-700 dark:text-gray-200">{t('sql.preview.single')}</p>
      )}
      {state.status === 'blocked' && (
        <p className="text-amber-700 dark:text-amber-400">
          {t('sql.preview.blocked')}: {state.reason}
        </p>
      )}
      {state.status === 'error' && (
        <p className="text-red-600 dark:text-red-400">{state.message}</p>
      )}
      {allRows && (
        <p className="rounded border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {t('sql.preview.allRows')}
        </p>
      )}
      {hasTokens && (
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('sql.preview.tokens')}</p>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('sql.preview.hint')}</p>
    </div>
  );
}
