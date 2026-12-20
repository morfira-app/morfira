import { useEffect, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  title: string;
  submitLabel: string;
  submitting: boolean;
  error?: string | null;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Frame of the two account dialogs (create, reset password): heading, form,
 * error line, cancel/confirm. Escape closes — as with the security prompt.
 */
export default function AccountDialog({
  title,
  submitLabel,
  submitting,
  error,
  onSubmit,
  onClose,
  children,
}: Props) {
  const { t } = useTranslation();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <form
        onSubmit={handleSubmit}
        className="mx-4 max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl bg-surface p-6 shadow-2xl"
      >
        <h3 className="mb-4 text-base font-semibold text-content">{title}</h3>
        <div className="space-y-3">{children}</div>
        {error && (
          <p
            role="alert"
            className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40 dark:text-red-400"
          >
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-content-muted transition-colors hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            disabled={submitting}
            data-testid="account-dialog-submit"
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
