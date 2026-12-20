import { useTranslation } from 'react-i18next';
import type { RowFormatRule } from '../../elements/table/row-format.js';
import RuleListEditor from './RuleListEditor.js';
import ColumnEditFields from './ColumnEditFields.js';
import ColumnFieldSelect from './ColumnFieldSelect.js';
import { INPUT_CLS, Labeled } from './action-fields.js';
import type { ColumnDraft, ColumnKey } from './column-draft.js';
import type { DataSourceField } from './use-data-source-fields.js';
import { useAppJsFunctions } from './use-table-config.js';
import PairsParamInput from './PairsParamInput.js';

/**
 * The form of **one** column — expanded below its row in the column editor.
 *
 * Separated from the list (`TableColumnsEditor`) because the two answer different questions: the
 * list orders and adds columns, this form describes a single one. Together in one
 * file the column editor was the biggest chunk of the page builder.
 */
type ParamKind = 'text' | 'number' | 'csv' | 'boolean' | 'pairs';

/** Editable params per formatter type — extending a formatter = one entry here. */
const FORMATTER_PARAMS: Record<string, { key: string; kind: ParamKind }[]> = {
  money: [
    { key: 'currency', kind: 'text' },
    { key: 'precision', kind: 'number' },
  ],
  // `number` and `percent` set the derivation from the data model (ADR 0477) — without an entry here
  // the selection would not show a set `number` at all. `suffixField`: unit per row (G9).
  number: [
    { key: 'precision', kind: 'number' },
    { key: 'suffix', kind: 'text' },
    { key: 'suffixField', kind: 'text' },
  ],
  // `factor` deliberately not as a checkmark: without a setting `true` applies, an empty checkmark would say the opposite.
  percent: [{ key: 'precision', kind: 'number' }],
  datetime: [
    { key: 'dateStyle', kind: 'text' },
    { key: 'timeStyle', kind: 'text' },
    { key: 'invalidPlaceholder', kind: 'text' },
  ],
  tickCross: [{ key: 'allowEmpty', kind: 'boolean' }],
  badge: [
    { key: 'labels', kind: 'pairs' },
    { key: 'colors', kind: 'pairs' },
  ],
  highlight: [{ key: 'termsField', kind: 'text' }],
  link: [
    { key: 'urlField', kind: 'text' },
    { key: 'labelField', kind: 'text' },
    { key: 'target', kind: 'text' },
  ],
  traffic: [
    { key: 'green', kind: 'csv' },
    { key: 'yellow', kind: 'csv' },
    { key: 'red', kind: 'csv' },
  ],
  progress: [
    { key: 'min', kind: 'number' },
    { key: 'max', kind: 'number' },
    { key: 'color', kind: 'text' },
    { key: 'legend', kind: 'text' },
  ],
  star: [{ key: 'stars', kind: 'number' }],
  image: [
    { key: 'width', kind: 'number' },
    { key: 'height', kind: 'number' },
    { key: 'urlPrefix', kind: 'text' },
    { key: 'alt', kind: 'text' },
  ],
  color: [],
  rownum: [],
  downloadLink: [
    { key: 'urlTemplate', kind: 'text' },
    { key: 'labelTemplate', kind: 'text' },
    { key: 'icon', kind: 'text' },
    { key: 'target', kind: 'text' },
  ],
};

const FORMATTER_TYPES = Object.keys(FORMATTER_PARAMS);
const FILTER_TYPES = [
  'text',
  'select',
  'multiselect',
  'boolean',
  'number',
  'date',
  'datetime',
  'time',
];
/** Filter types with a selection list — only they show value list, source and "durchsuchbar" (searchable). */
const OPTION_FILTER_TYPES = ['select', 'multiselect'];
const FOOTER_KINDS = ['sum', 'avg', 'min', 'max', 'count'];
const COMPUTED_OPS = ['add', 'subtract', 'multiply', 'divide', 'percent', 'concat', 'function'];

