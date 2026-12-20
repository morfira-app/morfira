import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HELP_LANGUAGES } from '@morfira/zod-schemas';
import { useIstAdmin } from '../../stores/ansicht-store.js';
import HelpMarkdown, { slugify } from './help-markdown.js';
import HelpLanguageBadge from './HelpLanguageBadge.js';
import {
  isOtherLanguage,
  titleFromMarkdown,
  useHelpDoc,
  useHelpSearch,
  useSaveHelpDoc,
  versionState,
  type HelpCategory,
  type HelpLanguage,
} from './use-help-doc.js';

interface Props {
  category: HelpCategory;
  typeKey: string;
  /** Display name of the element (fallback title). */
  title: string;
  onClose: () => void;
}

interface TocItem {
  level: number;
  text: string;
  id: string;
}

/** Headings (≤ H3) from the Markdown for the table of contents. */
function parseToc(md: string): TocItem[] {
  const out: TocItem[] = [];
  for (const line of md.split('\n')) {
    const m = /^(#{1,3})\s+(.*)$/.exec(line);
    if (m) {
      const text = m[2]!.replace(/[`*_~]/g, '').trim();
      out.push({ level: m[1]!.length, text, id: slugify(m[2]!) });
    }
  }
  return out;
}

export default function HelpDialog({ category, typeKey, title, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const isAdmin = useIstAdmin();

  // Currently displayed document (can change via global search).
  const [current, setCurrent] = useState({ category, typeKey });
  const [docSearch, setDocSearch] = useState(''); // in-document search (highlight)
  const [globalSearch, setGlobalSearch] = useState(''); // global search (hit list)
  const [editing, setEditing] = useState(false);
  // The editor works on one language version at a time (AP6); drafts survive switching the tab.
  const [editLang, setEditLang] = useState<HelpLanguage>('de');
  const [drafts, setDrafts] = useState<Partial<Record<HelpLanguage, string>>>({});
  const contentRef = useRef<HTMLDivElement>(null);

  const { data: doc, isLoading } = useHelpDoc(current.category, current.typeKey);
  const { data: editDoc } = useHelpDoc(current.category, current.typeKey, editing, editLang);
  const { data: hits, isFetching: searching } = useHelpSearch(globalSearch);
  const save = useSaveHelpDoc(current.category, current.typeKey);

  const toc = useMemo(() => parseToc(doc?.content_md ?? ''), [doc?.content_md]);
  const docTitle = doc?.title || title;
  const draft = drafts[editLang] ?? '';
  // Until the stored text of a version has loaded, typing would be lost and saving would empty it.
  const draftLoaded = drafts[editLang] !== undefined;
  const version = editing
    ? versionState(editDoc?.languages ?? doc?.languages ?? [], editLang)
    : null;
  const languageName = (lang: string) => t(`help.languageName.${lang}`);

  // The draft of a language starts from its stored text, once it has loaded.
  useEffect(() => {
    if (editing && editDoc && editDoc.lang === editLang && drafts[editLang] === undefined) {
      setDrafts((d) => ({ ...d, [editLang]: editDoc.content_md }));
    }
  }, [editing, editDoc, editLang, drafts]);

  // Esc closes; reset editing when the document changes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    setEditing(false);
    setDocSearch('');
  }, [current.category, current.typeKey]);

  const scrollTo = (id: string) => {
    const el = contentRef.current?.querySelector(`#${CSS.escape(id)}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const startEdit = () => {
    // Edit what is being read: the version shown, the reader's language or the fallback.
    setEditLang(doc?.lang ?? 'de');
    setDrafts({});
    setEditing(true);
  };

  const onSave = () => {
    // The title is the H1 of the text, as the seed reads it — a new English version must not keep
    // the German title.
    const fallback = editDoc?.updated_at ? editDoc.title : docTitle;
    save.mutate(
      { title: titleFromMarkdown(draft, fallback), content: draft, lang: editLang },
      { onSuccess: () => setEditing(false) }
    );
  };

  // Portal onto document.body: the dialog sits in the FlowEditor subtree, whose React Flow canvas
  // sets a CSS `transform` — `position: fixed` would otherwise be resolved relative to that
  // ancestor (instead of the viewport) and the modal would be shifted/distorted.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header row */}
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5 dark:border-gray-700">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-gray-800 dark:text-gray-100">
              {t('help.title')}: {docTitle}
            </h2>
            <p className="truncate text-xs text-gray-400 dark:text-gray-500">
              <code>
                {current.category}/{current.typeKey}
              </code>
              {doc?.updated_by ? ` · ${t('help.updatedBy', { user: doc.updated_by })}` : ''}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {isAdmin && !editing && (
              <button
                onClick={startEdit}
                className="rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
              >
                {t('help.edit')}
              </button>
            )}
            {editing && (
              <>
                <button
                  onClick={() => setEditing(false)}
                  className="rounded px-2 py-1 text-xs text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
                >
                  {t('help.cancel')}
                </button>
                <button
                  onClick={onSave}
                  disabled={save.isPending || !draftLoaded}
                  className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {save.isPending ? t('help.saving') : t('help.save')}
                </button>
              </>
            )}
            <button
              onClick={onClose}
              aria-label={t('help.close')}
              className="ml-1 rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800"
            >
              <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                <path
                  d="M6 6l8 8M14 6l-8 8"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* Sidebar: global search + table of contents */}
          <aside className="flex w-56 shrink-0 flex-col border-r border-gray-200 dark:border-gray-700">
            <div className="border-b border-gray-100 p-2 dark:border-gray-800">
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder={t('help.globalSearch')}
                className="w-full rounded border border-gray-200 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 dark:border-gray-700 dark:bg-gray-800"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {globalSearch.trim().length >= 2 ? (
                <div className="space-y-1">
                  <p className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                    {t('help.search')}
                  </p>
                  {searching && <p className="px-1 text-xs text-gray-400">…</p>}
                  {hits && hits.length === 0 && !searching && (
                    <p className="px-1 text-xs text-gray-400">{t('help.noResults')}</p>
                  )}
                  {hits?.map((h) => (
                    <button
                      key={`${h.category}/${h.type_key}`}
                      onClick={() => {
                        setCurrent({ category: h.category, typeKey: h.type_key });
                        setGlobalSearch('');
                      }}
                      className="block w-full rounded px-2 py-1 text-left hover:bg-gray-100 dark:hover:bg-gray-800"
                    >
                      <span className="block text-xs font-medium text-gray-700 dark:text-gray-200">
                        {h.title}
                      </span>
                      <span className="flex items-center gap-1 text-[11px] text-gray-400">
                        {h.category}
                        <HelpLanguageBadge lang={h.lang} />
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <nav className="space-y-0.5">
                  <p className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                    {t('help.toc')}
                  </p>
                  {toc.map((item, i) => (
                    <button
                      key={i}
                      onClick={() => scrollTo(item.id)}
                      className="block w-full truncate rounded px-2 py-1 text-left text-xs text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
                      style={{ paddingLeft: `${(item.level - 1) * 10 + 8}px` }}
                    >
                      {item.text}
                    </button>
                  ))}
                </nav>
              )}
            </div>
          </aside>

          {/* Main area: content or editor */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {editing && (
              <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 p-2 dark:border-gray-800">
                <div role="tablist" aria-label={t('help.editLanguage')} className="flex gap-0.5">
                  {HELP_LANGUAGES.map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      role="tab"
                      aria-selected={editLang === lang}
                      onClick={() => setEditLang(lang)}
                      className={[
                        'rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors',
                        editLang === lang
                          ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                          : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800',
                      ].join(' ')}
                    >
                      {lang.toUpperCase()}
                    </button>
                  ))}
                </div>
                {version && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    {version.kind === 'missing'
                      ? t('help.versionMissing', { language: languageName(editLang) })
                      : t('help.versionOlder', { language: languageName(version.newer) })}
                  </p>
                )}
              </div>
            )}
            {!editing &&
              doc &&
              doc.content_md.trim() &&
              isOtherLanguage(doc.lang, i18n.language) && (
                <p className="border-b border-gray-100 px-4 py-1.5 text-xs text-amber-700 dark:border-gray-800 dark:text-amber-400">
                  {t('help.otherLanguage', { language: languageName(doc.lang) })}
                </p>
              )}
            {!editing && (
              <div className="border-b border-gray-100 p-2 dark:border-gray-800">
                <input
                  type="search"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  placeholder={t('help.searchInDoc')}
                  className="w-full rounded border border-gray-200 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 dark:border-gray-700 dark:bg-gray-800"
                />
              </div>
            )}
            <div ref={contentRef} className="min-h-0 flex-1 overflow-y-auto p-4">
              {editing ? (
                <textarea
                  value={draft}
                  onChange={(e) => setDrafts((d) => ({ ...d, [editLang]: e.target.value }))}
                  disabled={!draftLoaded}
                  spellCheck={false}
                  className="h-full w-full resize-none rounded border border-gray-200 p-3 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 dark:border-gray-700 dark:bg-gray-800"
                />
              ) : isLoading ? (
                <p className="text-xs text-gray-400">…</p>
              ) : doc && doc.content_md.trim() ? (
                <HelpMarkdown content={doc.content_md} query={docSearch} />
              ) : (
                <p className="text-sm text-gray-400 dark:text-gray-500">{t('help.empty')}</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
