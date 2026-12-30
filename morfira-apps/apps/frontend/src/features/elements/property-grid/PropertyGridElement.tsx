import { Suspense, lazy, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ElementValue } from '@morfira/types';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import type { ElementProps } from '../registry.js';
import { api } from '../../../lib/api-client.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { jsonError } from '../../json-editor/JsonEditor.js';
import { istSchrittFehler, schrittFehlerSatz } from '../../shared/schritt-fehler-satz.js';
import { useAkzent } from '../akzent.js';

const JsonEditor = lazy(() => import('../../json-editor/JsonEditor.js'));

interface PropertyGridConfig {
  title?: string;
  keyField?: string;
  valueField?: string;
  typeField?: string;
  labelField?: string;
  descField?: string;
  /**
   * Field with the **default value**. If it is set, every row shows it — and offers
   * “Zurücksetzen” (reset) as soon as the current value deviates from it.
   *
   * Without it a changed setting is a one-way street: whoever set `log_retention_days` to 7
   * learns nowhere that 90 was intended.
   */
  defaultField?: string;
  /** Field with the **unit** (days, seconds, characters …) — appears next to the input field. */
  unitField?: string;
  /**
   * Field by which to **group** (e.g. the category). Without it everything stands in one
   * list; with 76 settings that is a ribbon with no hold.
   */
  groupField?: string;
  /** Action that runs per row with `{ key, value }` (e.g. PUT /settings/{key}); travels as `_saveActionName`. */
  saveActionId?: number;
  /** Comma-separated refs that are reloaded after saving. */
  reloadRefs?: string;
  /** Read-only page (ADR 0335): show values, do not change them. */
  readOnly?: boolean;
}

type RowStatus = { saving?: boolean; msg?: string; err?: string };

function isTruthy(v: string): boolean {
  return v === 'true' || v === 'True' || v === '1' || v === 'yes';
}

/**
 * Typed key/value editor (B2): renders per row the field that fits the `value_type` —
 * `bool`→checkbox, `int`/`float`→number, `json`→JSON editor (with validation), otherwise text. The rows
 * come from the data source; “Speichern” (save) runs `saveActionId` per row with `{ key, value }`
 * (value as a string — the string-based settings API parses by `value_type`).
 */
