import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { useAuthStore } from '../../stores/auth-store.js';
import { authErrorText } from './auth-error-text.js';
import { PASSWORD_RULE_VALUES, passwordProblem } from './password-rules.js';

interface Props {
  /** Sign-in name of the account — for the rule “not your own name”. */
  username: string;
  /**
   * The previous password, if it is already known (forced change right after
   * sign-in). Then the form does not ask for it again.
   */
  currentPassword?: string;
  /** Provisional token from the sign-in; without it the running session applies. */
  token?: string;
  /** After the change — the new token is then already in the store. */
  onDone: () => void;
  onCancel?: () => void;
  cancelLabel?: string;
}

const inputCls =
  'w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-sm text-content focus:border-transparent focus:outline-none focus:ring-2 focus:ring-blue-500';

/**
 * “Neues Passwort festlegen” (set new password) for local accounts (ADR 0280) — in two places: on the sign-in page
 * as a forced change of the initial password and under “Mein Konto” (my account) as a voluntary change. The
 * server ends all sessions of the account and returns a new token, which the store
 * takes over.
 */
export default function PasswordChangeForm({
  username,
  currentPassword,
  token,
  onDone,
  onCancel,
  cancelLabel,
}: Props) {
  const { t } = useTranslation();
  const changePassword = useAuthStore((s) => s.changePassword);
  const askCurrent = currentPassword === undefined;

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const bisher = currentPassword ?? current;
    const problem = passwordProblem({ username, next, repeat, current: bisher });
    if (problem) {
      setError(t(problem, PASSWORD_RULE_VALUES));
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await changePassword(bisher, next, token);
      onDone();
    } catch (err) {
      setError(authErrorText(err, t, 'password'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" data-testid="password-change-form">
      {askCurrent && (
        <div>
          <label className="mb-1 block text-sm font-medium text-content-strong">
            {t('auth.changePassword.current')}
            <input
              type="password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              className={`${inputCls} mt-1 font-normal`}
              required
              autoComplete="current-password"
              data-testid="password-current"
            />
          </label>
        </div>
      )}
      <div>
        <label className="mb-1 block text-sm font-medium text-content-strong">
          {t('auth.changePassword.new')}
          <input
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className={`${inputCls} mt-1 font-normal`}
            required
            autoFocus={!askCurrent}
            autoComplete="new-password"
            minLength={PASSWORD_RULE_VALUES.min}
            maxLength={PASSWORD_RULE_VALUES.max}
            data-testid="password-new"
          />
        </label>
        <p className="mt-1 text-xs text-content-subtle">
          {t('auth.changePassword.hint', PASSWORD_RULE_VALUES)}
        </p>
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium text-content-strong">
          {t('auth.changePassword.repeat')}
          <input
            type="password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            className={`${inputCls} mt-1 font-normal`}
            required
            autoComplete="new-password"
            data-testid="password-repeat"
          />
        </label>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/40 dark:text-red-400"
        >
          {error}
        </p>
      )}

      <div className="flex gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-lg px-4 py-2 text-sm text-content-muted transition-colors hover:bg-surface-muted"
          >
            {cancelLabel ?? t('common.cancel')}
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? t('common.saving') : t('auth.changePassword.submit')}
        </button>
      </div>
    </form>
  );
}
