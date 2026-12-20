import { useTranslation } from 'react-i18next';
import type { DataSource } from '@morfira/types';
import { quelleDarfSenden } from '@morfira/zod-schemas';

import OperationParamInput from '../admin/connector-operations/OperationParamInput.js';
import type { HttpConnectorOption } from '../admin/use-http-connectors.js';

/**
 * May a data source send this operation? The same rule as on the server (ADR 0443/0444):
 * `GET` with `effect: read`; a `POST` only if a human has confirmed that it reads.
 */
export function liestNur(op: {
  effect: string;
  method: string;
  readConfirmed?: boolean | undefined;
}): boolean {
  return quelleDarfSenden(op);
}

/**
 * What disappears from the source when switching to an operation — these fields do not apply with an
 * operation (path, method, query, headers, body, root and error path come from it).
 */
export const FREIE_API_FELDER = [
  'endpoint',
  'method',
  'queryParams',
  'headers',
  'body',
  'rootPath',
  'errorPath',
  'skipEmptyQuery',
] as const;

/**
 * The choice of the operation of an `api` source (ADR 0443): connector →
 * operation → parameter. Only **reading** operations are offered; a stored one that does not
 * (any longer) read or is missing stays visible and is named — the server rejects it on save and
 * on every fetch. The fields per parameter are the same building block as in the step `connector_call`
 * and in the test run; values are token templates of the page (`${params.…}`, `${page.elements.…}`).
 */
export default function OperationSourceFields({
  ds,
  connector,
  onPatch,
}: {
  ds: DataSource;
  connector: HttpConnectorOption | undefined;
  onPatch: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const lesend = (connector?.operations ?? []).filter((o) => liestNur(o));
  const gewaehlt = ds.operation ?? '';
  const op = connector?.operations.find((o) => o.key === gewaehlt);
  const werte = ds.params ?? {};

  if (!connector || (lesend.length === 0 && gewaehlt === '')) return null;

  const waehle = (key: string) => {
    if (key === '') {
      onPatch({ operation: undefined, params: undefined });
      return;
    }
    const weg = Object.fromEntries(FREIE_API_FELDER.map((f) => [f, undefined]));
    onPatch({ ...weg, operation: key, params: {} });
  };
  const setWert = (key: string, v: string) => {
    const next = { ...werte };
    if (v === '') delete next[key];
    else next[key] = v;
    onPatch({ params: next });
  };

  return (
    <div className="space-y-2" data-testid="ds-operation">
      <label className="flex flex-col gap-1">
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {t('editor.dataSource.operation')}
        </span>
        <select
          data-testid="ds-operation-select"
          value={gewaehlt}
          onChange={(e) => waehle(e.target.value)}
          className="px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
        >
          <option value="">{t('editor.dataSource.operationNone')}</option>
          {lesend.map((o) => (
            <option key={o.key} value={o.key}>
              {`${o.label} · ${o.method} ${o.path}`}
            </option>
          ))}
          {gewaehlt !== '' && !lesend.some((o) => o.key === gewaehlt) ? (
            <option value={gewaehlt}>{gewaehlt}</option>
          ) : null}
        </select>
        <span className="text-[11px] text-gray-400 dark:text-gray-500">
          {t('editor.dataSource.operationHint')}
        </span>
      </label>

      {gewaehlt !== '' && !op ? (
        <p className="text-[11px] text-amber-600 dark:text-amber-400" role="alert">
          {t('editor.dataSource.operationMissing', { operation: gewaehlt })}
        </p>
      ) : null}
      {op && !liestNur(op) ? (
        <p className="text-[11px] text-red-600 dark:text-red-400" role="alert">
          {op.effect === 'read' && op.method === 'POST'
            ? t('editor.dataSource.operationPostUnconfirmed', { operation: op.label })
            : t('editor.dataSource.operationNotRead', {
                operation: op.label,
                effect: t(`actions.step.connectorCall.effect.${op.effect}`),
              })}
        </p>
      ) : null}

      {op ? (
        <>
          {op.description ? (
            <p className="text-[11px] text-gray-500 dark:text-gray-400">{op.description}</p>
          ) : null}
          {op.params
            .filter((p) => !p.fixed)
            .map((p) => (
              <OperationParamInput
                key={p.key}
                param={p}
                value={werte[p.key] ?? ''}
                onChange={(v) => setWert(p.key, v)}
                idPrefix="ds-op"
                quelle
              />
            ))}
          <p className="text-[11px] text-gray-400 dark:text-gray-500">
            {op.resultPath !== undefined || op.paginate
              ? t('editor.dataSource.operationRows', { path: op.resultPath ?? '' })
              : t('editor.dataSource.operationBody')}
            {op.fields && op.fields.length > 0
              ? ` ${t('editor.dataSource.operationFields', { fields: op.fields.join(', ') })}`
              : ''}
          </p>
          {!op.paginate && !deklariertPaging(op, ds) ? (
            // Without paging and without paging parameters a table in server mode sees only the first
            // response and no total count (post-acceptance ADR 0446, round 2) — say so beforehand, not silently.
            <p
              className="text-[11px] text-amber-600 dark:text-amber-400"
              data-testid="ds-op-ohne-paging"
            >
              {t('editor.dataSource.operationOhnePaging')}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * Does the operation declare limit and offset as query parameters (names from `apiPaging`, otherwise
 * `limit`/`offset`)? Only then does the server page — the same rule as `runPagedOperationQuery`.
 */
export function deklariertPaging(
  op: { params: ReadonlyArray<{ key: string; in?: string; name?: string | undefined }> },
  ds: {
    apiPaging?: { limitParam?: string | undefined; offsetParam?: string | undefined } | undefined;
  }
): boolean {
  const name = (k: string) => op.params.some((p) => p.in === 'query' && (p.name ?? p.key) === k);
  return name(ds.apiPaging?.limitParam ?? 'limit') && name(ds.apiPaging?.offsetParam ?? 'offset');
}
