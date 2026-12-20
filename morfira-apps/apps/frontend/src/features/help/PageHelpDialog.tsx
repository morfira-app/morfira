import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import HelpMarkdown from './help-markdown.js';

interface Props {
  /** Markdown from `page.meta.help`. */
  content: string;
  /** Page title for the dialog's header row. */
  pageTitle: string;
  onClose: () => void;
}

/**
 * Page help for **end users** (`meta.help`).
 *
 * The building-block help (ADR 0060) addresses the builders and sits in the properties panel of
 * the builders. Whoever uses a finished app, on the other hand, never saw an explanation — "what
 * am I actually supposed to do here" stayed unanswered. The builder writes this text per page
 * themselves; it is deliberately free text and not generated documentation, because only they
 * know the business purpose.
 *
 * The dialog is opened from the help menu of the header (ADR 0364), in the public view via a
 * button in its header bar — never from a row on the page itself.
 */
export default function PageHelpDialog({ content, pageTitle, onClose }: Props) {
  const { t } = useTranslation();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      data-testid="page-help-dialog"
    >
      <div
        className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-2.5 dark:border-gray-700">
          <h2 className="truncate text-sm font-semibold text-gray-800 dark:text-gray-100">
            {t('pageHelp.title')}: {pageTitle}
          </h2>
          <button
            onClick={onClose}
            aria-label={t('help.close')}
            className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800"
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
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <HelpMarkdown content={content} />
        </div>
      </div>
    </div>,
    document.body
  );
}
