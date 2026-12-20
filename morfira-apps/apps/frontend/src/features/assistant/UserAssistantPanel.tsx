import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageCircleQuestion, X } from 'lucide-react';
import { seitenfensterKlasse } from '../shell/seitenfenster.js';

const UserAssistantChat = lazy(() => import('./UserAssistantChat.js'));

interface Props {
  open: boolean;
  onClose: () => void;
  appId: number;
  appSlug: string;
  viewCount: number;
  /** Actions of the pages that the assistant can run (ADR 0253). */
  actionCount?: number;
}

/**
 * Window sliding in from the right for the **user** assistant (ADR 0101) — the counterpart to the
 * admin panel, but for every user with read access to the app.
 *
 * It hangs in the same place as the admin panel (AppShell), so that the assistant is reachable from every page:
 * Questions arise while working, not on a page visited specially.
 * The chat loads only on open (`lazy`) — whoever does not ask does not pay for it.
 */
export function UserAssistantPanel({
  open,
  onClose,
  appId,
  appSlug,
  viewCount,
  actionCount = 0,
}: Props) {
  const { t } = useTranslation();

  return (
    <>
      <div
        className={[
          'fixed inset-0 z-40 bg-black/20 transition-opacity duration-300',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        ].join(' ')}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        data-testid="user-assistant-panel"
        aria-label={t('userAssistant.title')}
        aria-hidden={!open}
        {...(!open ? { inert: true } : {})}
        className={seitenfensterKlasse(open)}
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-gray-200 px-4 dark:border-gray-700">
          <span className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
            <MessageCircleQuestion className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            {t('userAssistant.title')}
          </span>
          <button
            onClick={onClose}
            aria-label={t('userAssistant.close')}
            className="inline-flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:text-gray-500 dark:hover:bg-gray-700 dark:hover:text-gray-300"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1">
          {open && (
            <Suspense
              fallback={
                <p className="px-3 py-3 text-xs text-gray-400 dark:text-gray-500">
                  {t('userAssistant.loading')}
                </p>
              }
            >
              <UserAssistantChat
                appId={appId}
                appSlug={appSlug}
                viewCount={viewCount}
                actionCount={actionCount}
              />
            </Suspense>
          )}
        </div>
      </aside>
    </>
  );
}
