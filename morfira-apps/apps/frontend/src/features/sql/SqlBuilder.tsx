import { lazy, Suspense, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SqlQueryKind, SqlQueryModel, SqlJoinType } from '@morfira/zod-schemas';
import { buildSql } from './build-sql.js';
import QbeGrid from './QbeGrid.js';
import { switchKind } from './qbe-grid.js';
import { modelTables } from './sql-canvas-model.js';
import type { SqlBuilderDialect } from './dialect.js';
import type { SchemaIntrospection } from './use-schema.js';
import { columnsResolver, modelSchemaFor, tableSuggestions } from './sql-schema-scope.js';

interface Props {
  model: SqlQueryModel;
  onChange: (model: SqlQueryModel) => void;
  dialect: SqlBuilderDialect;
  schema?: SchemaIntrospection;
  /** Full-screen pop-up: the diagram pane grows with the window. */
  tall?: boolean;
  /** The chosen schema (ADR 0215): its tables without prefix, all others qualified. */
  defaultSchema?: string;
  /** Query type selectable — update · append · delete (only in the `write` step, ADR 0220). */
  actions?: boolean;
}

const KINDS: SqlQueryKind[] = ['select', 'update', 'insert', 'delete'];

// React Flow is heavy and only needed for the visual diagram pane — load it on demand (rule 28).
const SqlCanvas = lazy(() => import('./SqlCanvas.js'));

const JOIN_TYPES: SqlJoinType[] = ['inner', 'left', 'right', 'full', 'cross'];

/** Height of the diagram (movable split) — remembered per browser, convenience without obligation. */
const DIAGRAM_HEIGHT_KEY = 'morfira.sqlEditor.diagramHeight';
const MIN_DIAGRAM = 160;
const MAX_DIAGRAM = 900;

function readDiagramHeight(): number | null {
  try {
    const n = Number(localStorage.getItem(DIAGRAM_HEIGHT_KEY));
    return Number.isFinite(n) && n >= MIN_DIAGRAM ? Math.min(n, MAX_DIAGRAM) : null;
  } catch {
    return null; // No storage: default height.
  }
}

function storeDiagramHeight(px: number): void {
  try {
    localStorage.setItem(DIAGRAM_HEIGHT_KEY, String(Math.round(px)));
  } catch {
    // Without storage the height holds only until closing — the split still works.
  }
}

export const emptyQueryModel = (): SqlQueryModel => ({
  from: { table: '' },
  joins: [],
  columns: [],
  filters: [],
  groupBy: [],
  orderBy: [],
});

/**
 * Splits a `schema.table` form input into parts when the prefix is a known schema (cross-schema
 * sources); otherwise the whole value is the bare table name (single-schema, schema cleared). Keeps
 * the column/join qualifier dot-free — only the FROM/JOIN clause gets schema-qualified by `buildSql`.
 */
function splitTableInput(
  value: string,
  schemaNames: Set<string>
): { table: string; schema?: string } {
  const dot = value.indexOf('.');
  if (dot > 0) {
    const s = value.slice(0, dot);
    const t = value.slice(dot + 1);
    if (schemaNames.has(s) && t) return { table: t, schema: s };
  }
  return { table: value };
}

const inputCls =
  'px-2 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400';

/**
 * Visual multi-table SQL builder (joins, aggregates, filters, grouping, sorting). Generates
 * dialect-correct, read-only SQL via `buildSql` and shows a live preview. Table/column
 * suggestions come from the schema introspection (`schema`); fields stay freely editable, so that
 * qualifiers (`alias.col`), functions and tokens (`${page.elements.x.value}`) are possible.
 */