export default function PropertyGridElement({ element, initialData, appId }: ElementProps) {
  const akzent = useAkzent();
  const config = element.config as unknown as PropertyGridConfig;
  const { t } = useTranslation();
  const ctx = usePageContext();
  const { triggerReloadMany } = useReloadContext();

  const keyF = config.keyField ?? 'key';
  const valF = config.valueField ?? 'value';
  const typeF = config.typeField ?? 'value_type';
  const defF = config.defaultField;
  const gruppiere = (zeilen: Record<string, unknown>[]): [string, Record<string, unknown>[]][] => {
    if (!groupF) return [['', zeilen]];
    const nach = new Map<string, Record<string, unknown>[]>();
    for (const r of zeilen) {
      const g = String(r[groupF] ?? '');
      const vorhanden = nach.get(g);
      if (vorhanden) vorhanden.push(r);
      else nach.set(g, [r]);
    }
    return [...nach.entries()];
  };
  const unitF = config.unitField;
  const groupF = config.groupField;
  const labelF = config.labelField ?? keyF;
  const descF = config.descField ?? 'description';

  const rows = initialData as Record<string, unknown>[];
  const gruppen = gruppiere(rows);
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Record<string, RowStatus>>({});

  const set = (key: string, value: string) => setEdited((e) => ({ ...e, [key]: value }));

  const save = async (key: string, valueType: string, value: string) => {
    if (valueType === 'json') {
      const err = jsonError(value);
      if (err) {
        setStatus((s) => ({ ...s, [key]: { err } }));
        return;
      }
    }
    setStatus((s) => ({ ...s, [key]: { saving: true } }));
    try {
      const run = await api.post<{ data: { status: string; error?: string; errorInfo?: unknown } }>(
        `/api/apps/${appId}/actions/${config.saveActionId}/run`,
        { params: { key, value } }
      );
      if (run.data.status !== 'success') {
        const { error, errorInfo } = run.data;
        const info = istSchrittFehler(errorInfo) ? errorInfo : null;
        throw new Error(error ? schrittFehlerSatz(error, info, t) : t('propertyGrid.saveFailed'));
      }
      setStatus((s) => ({ ...s, [key]: { msg: t('propertyGrid.saved') } }));
      const refs = (config.reloadRefs ?? '')
        .split(',')
        .map((r) => r.trim())
        .filter((r) => r.length > 0);
      if (refs.length > 0)
        triggerReloadMany(refs, ctx.getTree().page.elements as Record<string, ElementValue>);
    } catch (err) {
      setStatus((s) => ({
        ...s,
        [key]: { err: apiErrorLine(err, t) },
      }));
    }
  };

  const inputCls =
    'px-2 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400';

  return (
    <div className="h-full overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
      {config.title && (
        <div className="px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 border-b border-gray-200 dark:border-gray-700">
          {config.title}
        </div>
      )}
      {gruppen.map(([gruppe, gruppenZeilen]) => (
        <div key={gruppe || '—'}>
          {/* A heading only if grouping really happens — otherwise it would be noise. */}
          {groupF && gruppe ? (
            <div className="px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              {gruppe}
            </div>
          ) : null}
          {/* A disabled `fieldset` disables every input of the group in one go (ADR 0335). */}
          <fieldset
            disabled={config.readOnly === true}
            className="m-0 min-w-0 border-0 p-0 divide-y divide-gray-100 dark:divide-gray-800"
          >
            {gruppenZeilen.map((row, i) => {
              const key = String(row[keyF] ?? '');
              const type = String(row[typeF] ?? 'str');
              const cur = edited[key] ?? String(row[valF] ?? '');
              const st = status[key] ?? {};
              return (
                <div key={key || i} className="flex items-start gap-3 px-3 py-2">
                  <div className="w-56 shrink-0">
                    <div className="text-xs font-mono text-gray-700 dark:text-gray-200 break-words">
                      {String(row[labelF] ?? key)}
                    </div>
                    {row[descF] ? (
                      <div className="text-[11px] text-gray-400 dark:text-gray-500 break-words">
                        {String(row[descF])}
                      </div>
                    ) : null}
                    <span className="text-[10px] uppercase text-gray-400 dark:text-gray-500">
                      {type}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    {type === 'bool' ? (
                      <input
                        type="checkbox"
                        checked={isTruthy(cur)}
                        onChange={(e) => set(key, e.target.checked ? 'true' : 'false')}
                        className="mt-1 rounded border-gray-300 dark:border-gray-600"
                      />
                    ) : type === 'int' || type === 'float' ? (
                      <input
                        type="number"
                        value={cur}
                        onChange={(e) => set(key, e.target.value)}
                        className={`${inputCls} w-40 font-mono`}
                      />
                    ) : type === 'json' ? (
                      <Suspense fallback={<div className="text-xs text-gray-400">…</div>}>
                        <JsonEditor value={cur} onChange={(v) => set(key, v)} height="120px" />
                      </Suspense>
                    ) : (
                      <input
                        type="text"
                        value={cur}
                        onChange={(e) => set(key, e.target.value)}
                        className={`${inputCls} w-full font-mono`}
                      />
                    )}
                    {unitF && row[unitF] ? (
                      <span className="ml-2 text-[11px] text-gray-400 dark:text-gray-500">
                        {String(row[unitF])}
                      </span>
                    ) : null}
                    {defF && row[defF] !== undefined && String(row[defF]) !== '' ? (
                      <p className="mt-1 text-[11px] text-gray-400 dark:text-gray-500">
                        {t('propertyGrid.standard', { wert: String(row[defF]) })}
                        {String(row[defF]) !== cur && (
                          <button
                            type="button"
                            onClick={() => set(key, String(row[defF]))}
                            className="ml-2 underline hover:text-gray-600 dark:hover:text-gray-300"
                          >
                            {t('propertyGrid.reset')}
                          </button>
                        )}
                      </p>
                    ) : null}
                    {st.err && (
                      <p className="mt-1 text-[11px] text-red-500 dark:text-red-400">{st.err}</p>
                    )}
                    {st.msg && (
                      <p className="mt-1 text-[11px] text-green-600 dark:text-green-400">
                        {st.msg}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={st.saving || !config.saveActionId}
                    onClick={() => save(key, type, cur)}
                    className={`shrink-0 px-2 py-1 text-xs rounded disabled:opacity-40 ${akzent('knopfHell')}`}
                  >
                    {st.saving ? t('common.loading') : t('propertyGrid.save')}
                  </button>
                </div>
              );
            })}
          </fieldset>
        </div>
      ))}
    </div>
  );
}
