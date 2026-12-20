import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

import UsagesList from './UsagesList.js';

/**
 * Usage search / impact analysis (ADR 0056): shows before deleting/renaming where an
 * app variable, a secret, a collection or an action is referenced
 * (`GET /api/admin/apps/:appId/usages`). Shared dialog for AdminVariables and AdminSecrets; the
 * “Datenbank” workspace shows the same list as a tab (`UsagesList`). Prevents the classic
 * “why is the dashboard empty?” surprise.
 */
export interface UsagesTarget {
  kind: 'variable' | 'secret' | 'collection' | 'action' | 'element' | 'workflow';
  key: string;
  /** Display name in the title (default: key). */
  label?: string;
}

interface Props {
  appId: number;
  target: UsagesTarget;
  onClose: () => void;
}

export default function UsagesDialog({ appId, target, onClose }: Props) {
  const { t } = useTranslation();
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[70vh] w-full max-w-lg flex-col rounded-lg border border-edge bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-edge px-4 py-3">
          <h2 className="flex-1 truncate text-sm font-semibold text-content">
            {t('usages.title', { name: target.label ?? target.key })}
          </h2>
          <button
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded p-1 text-content-muted hover:bg-surface-muted"
          >
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          <UsagesList appId={appId} target={target} />
        </div>
        <p className="shrink-0 border-t border-edge px-4 py-2 text-[11px] text-content-faint">
          {t('usages.hint')}
        </p>
      </div>
    </div>
  );
}
