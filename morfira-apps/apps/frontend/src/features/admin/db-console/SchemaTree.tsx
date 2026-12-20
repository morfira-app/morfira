import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SchemaIntrospection } from '../../sql/use-schema.js';
import { DND_SQL_TABLE_MIME, encodeTableDnd } from '../../sql/sql-canvas-model.js';
import { columnKey, fkTargets, groupBySchema } from './schema-tree-model.js';

interface Props {
  schema: SchemaIntrospection | undefined;
  isLoading: boolean;
  /** Inserts a table/column name into the editor. */
  onInsert: (identifier: string) => void;
}

/** Disclosure-triangle button shared by the schema/table rows. */
function Toggle({ isOpen, onClick }: { isOpen: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={isOpen}
      className="flex h-5 w-4 shrink-0 items-center justify-center text-content-faint hover:text-content-muted"
    >
      <span className={`transition-transform ${isOpen ? 'rotate-90' : ''}`}>▸</span>
    </button>
  );
}

/**
 * Browse tree of the target source, **grouped by schema**: schema → tables → columns, every level
 * expandable. A click on a table name inserts it **schema-qualified** (`schema.tabelle`)
 * into the SQL editor — the platform DB has several schemas (`app`/`core`/`public`) that an
 * unqualified name does not hit. Columns are inserted unqualified. Views (saved
 * queries, ADR 0219) come after the tables and carry a label; a column with a
 * foreign key shows where it points. Purely presentational — the data comes from
 * `useDbConsoleSchema`, the introspection has always delivered views and foreign keys too.
 */
export default function SchemaTree({ schema, isLoading, onInsert }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));

  if (isLoading) {
    return <p className="p-2 text-xs text-content-faint">{t('common.loading')}</p>;
  }
  const tables = schema?.tables ?? [];
  if (tables.length === 0) {
    return <p className="p-2 text-xs text-content-faint">{t('dbConsole.noSchema')}</p>;
  }

  const bySchema = groupBySchema(tables);
  const fkTarget = fkTargets(schema?.foreignKeys);

  return (
    <ul className="text-xs">
      {[...bySchema.entries()].map(([schemaName, schemaTables]) => {
        const schemaKey = `schema:${schemaName}`;
        const schemaOpen = open[schemaKey] ?? true;
        return (
          <li key={schemaKey}>
            <div className="flex items-center gap-1">
              <Toggle isOpen={schemaOpen} onClick={() => toggle(schemaKey)} />
              <span className="px-1 py-0.5 font-semibold text-content-subtle uppercase tracking-wide">
                {schemaName}
              </span>
            </div>
            {schemaOpen && (
              <ul className="ml-5 border-l border-edge pl-2">
                {schemaTables.map((tbl) => {
                  const tableKey = `${tbl.schema}.${tbl.name}`;
                  const tableOpen = open[tableKey] ?? false;
                  return (
                    <li key={tableKey}>
                      <div className="flex items-center gap-1">
                        <Toggle isOpen={tableOpen} onClick={() => toggle(tableKey)} />
                        <button
                          type="button"
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData(
                              DND_SQL_TABLE_MIME,
                              encodeTableDnd({ table: tbl.name, schema: tbl.schema })
                            );
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          onClick={() => onInsert(tableKey)}
                          title={t('dbConsole.insertOrDrag')}
                          className="cursor-grab truncate rounded px-1 py-0.5 font-medium text-content-strong hover:bg-surface-muted active:cursor-grabbing"
                        >
                          {tbl.name}
                        </button>
                        {tbl.kind === 'view' && (
                          <span
                            data-testid="schema-tree-view-badge"
                            title={t('dbConsole.viewHint')}
                            className="shrink-0 rounded bg-surface-muted px-1 text-[10px] text-content-muted"
                          >
                            {t('dbConsole.viewBadge')}
                          </span>
                        )}
                      </div>
                      {tableOpen && (
                        <ul className="ml-5 border-l border-edge pl-2">
                          {tbl.columns.map((col) => {
                            const target = fkTarget.get(columnKey(tbl.schema, tbl.name, col.name));
                            return (
                              <li key={col.name}>
                                <button
                                  type="button"
                                  onClick={() => onInsert(col.name)}
                                  title={t('dbConsole.insertName')}
                                  className="flex w-full items-baseline gap-2 truncate rounded px-1 py-0.5 text-left text-content-muted hover:bg-surface-muted"
                                >
                                  <span className="truncate">{col.name}</span>
                                  <span className="shrink-0 text-content-faint">
                                    {col.dataType}
                                  </span>
                                  {target && (
                                    <span
                                      data-testid="schema-tree-fk"
                                      title={t('dbConsole.fkHint', { target })}
                                      className="truncate text-content-faint"
                                    >
                                      → {target}
                                    </span>
                                  )}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
