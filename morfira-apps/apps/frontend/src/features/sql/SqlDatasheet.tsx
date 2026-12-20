import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api-client.js';
import SqlResult from './SqlResult.js';
import type { SqlRunResult } from './use-sql-runner.js';
import { useErrorLine } from '../../lib/use-error-line.js';

interface Props {
  appId: number;
  pageId?: number;
  query: string;
  /** Chosen connection; `undefined` = local database. */
  connectionId?: number;
}

type SheetState =
  | { status: 'loading' }
  | { status: 'pending' }
  | { status: 'done'; result: SqlRunResult | null; error: string | null };

/**
 * Datasheet view of the SQL pop-up (ADR 0205): runs the query **as it stands in the pop-up** —
 * via `test-data-source`, i.e. with connection and token resolution as at runtime (not via the
 * connection-blind `test-query`, B7). A test run: the server returns at most the first rows.
 */
export default function SqlDatasheet({ appId, pageId, query, connectionId }: Props) {
  const { t } = useTranslation();
  const fehlerZeile = useErrorLine();
  const [state, setState] = useState<SheetState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    api
      .post<{
        data: {
          columns: string[];
          rows: Record<string, unknown>[];
          pending: boolean;
          debug?: { text: string; error?: string };
        };
      }>('/api/admin/test-data-source', {
        appId,
        ...(pageId ? { pageId } : {}),
        dataSource: { type: 'sql', query, ...(connectionId ? { connectionId } : {}) },
        params: {},
        elements: {},
      })
      .then(
        (r) => {
          if (cancelled) return;
          const { columns, rows, pending, debug } = r.data;
          if (debug?.error) {
            setState({ status: 'done', result: null, error: debug.error });
          } else if (pending) {
            setState({ status: 'pending' });
          } else {
            setState({
              status: 'done',
              result: { columns, rows, rowCount: rows.length, truncated: false },
              error: null,
            });
          }
        },
        (err: unknown) => {
          if (cancelled) return;
          setState({
            status: 'done',
            result: null,
            error: fehlerZeile(err),
          });
        }
      );
    return () => {
      cancelled = true;
    };
  }, [appId, pageId, query, connectionId, fehlerZeile]);

  if (!query.trim()) {
    return (
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('sql.builder.previewEmpty')}</p>
    );
  }
  if (state.status === 'loading') {
    return <p className="text-xs text-gray-500 dark:text-gray-400">{t('sql.sheet.loading')}</p>;
  }
  if (state.status === 'pending') {
    return <p className="text-xs text-amber-700 dark:text-amber-300">{t('sql.sheet.pending')}</p>;
  }
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('sql.sheet.firstRows')}</p>
      <SqlResult result={state.result} error={state.error} />
    </div>
  );
}
