import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DesignState } from './use-design-model.js';

interface Props {
  state: DesignState;
  /** Fallback without a parser: the user has confirmed the overwriting. */
  overwriteConfirmed: boolean;
  onConfirmOverwrite: () => void;
  onBackToText: () => void;
  /** The graphical draft — visible only if it may represent the text. */
  children: ReactNode;
}

const boxCls =
  'space-y-2 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-100';
const backCls =
  'px-2.5 py-1 rounded bg-white dark:bg-gray-800 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors';

/**
 * Gate in front of the graphical draft (ADR 0206): it appears only if it can
 * represent the text. What cannot be represented locks it with a reason; if the parser cannot be
 * loaded, it asks before overwriting as in phase 1.
 */
export default function SqlDesignGate({
  state,
  overwriteConfirmed,
  onConfirmOverwrite,
  onBackToText,
  children,
}: Props) {
  const { t } = useTranslation();

  if (state.status === 'loading') {
    return <p className="text-xs text-gray-500 dark:text-gray-400">{t('sql.design.loading')}</p>;
  }
  if (state.status === 'blocked') {
    return (
      <div role="alert" className={boxCls}>
        <p className="font-semibold">{t('sql.design.blockedTitle')}</p>
        <p>{t('sql.design.blockedNotice')}</p>
        <ul className="list-disc pl-5">
          {state.obstacles.map((o) => (
            <li key={o}>{t(`sql.obstacle.${o}`)}</li>
          ))}
        </ul>
        <button type="button" onClick={onBackToText} className={backCls}>
          {t('sql.overwrite.backToText')}
        </button>
      </div>
    );
  }
  if (state.status === 'unavailable' && !overwriteConfirmed) {
    return (
      <div role="alert" className={boxCls}>
        <p className="font-semibold">{t('sql.overwrite.title')}</p>
        <p>{t('sql.overwrite.notice')}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onBackToText} className={backCls}>
            {t('sql.overwrite.backToText')}
          </button>
          <button
            type="button"
            onClick={onConfirmOverwrite}
            className="px-2.5 py-1 rounded bg-amber-600 text-white hover:bg-amber-700 transition-colors"
          >
            {t('sql.overwrite.confirm')}
          </button>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
