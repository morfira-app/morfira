import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, Database, Globe, Table2, Terminal, View } from 'lucide-react';

import { dialectOf } from '../../sql/dialect.js';
import type { DbConnectorSource } from '../db-console/use-db-console.js';
import {
  objectKey,
  type DbObject,
  type ForeignSection,
  type SnapshotInfo,
} from './database-model.js';
import { useConnectorIntrospection } from './use-database.js';

interface Props {
  appId: number;
  dbSchema: string;
  tables: Array<{ collection: string; count: number }>;
  queries: Array<{ name: string; aktiv: boolean }>;
  foreign: ForeignSection[];
  /** External sources of the app (own + shared global ones); `undefined` = console switched off. */
  externals: DbConnectorSource[] | undefined;
  /** Trash: snapshots before data loss (ADR 0232). */
  snapshots: SnapshotInfo[];
  selectedKey: string | null;
  onSelect: (o: DbObject) => void;
}

/**
 * Left side of the “Datenbank” (database) workspace: what this app has in the way of data and may see — its own
 * schema (tables, queries), the foreign schemas shared with it and its external sources. The
 * structure follows the boundary from ADR 0216: what is at the top belongs to the app and can be changed;
 * everything below it is only read.
 */
export default function DatabaseTree({
  appId,
  dbSchema,
  tables,
  queries,
  foreign,
  externals,
  snapshots,
  selectedKey,
  onSelect,
}: Props) {
  const { t } = useTranslation();
  return (
    <nav className="space-y-3 text-sm" data-testid="database-tree">
      <Section title={t('database.ownSchema', { schema: dbSchema })}>
        <Group label={t('database.groupTables')} empty={t('records.noCollections')}>
          {tables.map((tbl) => (
            <Leaf
              key={tbl.collection}
              icon={<Table2 className="h-3.5 w-3.5" />}
              label={tbl.collection}
              hint={String(tbl.count)}
              object={{ kind: 'table', name: tbl.collection, count: tbl.count }}
              selectedKey={selectedKey}
              onSelect={onSelect}
            />
          ))}
        </Group>
        <Group label={t('database.groupQueries')} empty={t('savedQueries.empty')}>
          {queries.map((q) => (
            <Leaf
              key={q.name}
              icon={<View className="h-3.5 w-3.5" />}
              label={q.name}
              {...(q.aktiv ? {} : { hint: t('database.inactive') })}
              object={{ kind: 'query', name: q.name, aktiv: q.aktiv }}
              selectedKey={selectedKey}
              onSelect={onSelect}
            />
          ))}
        </Group>
      </Section>

      <Section title={t('database.foreignSection')}>
        {foreign.length === 0 ? (
          <p className="px-1 text-xs text-content-faint">{t('database.foreignNone')}</p>
        ) : (
          foreign.map((sec) => (
            <Group
              key={sec.schema}
              label={`${sec.appName ?? sec.schema} · ${
                sec.recht === 'schreiben' ? t('database.rightWrite') : t('database.rightRead')
              }`}
              empty={t('database.noTables')}
            >
              {sec.tables.map((tbl) => (
                <Leaf
                  key={tbl.name}
                  icon={
                    tbl.kind === 'view' ? (
                      <View className="h-3.5 w-3.5" />
                    ) : (
                      <Table2 className="h-3.5 w-3.5" />
                    )
                  }
                  label={tbl.name}
                  object={{
                    kind: 'foreign',
                    schema: sec.schema,
                    name: tbl.name,
                    appName: sec.appName,
                    recht: sec.recht,
                    isView: tbl.kind === 'view',
                  }}
                  selectedKey={selectedKey}
                  onSelect={onSelect}
                />
              ))}
            </Group>
          ))
        )}
      </Section>

      {externals !== undefined && (
        <Section title={t('database.externalSection')}>
          {externals.length === 0 ? (
            <p className="px-1 text-xs text-content-faint">{t('database.externalNone')}</p>
          ) : (
            externals.map((c) => (
              <ExternalSource
                key={c.connectorId}
                appId={appId}
                source={c}
                selectedKey={selectedKey}
                onSelect={onSelect}
              />
            ))
          )}
        </Section>
      )}

      <Section title={t('database.trashSection')}>
        {snapshots.length === 0 ? (
          <p className="px-1 text-xs text-content-faint">{t('database.trashNone')}</p>
        ) : (
          <ul>
            {snapshots.map((s) => (
              <Leaf
                key={s.id}
                icon={<Archive className="h-3.5 w-3.5" />}
                label={s.collection}
                hint={t(`database.snapshotReasonShort.${s.reason}`)}
                object={{ kind: 'snapshot', ...s }}
                selectedKey={selectedKey}
                onSelect={onSelect}
              />
            ))}
          </ul>
        )}
      </Section>

      {externals !== undefined && (
        <button
          type="button"
          onClick={() => onSelect({ kind: 'console' })}
          data-testid="database-open-console"
          className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left ${
            selectedKey === 'console'
              ? 'bg-blue-50 text-content dark:bg-blue-900/20'
              : 'text-content-muted hover:bg-surface-muted'
          }`}
        >
          <Terminal className="h-3.5 w-3.5" />
          {t('database.console')}
        </button>
      )}
    </nav>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-content-subtle">
        {title}
      </h3>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

function Group({
  label,
  empty,
  children,
}: {
  label: string;
  empty: string;
  children: ReactNode[];
}) {
  const [open, setOpen] = useState(true);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-1 px-1 text-xs font-medium text-content-muted hover:text-content"
      >
        <span className={`transition-transform ${open ? 'rotate-90' : ''}`}>▸</span>
        {label}
      </button>
      {open && (
        <ul className="ml-3 border-l border-edge pl-1">
          {children.length === 0 ? (
            <li className="px-2 py-0.5 text-xs text-content-faint">{empty}</li>
          ) : (
            children
          )}
        </ul>
      )}
    </div>
  );
}

function Leaf({
  icon,
  label,
  hint,
  object,
  selectedKey,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  object: DbObject;
  selectedKey: string | null;
  onSelect: (o: DbObject) => void;
}) {
  const key = objectKey(object);
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(object)}
        data-testid={`database-node-${key}`}
        aria-current={selectedKey === key ? 'true' : undefined}
        className={`flex w-full items-center gap-1.5 rounded px-2 py-0.5 text-left ${
          selectedKey === key
            ? 'bg-blue-50 text-content dark:bg-blue-900/20'
            : 'text-content-muted hover:bg-surface-muted'
        }`}
      >
        <span className="shrink-0 text-content-faint">{icon}</span>
        <span className="truncate font-mono">{label}</span>
        {hint && <span className="ml-auto shrink-0 text-xs text-content-faint">{hint}</span>}
      </button>
    </li>
  );
}

/** An external source — its tables are only loaded by expanding it (an introspection takes time). */
function ExternalSource({
  appId,
  source,
  selectedKey,
  onSelect,
}: {
  appId: number;
  source: DbConnectorSource;
  selectedKey: string | null;
  onSelect: (o: DbObject) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const schema = useConnectorIntrospection(appId, source.connectorId, open);
  const dialect = dialectOf({
    type: source.type,
    config: source.dialect ? { dialect: source.dialect } : null,
  });
  const tables = schema.data?.tables ?? [];
  const schemas = new Set(tables.map((tbl) => tbl.schema));
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-1 px-1 text-xs font-medium text-content-muted hover:text-content"
      >
        <span className={`transition-transform ${open ? 'rotate-90' : ''}`}>▸</span>
        {source.appId === null ? (
          <Globe className="h-3.5 w-3.5" />
        ) : (
          <Database className="h-3.5 w-3.5" />
        )}
        <span className="truncate">
          {source.name} ({source.type})
        </span>
      </button>
      {open && (
        <ul className="ml-3 border-l border-edge pl-1">
          {schema.isLoading && (
            <li className="px-2 py-0.5 text-xs text-content-faint">{t('common.loading')}</li>
          )}
          {schema.isError && (
            <li className="px-2 py-0.5 text-xs text-red-600 dark:text-red-400">
              {t('database.externalError')}
            </li>
          )}
          {!schema.isLoading && !schema.isError && tables.length === 0 && (
            <li className="px-2 py-0.5 text-xs text-content-faint">{t('database.noTables')}</li>
          )}
          {tables.map((tbl) => (
            <Leaf
              key={`${tbl.schema}.${tbl.name}`}
              icon={
                tbl.kind === 'view' ? (
                  <View className="h-3.5 w-3.5" />
                ) : (
                  <Table2 className="h-3.5 w-3.5" />
                )
              }
              // Only with several schemas with a prefix — otherwise it is noise.
              label={schemas.size > 1 ? `${tbl.schema}.${tbl.name}` : tbl.name}
              object={{
                kind: 'external',
                connectorId: source.connectorId,
                connectorName: source.name,
                ...(dialect ? { dialect } : {}),
                schema: tbl.schema,
                name: tbl.name,
                isView: tbl.kind === 'view',
              }}
              selectedKey={selectedKey}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
