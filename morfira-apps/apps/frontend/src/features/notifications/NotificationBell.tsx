import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import {
  notificationTarget,
  useNotificationsStore,
  type NotificationItem,
} from './notifications-store.js';

const LEVEL_DOT: Record<string, string> = {
  info: 'bg-blue-500',
  success: 'bg-green-500',
  warning: 'bg-amber-500',
  error: 'bg-red-500',
};

export function NotificationBell() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const notifications = useNotificationsStore((s) => s.notifications);
  const markRead = useNotificationsStore((s) => s.markRead);
  const markAllRead = useNotificationsStore((s) => s.markAllRead);
  const navigate = useNavigate();

  const unread = notifications.filter((n) => !n.readAt).length;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={t('notifications.ariaLabel')}
        title={t('notifications.ariaLabel')}
        // The same 28 px surface as the other header buttons (ADR 0338) — without it the bell sat
        // on the text line and stood a few pixels higher than its neighbors.
        className="relative inline-flex h-7 w-7 items-center justify-center rounded text-kopf-symbol-leise transition-colors hover:bg-kopf-hover hover:text-kopf-text"
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-semibold">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-2 w-80 max-h-96 overflow-y-auto bg-white dark:bg-gray-800 rounded-xl shadow-2xl border border-gray-100 dark:border-gray-700 z-50">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-100 dark:border-gray-700">
              <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {t('notifications.title')}
              </span>
              {unread > 0 && (
                <button
                  onClick={() => void markAllRead()}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                >
                  {t('notifications.markAllRead')}
                </button>
              )}
            </div>

            {notifications.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-gray-400 dark:text-gray-500">
                {t('notifications.empty')}
              </p>
            ) : (
              <ul>
                {notifications.map((n) => (
                  <Row
                    key={n.id}
                    n={n}
                    onRead={() => void markRead(n.id)}
                    onOpen={(url) => {
                      setOpen(false);
                      void navigate({ to: url });
                    }}
                  />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Row({
  n,
  onRead,
  onOpen,
}: {
  n: NotificationItem;
  onRead: () => void;
  onOpen: (url: string) => void;
}) {
  const ziel = notificationTarget(n.url);
  return (
    <li
      onClick={() => {
        if (!n.readAt) onRead();
        if (ziel) onOpen(ziel);
      }}
      className={`px-4 py-2.5 border-b border-gray-50 last:border-0 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 ${n.readAt ? 'opacity-60' : ''}`}
    >
      <div className="flex items-start gap-2">
        <span
          className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${LEVEL_DOT[n.level] ?? 'bg-gray-400'}`}
        />
        <div className="min-w-0">
          <p className="text-sm text-gray-900 dark:text-gray-100 font-medium truncate">{n.title}</p>
          {n.body && (
            // Lines stay lines: the assistant's summary is a list (ADR 0549).
            <p className="whitespace-pre-line text-xs text-gray-500 dark:text-gray-400">{n.body}</p>
          )}
        </div>
      </div>
    </li>
  );
}
