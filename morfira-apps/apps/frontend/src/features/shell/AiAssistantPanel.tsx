import { useTranslation } from 'react-i18next';
import { Sparkles, X } from 'lucide-react';

import { AiAgentChat } from '../admin/AiAgentChat.js';
import { seitenfensterKlasse } from './seitenfenster.js';

interface AiAssistantPanelProps {
  open: boolean;
  onClose: () => void;
  /** The currently open app — the builder agent builds in its context. */
  appId?: number;
  appName?: string;
  /** The currently open runtime page — travels along as UI context (ADR 0086). */
  pageSlug?: string;
}

/**
 * Window sliding in from the right for the admin AI assistant (builder agent, ADR 0016).
 * Opened by the header button in the AppShell; the agent gets the currently open app as context
 * and can carry out tasks on it via natural language (pages/elements/actions).
 * The panel stays mounted (transform slide) so the conversation survives opening/closing.
 */
export function AiAssistantPanel({
  open,
  onClose,
  appId,
  appName,
  pageSlug,
}: AiAssistantPanelProps) {
  const { t } = useTranslation();

  return (
    <>
      {/* Backdrop — catches clicks outside without darkening the page content. */}
      <div
        className={[
          'fixed inset-0 z-40 bg-black/20 transition-opacity duration-300',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        ].join(' ')}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        data-testid="ai-assistant-panel"
        aria-label={t('aiAssistant.title')}
        aria-hidden={!open}
        {...(!open ? { inert: true } : {})}
        className={seitenfensterKlasse(open)}
      >
        <header className="flex items-center justify-between border-b border-gray-200 px-4 h-12 shrink-0 dark:border-gray-700">
          <span className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
            <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            {t('aiAssistant.title')}
          </span>
          <button
            onClick={onClose}
            aria-label={t('aiAssistant.close')}
            className="inline-flex h-7 w-7 items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:text-gray-500 dark:hover:bg-gray-700 dark:hover:text-gray-300"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex flex-1 flex-col min-h-0 p-4">
          {/* Without an app (instance level, help, start page) the assistant works instance-wide: it
              creates apps and workflows, checks operations and reaches an app only when it is
              named — deliberately it does not silently get the last-opened one (ADR 0434). */}
          <p className="mb-3 text-xs text-gray-400 dark:text-gray-500">
            {appName
              ? t('aiAssistant.subtitle', { app: appName })
              : t('aiAssistant.subtitleInstanz')}
          </p>
          <AiAgentChat
            {...(appId !== undefined ? { appId } : {})}
            {...(pageSlug !== undefined ? { pageSlug } : {})}
          />
        </div>
      </aside>
    </>
  );
}