export default function SqlBuilder({
  model,
  onChange,
  dialect,
  schema,
  tall = false,
  defaultSchema,
  actions = false,
}: Props) {
  const { t } = useTranslation();
  const tablesListId = useId();
  const columnsListId = useId();
  const [showCanvas, setShowCanvas] = useState(true);
  const [diagramHeight, setDiagramHeight] = useState<number | null>(readDiagramHeight);
  const tableRefs = useMemo(() => modelTables(model).map((tb) => tb.ref), [model]);

  // Movable split diagram/grid: dragging changes the height of the diagram.
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const startY = e.clientY;
    const canvasEl = e.currentTarget.previousElementSibling as HTMLElement | null;
    const startH = canvasEl?.getBoundingClientRect().height ?? diagramHeight ?? 320;
    let last = startH;
    const move = (ev: PointerEvent) => {
      last = Math.min(MAX_DIAGRAM, Math.max(MIN_DIAGRAM, startH + ev.clientY - startY));
      setDiagramHeight(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      storeDiagramHeight(last);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const hasSchemaTables = (schema?.tables?.length ?? 0) > 0;

  const patch = (p: Partial<SqlQueryModel>) => onChange({ ...model, ...p });

  // Distinct schemas in the source — when >1 the table suggestions are qualified (`schema.table`).
  const schemaNames = useMemo(
    () => new Set((schema?.tables ?? []).map((tb) => tb.schema)),
    [schema]
  );
  // Tables of the chosen schema without prefix, foreign ones qualified (ADR 0215).
  const tableNames = useMemo(
    () => tableSuggestions(schema, defaultSchema),
    [schema, defaultSchema]
  );
  // A typed `schema.table` in the chosen schema loses its prefix — the search path resolves it.
  const splitInput = (value: string) => {
    const parsed = splitTableInput(value, schemaNames);
    const own = modelSchemaFor(parsed.schema, defaultSchema);
    return { table: parsed.table, ...(own ? { schema: own } : {}) };
  };
  const columnsOf = useMemo(() => columnsResolver(schema, defaultSchema), [schema, defaultSchema]);

  // Suggested qualified columns across FROM + JOIN tables (alias/table prefixed, schema-matched).
  const columnSuggestions = useMemo(() => {
    if (!schema) return [];
    const refs = [
      { table: model.from.table, alias: model.from.alias, schema: model.from.schema },
      ...model.joins.map((j) => ({ table: j.table, alias: j.alias, schema: j.schema })),
    ];
    const out: string[] = [];
    for (const ref of refs) {
      if (!ref.table) continue;
      const prefix = ref.alias || ref.table;
      for (const col of columnsOf(ref.schema, ref.table)) out.push(`${prefix}.${col}`);
    }
    return out;
  }, [schema, model.from, model.joins, columnsOf]);

  const kind: SqlQueryKind = model.kind ?? 'select';
  const singleTable = kind === 'update' || kind === 'delete';
  const into = model.into;
  const targetColumns = useMemo(
    () => (into?.table ? columnsOf(into.schema, into.table) : []),
    [into, columnsOf]
  );

  const preview = useMemo(() => {
    try {
      return model.from.table ? buildSql(model, dialect) : '';
    } catch {
      return '';
    }
  }, [model, dialect]);

  return (
    <div className="space-y-3 text-xs">
      {/* QUERY TYPE (ADR 0220): like Access — select, update, append, delete. */}
      {actions && (
        <div className="space-y-1.5" data-testid="sql-query-kind">
          <div role="radiogroup" aria-label={t('sql.kind.label')} className="flex flex-wrap gap-1">
            {KINDS.map((k) => {
              const blocked = (k === 'update' || k === 'delete') && model.joins.length > 0;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  disabled={blocked}
                  title={blocked ? t('sql.kind.singleTable') : t(`sql.kind.${k}Hint`)}
                  onClick={() => onChange(switchKind(model, k))}
                  className={`rounded px-2.5 py-1 text-xs transition-colors disabled:opacity-40 ${
                    kind === k
                      ? 'bg-blue-600 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300'
                  }`}
                >
                  {t(`sql.kind.${k}`)}
                </button>
              );
            })}
          </div>
          {kind === 'insert' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-gray-500 dark:text-gray-400">{t('sql.kind.appendTable')}</span>
              <input
                list={tablesListId}
                aria-label={t('sql.kind.appendTable')}
                className={`${inputCls} w-48`}
                value={into?.schema ? `${into.schema}.${into.table}` : (into?.table ?? '')}
                onChange={(e) => {
                  const parsed = splitInput(e.target.value);
                  onChange({
                    ...model,
                    into: {
                      ...(into ?? { columns: [] }),
                      table: parsed.table,
                      ...(parsed.schema ? { schema: parsed.schema } : { schema: undefined }),
                    },
                  });
                }}
              />
              <label className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
                <input
                  type="checkbox"
                  checked={into?.values === true}
                  onChange={(e) => {
                    const next = { ...(into ?? { table: '', columns: [] }) };
                    if (e.target.checked) next.values = true;
                    else delete next.values;
                    onChange({
                      ...model,
                      into: next,
                      ...(e.target.checked && next.table
                        ? {
                            from: {
                              table: next.table,
                              ...(next.schema ? { schema: next.schema } : {}),
                            },
                            joins: [],
                          }
                        : {}),
                    });
                  }}
                  className="h-3 w-3 accent-blue-600"
                />
                {t('sql.kind.values')}
              </label>
            </div>
          )}
          {singleTable && (
            <p className="text-gray-400 dark:text-gray-500">{t('sql.kind.targetHint')}</p>
          )}
        </div>
      )}

      {/* DIAGRAM PANE (MS-Access-style): drag tables, draw joins, pick columns visually. */}
      {hasSchemaTables && schema && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              {t('sql.canvas.title')}
            </span>
            <button
              type="button"
              onClick={() => setShowCanvas((v) => !v)}
              className="px-2 py-0.5 text-xs text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded transition-colors"
            >
              {showCanvas ? t('sql.canvas.hide') : t('sql.canvas.show')}
            </button>
          </div>
          {showCanvas && (
            <Suspense
              fallback={
                <div className="h-80 flex items-center justify-center border border-gray-200 dark:border-gray-700 rounded text-xs text-gray-400 dark:text-gray-500">
                  {t('sql.canvas.loading')}
                </div>
              }
            >
              <SqlCanvas
                model={model}
                onChange={onChange}
                schema={schema}
                tall={tall}
                supportsFullJoin={dialect.supportsFullJoin}
                {...(defaultSchema ? { defaultSchema } : {})}
                {...(diagramHeight ? { heightPx: diagramHeight } : {})}
              />
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label={t('sql.qbe.split')}
                title={t('sql.qbe.split')}
                onPointerDown={startResize}
                className="h-2 cursor-row-resize rounded bg-gray-100 hover:bg-blue-100 dark:bg-gray-800 dark:hover:bg-blue-900/40"
              />
            </Suspense>
          )}
        </div>
      )}

      <datalist id={tablesListId}>
        {tableNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <datalist id={columnsListId}>
        {columnSuggestions.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      {/* FROM */}
      <Section title={t('sql.builder.from')}>
        <div className="flex gap-2">
          <input
            list={tablesListId}
            className={`${inputCls} flex-1`}
            placeholder={t('sql.builder.tablePlaceholder')}
            value={
              model.from.schema ? `${model.from.schema}.${model.from.table}` : model.from.table
            }
            onChange={(e) => {
              const parsed = splitInput(e.target.value);
              patch({
                from: {
                  table: parsed.table,
                  ...(parsed.schema ? { schema: parsed.schema } : {}),
                  ...(model.from.alias ? { alias: model.from.alias } : {}),
                },
              });
            }}
          />
          <input
            className={`${inputCls} w-24`}
            placeholder={t('sql.builder.alias')}
            value={model.from.alias ?? ''}
            onChange={(e) =>
              patch({
                from: {
                  table: model.from.table,
                  ...(model.from.schema ? { schema: model.from.schema } : {}),
                  ...(e.target.value ? { alias: e.target.value } : {}),
                },
              })
            }
          />
        </div>
      </Section>

      {/* JOINS */}
      {!singleTable && (
        <Section
          title={t('sql.builder.joins')}
          onAdd={() =>
            patch({
              joins: [...model.joins, { type: 'inner', table: '', on: [{ left: '', right: '' }] }],
            })
          }
        >
          {model.joins.map((join, ji) => (
            <div
              key={ji}
              className="border border-gray-100 dark:border-gray-700 rounded p-2 space-y-1.5"
            >
              <div className="flex gap-2">
                <select
                  className={inputCls}
                  value={join.type}
                  onChange={(e) =>
                    patch({
                      joins: model.joins.map((j, x) => {
                        if (x !== ji) return j;
                        const type = e.target.value as SqlJoinType;
                        // CROSS becomes a join with a condition: empty row to fill in.
                        const on =
                          type !== 'cross' && j.on.length === 0 ? [{ left: '', right: '' }] : j.on;
                        return { ...j, type, on };
                      }),
                    })
                  }
                >
                  {JOIN_TYPES.filter(
                    (jt) => jt !== 'full' || dialect.supportsFullJoin || join.type === 'full'
                  ).map((jt) => (
                    <option key={jt} value={jt}>
                      {jt.toUpperCase()}
                    </option>
                  ))}
                </select>
                <input
                  list={tablesListId}
                  className={`${inputCls} flex-1`}
                  placeholder={t('sql.builder.tablePlaceholder')}
                  value={join.schema ? `${join.schema}.${join.table}` : join.table}
                  onChange={(e) => {
                    const parsed = splitInput(e.target.value);
                    patch({
                      joins: model.joins.map((j, x) =>
                        x === ji
                          ? {
                              ...j,
                              table: parsed.table,
                              ...(parsed.schema
                                ? { schema: parsed.schema }
                                : { schema: undefined }),
                            }
                          : j
                      ),
                    });
                  }}
                />
                <input
                  className={`${inputCls} w-20`}
                  placeholder={t('sql.builder.alias')}
                  value={join.alias ?? ''}
                  onChange={(e) =>
                    patch({
                      joins: model.joins.map((j, x) =>
                        x === ji
                          ? {
                              ...j,
                              ...(e.target.value
                                ? { alias: e.target.value }
                                : { alias: undefined }),
                            }
                          : j
                      ),
                    })
                  }
                />
                <RemoveBtn
                  onClick={() => patch({ joins: model.joins.filter((_, x) => x !== ji) })}
                />
              </div>
              {join.type !== 'cross' &&
                join.on.map((cond, ci) => (
                  <div key={ci} className="flex items-center gap-2 pl-2">
                    <span className="text-gray-400 dark:text-gray-500">{t('sql.builder.on')}</span>
                    <input
                      list={columnsListId}
                      className={`${inputCls} flex-1`}
                      placeholder="a.id"
                      value={cond.left}
                      onChange={(e) =>
                        patch({
                          joins: model.joins.map((j, x) =>
                            x === ji
                              ? {
                                  ...j,
                                  on: j.on.map((c, y) =>
                                    y === ci ? { ...c, left: e.target.value } : c
                                  ),
                                }
                              : j
                          ),
                        })
                      }
                    />
                    <span className="text-gray-400 dark:text-gray-500">=</span>
                    <input
                      list={columnsListId}
                      className={`${inputCls} flex-1`}
                      placeholder="b.a_id"
                      value={cond.right}
                      onChange={(e) =>
                        patch({
                          joins: model.joins.map((j, x) =>
                            x === ji
                              ? {
                                  ...j,
                                  on: j.on.map((c, y) =>
                                    y === ci ? { ...c, right: e.target.value } : c
                                  ),
                                }
                              : j
                          ),
                        })
                      }
                    />
                  </div>
                ))}
            </div>
          ))}
        </Section>
      )}

      {/* QBE GRID (ADR 0208): fields, functions, sort, show, criteria, or. */}
      <Section title={t('sql.qbe.title')} hint={t('sql.qbe.hint')}>
        <QbeGrid
          model={model}
          onChange={onChange}
          tableRefs={tableRefs}
          columnsListId={columnsListId}
          supportsIlike={dialect.supportsIlike}
          targetColumns={targetColumns}
        />
      </Section>

      {/* PREVIEW */}
      <div>
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
          {t('sql.builder.preview')}
        </span>
        <pre className="mt-1 p-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded text-xs font-mono text-gray-700 dark:text-gray-200 whitespace-pre-wrap">
          {preview || t('sql.builder.previewEmpty')}
        </pre>
      </div>
    </div>
  );
}

function Section({
  title,
  hint,
  onAdd,
  children,
}: {
  title: string;
  hint?: string;
  onAdd?: () => void;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
          {title}
        </span>
        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="px-2 py-0.5 text-xs text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded transition-colors"
          >
            + {t('sql.builder.add')}
          </button>
        )}
      </div>
      {hint && <p className="text-xs text-gray-400 dark:text-gray-500">{hint}</p>}
      {children}
    </div>
  );
}

function RemoveBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="px-2 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
      aria-label="remove"
    >
      ×
    </button>
  );
}
