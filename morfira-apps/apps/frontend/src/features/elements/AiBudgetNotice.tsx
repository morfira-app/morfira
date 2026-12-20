import { useTranslation } from 'react-i18next';

import { aiBudgetNoticeText, type AiBudgetNotice as Notice } from './ai-budget.js';

/**
 * The notice under an AI answer when today's quota has reached the warning threshold
 * (ADR 0181) — so that the block at 100 % does not come out of the blue. Quiet (status, not
 * alarm): The answer itself did arrive, after all.
 */
export default function AiBudgetNotice({ notice }: { notice: Notice | null | undefined }) {
  const { t } = useTranslation();
  if (!notice) return null;
  return (
    <p
      role="status"
      data-testid="ai-budget-notice"
      className="text-xs text-amber-700 dark:text-amber-300"
    >
      {aiBudgetNoticeText(t, notice)}
    </p>
  );
}
