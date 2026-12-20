import { useTranslation } from 'react-i18next';

import { useCollabPresence } from './use-collab-presence.js';

/**
 * P2/A3 option 1 — unobtrusively shows the other people who have the same object (page/action) open in the
 * editor (initials chips + counter). Appears only if someone else is there. The
 * soft-lock effect is deliberately gentle: a hint, not a hard lock.
 */
export default function PresenceBar({ type, id }: { type: 'page' | 'action'; id: number | null }) {
  const { t } = useTranslation();
  const viewers = useCollabPresence(type, id);
  if (viewers.length === 0) return null;

  const names = viewers.map((v) => v.username).join(', ');
  return (
    <div
      className="flex items-center gap-1"
      title={t('collab.alsoEditing', { names })}
      aria-label={t('collab.alsoEditing', { names })}
    >
      {viewers.slice(0, 4).map((v) => (
        <span
          key={v.username}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-amber-100 text-[10px] font-medium text-amber-800 ring-1 ring-amber-300 dark:bg-amber-900/50 dark:text-amber-200 dark:ring-amber-700"
        >
          {v.username.slice(0, 2).toUpperCase()}
        </span>
      ))}
      <span className="text-xs text-amber-700 dark:text-amber-400">
        {t('collab.alsoHere', { count: viewers.length })}
      </span>
    </div>
  );
}
