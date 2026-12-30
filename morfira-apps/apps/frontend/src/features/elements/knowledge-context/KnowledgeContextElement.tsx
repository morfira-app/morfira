import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api } from '../../../lib/api-client.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useAkzent } from '../akzent.js';
import i18n from 'i18next';

interface KnowledgeContextConfig {
  title?: string;
  collection?: string;
  field?: string;
  /** Token for the record (e.g. `${params.id}`); falls back to the first row of the data source. */
  recordKey?: string;
  allowCreate?: boolean;
  notePage?: string;
}

type Level = 'record' | 'field' | 'table';

interface ContextNote {
  id: string;
  title: string;
  folder: string | null;
  level: Level;
  fields: string[];
  visibility: 'shared' | 'private';
  reviewedAt: string | null;
  updatedAt: string | null;
}

interface ContextNotes {
  configured: boolean;
  anchor: string;
  notes: ContextNote[];
}

const LEVELS: Level[] = ['record', 'field', 'table'];

/**
 * knowledge-context (Knowledge expansion M4, ADR 0349): the notes on the table, the field and the
 * record currently being worked on — **in the domain app**, not in the Knowledge app. Reading is
 * done via `GET /api/apps/:appId/knowledge/context`; the server builds the address (`data_ref` in
 * Core) and asks with the identity of the person. “Notiz anlegen” (create note) attaches the new
 * note to the context and opens it in the Knowledge app for writing.
 */