export default function ColumnDetail({
  column,
  fields,
  fieldsLoading,
  onPatch,
}: {
  column: ColumnDraft;
  fields: DataSourceField[];
  fieldsLoading: boolean;
  onPatch: (patch: Partial<ColumnDraft>, remove?: ColumnKey[]) => void;
}) {
  const { t } = useTranslation();
  const formatterParams = FORMATTER_PARAMS[column.formatter?.type ?? ''] ?? [];

  /**
   * Set one field of the filter source. If the last one is cleared, `optionsSource` disappears entirely —
   * an empty stub in the config would be a half-specification that delivers nothing at runtime.
   */
  const setFilterOptionsSource = (key: 'ref' | 'valueField' | 'labelField', value: string) => {
    const source = { ...(column.filter?.optionsSource ?? {}) };
    if (value === '') delete source[key];
    else source[key] = value;
    const empty = Object.keys(source).length === 0;
    onPatch({
      filter: {
        type: 'select',
        ...(column.filter?.options ? { options: column.filter.options } : {}),
        ...(column.filter?.searchable ? { searchable: true } : {}),
        ...(empty ? {} : { optionsSource: source }),
      },
    });
  };

  const patchFormatterParam = (key: string, kind: ParamKind, raw: string | boolean) => {
    const params = { ...(column.formatter?.params ?? {}) };
    if (raw === '' || raw === undefined) {
      delete params[key];
    } else if (kind === 'number') {
      const n = Number(raw);
      if (Number.isNaN(n)) delete params[key];
      else params[key] = n;
    } else if (kind === 'csv') {
      params[key] = String(raw)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      params[key] = raw;
    }
    onPatch({ formatter: { type: column.formatter?.type ?? '', params } });
  };

  const paramValue = (key: string, kind: ParamKind): string | boolean => {
    const v = column.formatter?.params?.[key];
    if (kind === 'boolean') return Boolean(v);
    if (kind === 'csv') return Array.isArray(v) ? v.join(', ') : '';
    return v === undefined || v === null ? '' : String(v);
  };

  return (
    <div className="border-t border-gray-100 dark:border-gray-700 px-2 py-2 space-y-2">
      <Grid2>
        <Labeled label={t('columnsEditor.field')}>
          <ColumnFieldSelect
            value={column.field}
            fields={fields}
            isLoading={fieldsLoading}
            onChange={(field) => {
              // A title that nobody set themselves follows the field — also for the free text
              // "Anderes Feld …" (other field; acceptance: such columns stood there without a header).
              const titelVon = (f: string) => fields.find((x) => x.name === f)?.label || f;
              const automatisch =
                !column.title ||
                column.title === column.field ||
                column.title === titelVon(column.field);
              onPatch(automatisch && field ? { field, title: titelVon(field) } : { field });
            }}
          />
        </Labeled>
        <Labeled label={t('columnsEditor.title')}>
          <input
            value={column.title ?? ''}
            onChange={(e) => onPatch({ title: e.target.value })}
            className={INPUT_CLS}
          />
        </Labeled>
        <Labeled label={t('columnsEditor.description')}>
          {/* A heading has to be short and therefore cannot explain what it means —
              "Warn %" does not say what the share refers to. The tooltip on the header does. */}
          <input
            value={column.description ?? ''}
            onChange={(e) =>
              e.target.value === ''
                ? onPatch({}, ['description'])
                : onPatch({ description: e.target.value })
            }
            placeholder={t('columnsEditor.descriptionPlaceholder')}
            className={INPUT_CLS}
          />
        </Labeled>
        <Labeled label={t('columnsEditor.width')}>
          <input
            type="number"
            value={column.width ?? ''}
            onChange={(e) =>
              e.target.value === ''
                ? onPatch({}, ['width'])
                : onPatch({ width: Number(e.target.value) })
            }
            className={INPUT_CLS}
          />
        </Labeled>
        <Labeled label={t('columnsEditor.align')}>
          <select
            value={column.align ?? 'left'}
            onChange={(e) => onPatch({ align: e.target.value as 'left' | 'right' | 'center' })}
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            <option value="left">{t('columnsEditor.alignLeft')}</option>
            <option value="center">{t('columnsEditor.alignCenter')}</option>
            <option value="right">{t('columnsEditor.alignRight')}</option>
          </select>
        </Labeled>
        <Labeled label={t('columnsEditor.frozen')}>
          <select
            value={column.frozen ?? ''}
            onChange={(e) =>
              e.target.value === ''
                ? onPatch({}, ['frozen'])
                : onPatch({ frozen: e.target.value as 'left' | 'right' })
            }
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            <option value="">{t('columnsEditor.frozenNone')}</option>
            <option value="left">{t('columnsEditor.frozenLeft')}</option>
            <option value="right">{t('columnsEditor.frozenRight')}</option>
          </select>
        </Labeled>
        <Labeled label={t('columnsEditor.responsivePriority')}>
          <input
            type="number"
            value={column.responsivePriority ?? ''}
            onChange={(e) =>
              e.target.value === ''
                ? onPatch({}, ['responsivePriority'])
                : onPatch({ responsivePriority: Number(e.target.value) })
            }
            placeholder={t('columnsEditor.responsivePriorityHint')}
            className={INPUT_CLS}
          />
        </Labeled>
      </Grid2>

      <div className="flex flex-wrap gap-3">
        <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
          <input
            type="checkbox"
            checked={column.visible !== false}
            onChange={(e) => onPatch({ visible: e.target.checked ? true : false })}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
          />
          {t('columnsEditor.visible')}
        </label>
        <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
          <input
            type="checkbox"
            checked={column.sortable !== false}
            onChange={(e) => onPatch({ sortable: e.target.checked ? true : false })}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
          />
          {t('columnsEditor.sortable')}
        </label>
        {/* Right next to "Sortierbar" (sortable): both are capabilities of the column in the running page.
            The defaults for it are in the "Bearbeiten" (edit) section at the end of the column. */}
        <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
          <input
            type="checkbox"
            checked={column.edit?.editable === true}
            // Switching off remembers the decision (`editable: false`) along with the defaults instead of
            // deleting them: "Spalten lesen" (read columns) would otherwise add on the next click what was deselected here,
            // and switching it on again would find the defaults again (ADR 0200).
            onChange={(e) => onPatch({ edit: { ...column.edit, editable: e.target.checked } })}
            className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
          />
          {t('columnsEditor.editable')}
        </label>
      </div>

      <Grid2>
        <Labeled label={t('columnsEditor.filter')}>
          <select
            value={column.filter?.type ?? ''}
            onChange={(e) =>
              e.target.value === ''
                ? onPatch({}, ['filter'])
                : onPatch({ filter: { ...column.filter, type: e.target.value } })
            }
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            <option value="">—</option>
            {FILTER_TYPES.map((ft) => (
              <option key={ft} value={ft}>
                {t(`columnsEditor.filterType.${ft}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label={t('columnsEditor.headerAggregate')}>
          <select
            value={column.headerAggregate ?? ''}
            onChange={(e) =>
              e.target.value === ''
                ? onPatch({}, ['headerAggregate'])
                : onPatch({ headerAggregate: e.target.value })
            }
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            <option value="">—</option>
            {FOOTER_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`columnsEditor.footerKind.${k}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label={t('columnsEditor.footer')}>
          <select
            value={column.footer ?? ''}
            onChange={(e) =>
              e.target.value === '' ? onPatch({}, ['footer']) : onPatch({ footer: e.target.value })
            }
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            <option value="">—</option>
            {FOOTER_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`columnsEditor.footerKind.${k}`)}
              </option>
            ))}
          </select>
        </Labeled>
      </Grid2>

      {column.filter && OPTION_FILTER_TYPES.includes(column.filter.type) && (
        <>
          <Labeled label={t('columnsEditor.filterOptions')}>
            <input
              value={(column.filter.options ?? []).join(', ')}
              onChange={(e) => {
                const options = e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                onPatch({
                  filter: {
                    type: 'select',
                    ...(options.length ? { options } : {}),
                    ...(column.filter?.searchable ? { searchable: true } : {}),
                    ...(column.filter?.optionsSource
                      ? { optionsSource: column.filter.optionsSource }
                      : {}),
                  },
                });
              }}
              placeholder={t('columnsEditor.filterOptionsPlaceholder')}
              className={INPUT_CLS}
            />
          </Labeled>
          <label className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={column.filter?.searchable === true}
              onChange={(e) =>
                onPatch({
                  filter: {
                    type: 'select',
                    ...(column.filter?.options ? { options: column.filter.options } : {}),
                    ...(e.target.checked ? { searchable: true } : {}),
                    ...(column.filter?.optionsSource
                      ? { optionsSource: column.filter.optionsSource }
                      : {}),
                  },
                })
              }
              className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
            />
            {t('columnsEditor.filterSearchable')}
          </label>
          {/* The same path as for the option values of an input field: the values come from a
              different element of the page. Needed wherever the value pool is maintained and
              should not be typed out in the editor — and in server-side operation the only
              way to complete values (from the data only the current page would come). */}
          <p className="text-[10px] text-gray-400 dark:text-gray-500">
            {t('columnsEditor.filterOptionsSourceHint')}
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <Labeled label={t('columnsEditor.editOptionsSourceRef')}>
              <input
                value={column.filter.optionsSource?.ref ?? ''}
                onChange={(e) => setFilterOptionsSource('ref', e.target.value)}
                className={INPUT_CLS}
              />
            </Labeled>
            <Labeled label={t('columnsEditor.editOptionsSourceValue')}>
              <input
                value={column.filter.optionsSource?.valueField ?? ''}
                onChange={(e) => setFilterOptionsSource('valueField', e.target.value)}
                className={INPUT_CLS}
              />
            </Labeled>
            <Labeled label={t('columnsEditor.editOptionsSourceLabel')}>
              <input
                value={column.filter.optionsSource?.labelField ?? ''}
                onChange={(e) => setFilterOptionsSource('labelField', e.target.value)}
                className={INPUT_CLS}
              />
            </Labeled>
          </div>
        </>
      )}

      <Labeled label={t('columnsEditor.formatter')}>
        <select
          value={column.formatter?.type ?? ''}
          onChange={(e) =>
            e.target.value === ''
              ? onPatch({}, ['formatter'])
              : onPatch({ formatter: { type: e.target.value } })
          }
          className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
        >
          <option value="">—</option>
          {FORMATTER_TYPES.map((ft) => (
            <option key={ft} value={ft}>
              {ft}
            </option>
          ))}
        </select>
      </Labeled>

      {formatterParams.length > 0 && (
        <Grid2>
          {formatterParams.map(({ key, kind }) =>
            kind === 'pairs' ? (
              <PairsParamInput
                key={key}
                label={t(`columnsEditor.param.${key}`, { defaultValue: key })}
                hint={t(`columnsEditor.paramHint.${key}`, { defaultValue: '' })}
                placeholder={t('columnsEditor.pairsBeispiel')}
                value={column.formatter?.params?.[key]}
                onCommit={(pairs) => {
                  const params = { ...(column.formatter?.params ?? {}) };
                  if (Object.keys(pairs).length === 0) delete params[key];
                  else params[key] = pairs;
                  onPatch({ formatter: { type: column.formatter?.type ?? '', params } });
                }}
              />
            ) : kind === 'boolean' ? (
              <label
                key={key}
                className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={paramValue(key, kind) === true}
                  onChange={(e) => patchFormatterParam(key, kind, e.target.checked)}
                  className="rounded border-gray-300 dark:border-gray-600 text-blue-600 dark:text-blue-400"
                />
                {t(`columnsEditor.param.${key}`, { defaultValue: key })}
              </label>
            ) : (
              <Labeled key={key} label={t(`columnsEditor.param.${key}`, { defaultValue: key })}>
                <input
                  type={kind === 'number' ? 'number' : 'text'}
                  value={String(paramValue(key, kind))}
                  onChange={(e) => patchFormatterParam(key, kind, e.target.value)}
                  title={t(`columnsEditor.paramHint.${key}`, { defaultValue: '' }) || undefined}
                  className={INPUT_CLS}
                />
              </Labeled>
            )
          )}
        </Grid2>
      )}

      <Labeled label={t('columnsEditor.computed')}>
        <select
          value={column.computed?.op ?? ''}
          onChange={(e) =>
            e.target.value === ''
              ? onPatch({}, ['computed'])
              : onPatch({ computed: { fields: [], ...column.computed, op: e.target.value } })
          }
          className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
        >
          <option value="">—</option>
          {COMPUTED_OPS.map((op) => (
            <option key={op} value={op}>
              {t(`columnsEditor.computedOp.${op}`)}
            </option>
          ))}
        </select>
      </Labeled>

      {/* A rule needs no operand list: it gets the whole row. Showing both fields
          would invite filling one of them in vain. */}
      {column.computed?.op && column.computed.op !== 'function' && (
        <Labeled label={t('columnsEditor.computedFields')}>
          <input
            value={(column.computed.fields ?? []).join(', ')}
            onChange={(e) =>
              onPatch({
                computed: {
                  ...column.computed!,
                  fields: e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                },
              })
            }
            placeholder={t('columnsEditor.computedFieldsPlaceholder')}
            className={INPUT_CLS}
          />
        </Labeled>
      )}

      {column.computed?.op === 'function' && (
        <ComputedFunctionSelect
          value={column.computed.fn ?? ''}
          onChange={(fn) =>
            onPatch({ computed: { ...column.computed!, op: 'function', ...(fn ? { fn } : {}) } })
          }
        />
      )}

      <Labeled label={t('columnsEditor.cellFormat')}>
        <RuleListEditor
          value={column.cellFormat}
          onChange={(v) =>
            v === undefined
              ? onPatch({}, ['cellFormat'])
              : onPatch({ cellFormat: v as RowFormatRule[] })
          }
        />
      </Labeled>

      {column.edit?.editable && (
        <ColumnEditFields
          field={column.field}
          edit={column.edit}
          onChange={(edit) => onPatch({ edit })}
        />
      )}
    </div>
  );
}

function Grid2({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-1.5">{children}</div>;
}

/**
 * Selection of the stored calculation rule for a function column (ADR 0073). The rule
 * is **not written here** but created, tested and released under "Bausteine → Rechenvorschriften" (building blocks →
 * calculation rules) — the column editor only refers to it. This very separation is the
 * reason the function may exist at all (audit finding S-01).
 *
 * If none has been created yet, the editor says so instead of showing an empty selection: an empty
 * dropdown leaves open whether something is missing or something is broken.
 */
function ComputedFunctionSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (fn: string) => void;
}) {
  const { t } = useTranslation();
  const { functions, isLoading } = useAppJsFunctions();
  // A chosen but no longer existing rule stays visible — otherwise a broken link
  // would vanish without a trace on the next save.
  const unknown = value !== '' && !functions.some((f) => f.name === value);

  return (
    <Labeled label={t('columnsEditor.computedFunction')}>
      {!isLoading && functions.length === 0 && !unknown ? (
        <p className="text-[11px] text-amber-600 dark:text-amber-400">
          {t('columnsEditor.computedFunctionNone')}
        </p>
      ) : (
        <>
          <select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={`${INPUT_CLS} bg-white dark:bg-gray-800`}
          >
            <option value="">—</option>
            {unknown && (
              <option value={value}>
                {t('columnsEditor.computedFunctionUnknown', { name: value })}
              </option>
            )}
            {functions.map((f) => (
              <option key={f.name} value={f.name}>
                {f.description ? `${f.name} — ${f.description}` : f.name}
              </option>
            ))}
          </select>
          <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
            {t('columnsEditor.computedFunctionHint')}
          </p>
        </>
      )}
    </Labeled>
  );
}
