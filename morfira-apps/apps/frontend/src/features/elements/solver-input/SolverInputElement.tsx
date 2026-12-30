import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { SolverParameter } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { usePageValuesVersion } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';

interface SolverInputConfig {
  model?: string;
  label?: string;
  helpText?: string;
  /** Row parameter → token template that supplies the rows. Maintained as a JSON object. */
  rowBindings?: Record<string, string>;
}

interface ModelFields {
  name: string;
  label: string;
  description: string | null;
  parameters: SolverParameter[];
}

/**
 * `solver-input` — assemble the values of an optimization model (ADR 0150).
 *
 * **The division of labor is the core of the element.** Rows (jobs, machines, items) come
 * from a data source that the admin wires up once; scalars (budget, capacity, deadline) are entered by
 * the user on every run. An element that also made the user type the rows would be
 * unusable in practice — and one that let the admin fix the scalars would have
 * no reason to exist.
 *
 * The assembled value is registered as **one object** under `page.elements.<ref>.value`.
 * From there it goes unchanged into the `solve` step (`{"$fromJson": "${page.elements.….value}"}`)
 * — the same path an AI answer takes. Three inflows, one format (ADR 0148).
 *
 * The element shows **only the parameters**, never the restrictions: the runtime endpoint does not
 * yield anything else (ADR 0150).
 */
export default function SolverInputElement({ element, appId }: ElementProps) {
  const config = element.config as unknown as SolverInputConfig;
  const { t } = useTranslation();
  const ctx = usePageContext();
  const version = usePageValuesVersion();
  const refName = element.ref_name;
  const model = config.model ?? '';

  const [entries, setEntries] = useState<Record<string, string>>({});

  const { data, isError } = useQuery({
    queryKey: ['solver-fields', appId, model],
    queryFn: () =>
      api.get<{ data: ModelFields }>(`/api/apps/${appId}/solver-models/${model}/fields`),
    select: (r) => r.data,
    enabled: model.trim() !== '',
    retry: false,
    staleTime: 60_000,
  });

  const scalars = (data?.parameters ?? []).filter((p) => p.kind !== 'rows');
  const rowParams = (data?.parameters ?? []).filter((p) => p.kind === 'rows');

  /**
   * The assembled value. Depends on `version`, because the rows come from tokens that can
   * change (a table loads later, a filter takes effect) — without this dependency the
   * problem would stay at the state of the first render.
   */
  const value = useMemo(() => {
    const out: Record<string, unknown> = {};

    for (const param of rowParams) {
      const template = config.rowBindings?.[param.key];
      if (!template) continue;
      const raw = ctx.resolve(template).trim();
      if (raw === '') continue;
      try {
        out[param.key] = JSON.parse(raw);
      } catch {
        // Unreadable rows are left out, not guessed: the step then reports the missing
        // mandatory parameter with its location — that is a better error message than one
        // this element could come up with here.
      }
    }

    for (const param of scalars) {
      const raw = entries[param.key];
      if (raw === undefined || raw.trim() === '') continue;
      if (param.kind === 'number') {
        const n = Number(raw);
        if (Number.isFinite(n)) out[param.key] = n;
      } else if (param.kind === 'boolean') {
        out[param.key] = raw === 'true';
      } else {
        out[param.key] = raw;
      }
    }

    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, data, version, config.rowBindings]);

  /**
   * Published by content, not by object (ADR 0639): `version` also counts the registration of this
   * element itself. A new object with the same values registered again, heard itself and never came
   * to rest.
   */
  const published = JSON.stringify(value);
  useEffect(() => {
    if (refName) ctx.register(refName, { value: published, _type: 'json' });
  }, [ctx, refName, published]);
  useEffect(() => {
    if (!refName) return;
    return () => ctx.unregister(refName);
  }, [ctx, refName]);

  if (!model) {
    return <p className="text-sm text-content-faint">{t('solverInput.noModel')}</p>;
  }
  if (isError) {
    return <p className="text-sm text-red-600 dark:text-red-400">{t('solverInput.loadFailed')}</p>;
  }
  if (!data) return null;

  const inputCls =
    'w-full rounded border border-edge bg-surface px-2 py-1.5 text-sm text-content focus:outline-none focus:ring-1 focus:ring-blue-400';

  return (
    <div className="space-y-3">
      {(config.label || data.label) && (
        <h3 className="text-sm font-semibold text-content-strong">{config.label || data.label}</h3>
      )}
      {(config.helpText ?? data.description) && (
        <p className="text-xs text-content-muted">{config.helpText ?? data.description}</p>
      )}

      {scalars.map((param) => (
        <label key={param.key} className="block">
          <span className="mb-1 block text-xs font-medium text-content-muted">
            {param.description || param.key}
            {param.unit ? ` (${param.unit})` : ''}
            {param.required ? ' *' : ''}
          </span>
          {param.kind === 'boolean' ? (
            <input
              type="checkbox"
              checked={entries[param.key] === 'true'}
              onChange={(e) =>
                setEntries((s) => ({ ...s, [param.key]: e.target.checked ? 'true' : 'false' }))
              }
            />
          ) : (
            <input
              type={param.kind === 'number' ? 'number' : 'text'}
              value={entries[param.key] ?? ''}
              min={param.min}
              max={param.max}
              onChange={(e) => setEntries((s) => ({ ...s, [param.key]: e.target.value }))}
              className={inputCls}
            />
          )}
        </label>
      ))}

      {/* Rows are wired up, not typed in — the display shows that they arrive. */}
      {rowParams.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-content-faint">
          {rowParams.map((param) => {
            const rows = value[param.key];
            const n = Array.isArray(rows) ? rows.length : 0;
            return (
              <li key={param.key}>
                {param.description || param.key}: {t('solverInput.rowCount', { count: n })}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