export default function KnowledgeContextElement({ element, initialData, appId }: ElementProps) {
  const akzent = useAkzent();
  const cfg = element.config as unknown as KnowledgeContextConfig;
  const { t } = useTranslation();
  const collection = (cfg.collection ?? '').trim();
  const field = (cfg.field ?? '').trim();
  const notePage = (cfg.notePage ?? '').trim() || '/wissen/notizen';

  const tokenKey = useResolvedTemplate(cfg.recordKey ?? '');
  const firstRow = (Array.isArray(initialData) ? initialData[0] : null) as Record<
    string,
    unknown
  > | null;
  // A token that could not be resolved is not a key — otherwise the note would hang on
  // a record named “${params.id}”.
  const fromToken = tokenKey.includes('${') ? '' : tokenKey.trim();
  const recordKey =
    fromToken ||
    (firstRow && typeof firstRow['record_key'] === 'string' ? firstRow['record_key'] : '');

  const params = new URLSearchParams({ collection });
  if (field) params.set('field', field);
  if (recordKey) params.set('recordKey', recordKey);
  const query = params.toString();

  const { data, isLoading, error } = useQuery({
    queryKey: ['knowledge-context', appId, query],
    queryFn: () => api.get<{ data: ContextNotes }>(`/api/apps/${appId}/knowledge/context?${query}`),
    select: (r) => r.data,
    enabled: collection.length > 0,
  });

  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  const create = useMutation({
    mutationFn: (title: string) =>
      api.post<{ data: { id: string } }>(`/api/apps/${appId}/knowledge/context/notes`, {
        collection,
        ...(field && !recordKey ? { field } : {}),
        ...(recordKey ? { recordKey } : {}),
        title,
      }),
    onSuccess: (res) => {
      window.location.assign(`${notePage}?note_id=${encodeURIComponent(res.data.id)}`);
    },
  });

  const title = cfg.title || t('knowledgeContext.defaultTitle');
  const notes = data?.notes ?? [];
  const canCreate = cfg.allowCreate !== false && data?.configured === true;

  return (
    <div
      className="flex flex-col gap-2 p-4 rounded-lg border border-edge bg-surface h-full overflow-hidden"
      data-testid="knowledge-context"
    >
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-content flex-1 min-w-0 truncate">{title}</h3>
        {canCreate && !creating && (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="text-xs text-blue-600 dark:text-blue-400 hover:underline shrink-0"
          >
            {t('knowledgeContext.create')}
          </button>
        )}
      </div>

      {creating && (
        <form
          className="flex flex-col gap-1.5 rounded border border-edge p-2 bg-surface-muted"
          onSubmit={(e) => {
            e.preventDefault();
            if (newTitle.trim()) create.mutate(newTitle.trim());
          }}
        >
          <label className="text-xs text-content-muted" htmlFor={`kc-title-${element.id}`}>
            {t('knowledgeContext.createTitle')}
          </label>
          <input
            id={`kc-title-${element.id}`}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            maxLength={200}
            autoFocus
            className="w-full px-2 py-1 border border-edge-strong rounded text-sm bg-surface text-content"
          />
          {data?.anchor && (
            <p className="text-[11px] text-content-faint font-mono break-all">
              {t('knowledgeContext.createsAt', { anchor: data.anchor })}
            </p>
          )}
          {create.error && (
            <p className="text-xs text-red-600 dark:text-red-400">
              {t('knowledgeContext.createError', { message: fehlertext(create.error) })}
            </p>
          )}
          <div className="flex gap-2 justify-end">
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setNewTitle('');
                create.reset();
              }}
              className="text-xs px-2 py-1 rounded text-content-muted hover:bg-surface-muted"
            >
              {t('knowledgeContext.cancel')}
            </button>
            <button
              type="submit"
              disabled={!newTitle.trim() || create.isPending}
              className={`text-xs px-2 py-1 rounded disabled:opacity-50 ${akzent('knopf')}`}
            >
              {t('knowledgeContext.createSubmit')}
            </button>
          </div>
        </form>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2">
        {!collection && <Hinweis text={t('knowledgeContext.noCollection')} />}
        {collection && isLoading && <Hinweis text={t('knowledgeContext.loading')} />}
        {error && (
          <p className="text-xs text-red-600 dark:text-red-400">
            {t('knowledgeContext.error', { message: fehlertext(error) })}
          </p>
        )}
        {data && !data.configured && <Hinweis text={t('knowledgeContext.notConfigured')} />}
        {data?.configured && notes.length === 0 && <Hinweis text={t('knowledgeContext.empty')} />}
        {LEVELS.map((level) => {
          const group = notes.filter((n) => n.level === level);
          if (group.length === 0) return null;
          return (
            <section key={level} className="flex flex-col gap-1">
              <h4 className="text-[11px] uppercase tracking-wide text-content-faint">
                {level === 'record'
                  ? t('knowledgeContext.groupRecord')
                  : level === 'field'
                    ? t('knowledgeContext.groupField')
                    : t('knowledgeContext.groupTable', { table: collection })}
              </h4>
              <ul className="flex flex-col gap-1">
                {group.map((note) => (
                  <NoteRow
                    key={note.id}
                    note={note}
                    open={open === note.id}
                    onToggle={() => setOpen(open === note.id ? null : note.id)}
                    appId={appId}
                    query={query}
                    href={`${notePage}?note_id=${encodeURIComponent(note.id)}`}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Hinweis({ text }: { text: string }) {
  return <p className="text-xs text-content-faint">{text}</p>;
}

function fehlertext(err: unknown): string {
  return apiErrorLine(err, i18n.t.bind(i18n));
}

function NoteRow({
  note,
  open,
  onToggle,
  appId,
  query,
  href,
}: {
  note: ContextNote;
  open: boolean;
  onToggle: () => void;
  appId: number;
  query: string;
  href: string;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const body = useQuery({
    queryKey: ['knowledge-context-note', appId, note.id, query],
    queryFn: () =>
      api.get<{ data: { bodyMd: string } }>(
        `/api/apps/${appId}/knowledge/context/notes/${encodeURIComponent(note.id)}?${query}`
      ),
    select: (r) => r.data.bodyMd,
    enabled: open,
  });
  const reviewed = note.reviewedAt
    ? t('knowledgeContext.reviewed', { date: new Date(note.reviewedAt).toLocaleDateString(locale) })
    : t('knowledgeContext.unreviewed');

  return (
    <li className="rounded border border-edge">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-start gap-2 px-2 py-1.5 text-left hover:bg-surface-muted"
      >
        <span className="text-content-faint text-xs mt-0.5">{open ? '▾' : '▸'}</span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm text-content truncate">{note.title}</span>
          <span className="block text-[11px] text-content-faint">
            {[
              note.level === 'field' ? note.fields.join(', ') : null,
              note.visibility === 'private' ? t('knowledgeContext.private') : null,
              reviewed,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </button>
      {open && (
        <div className="px-3 pb-2 pt-1 border-t border-edge text-sm text-content">
          {body.isLoading && <Hinweis text={t('knowledgeContext.loading')} />}
          {body.error && (
            <p className="text-xs text-red-600 dark:text-red-400">{fehlertext(body.error)}</p>
          )}
          {body.data !== undefined && (
            <div className="space-y-1.5 leading-relaxed max-h-80 overflow-y-auto">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  h1: ({ children }) => <p className="font-semibold">{children}</p>,
                  h2: ({ children }) => <p className="font-semibold">{children}</p>,
                  h3: ({ children }) => <p className="font-medium">{children}</p>,
                  ul: ({ children }) => <ul className="list-disc ml-5 space-y-0.5">{children}</ul>,
                  ol: ({ children }) => (
                    <ol className="list-decimal ml-5 space-y-0.5">{children}</ol>
                  ),
                  a: ({ href: ziel, children }) => (
                    <a
                      href={ziel}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {children}
                    </a>
                  ),
                }}
              >
                {body.data}
              </ReactMarkdown>
            </div>
          )}
          <a
            href={href}
            className="inline-block mt-2 text-xs text-blue-600 dark:text-blue-400 hover:underline"
          >
            {t('knowledgeContext.open')}
          </a>
        </div>
      )}
    </li>
  );
}
