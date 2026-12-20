import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import HelpDialog from './HelpDialog.js';
import type { HelpCategory } from './use-help-doc.js';

interface Props {
  category: HelpCategory;
  typeKey: string;
  /** Display name of the element (dialog title). */
  title: string;
  className?: string;
}

/**
 * Small "?" button to the right of the element title in the properties window. Opens the
 * context-sensitive help (HelpDialog) for `category`/`typeKey`. Used in all four builders.
 */
export default function HelpButton({ category, typeKey, title, className }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={t('help.openHelp')}
        aria-label={t('help.openHelp')}
        data-testid="help-button"
        className={
          className ??
          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-gray-300 text-[11px] font-semibold text-gray-500 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-600 dark:border-gray-600 dark:text-gray-400 dark:hover:bg-blue-950/40'
        }
      >
        ?
      </button>
      {open && (
        <HelpDialog
          category={category}
          typeKey={typeKey}
          title={title}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
