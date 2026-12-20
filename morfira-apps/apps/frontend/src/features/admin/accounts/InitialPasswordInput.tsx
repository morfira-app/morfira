import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, RefreshCw } from 'lucide-react';

import { canGeneratePassword, generatePassword } from '../../../lib/password-generator.js';
import { copyToClipboard } from '../../../lib/clipboard.js';
import { PASSWORD_RULE_VALUES } from '../../auth/password-rules.js';

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
}

const inputCls =
  'w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 font-mono text-sm text-content focus:outline-none focus:ring-2 focus:ring-blue-500';

/**
 * Input for a password that the admin assigns (initial password, reset — ADR 0280).
 * Visible instead of masked: the admin has to pass it on, and the owner changes it on the first
 * sign-in anyway. “Erzeugen” (generate) uses `crypto.getRandomValues` (available even without HTTPS,
 * rule 30a) and appears only if such a source of randomness exists; “Kopieren” (copy) reports whether it
 * worked.
 */
export default function InitialPasswordInput({ value, onChange, label }: Props) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const inputId = useId();

  const generate = () => {
    const pw = generatePassword();
    if (pw) {
      onChange(pw);
      setCopied(null);
    }
  };

  const copy = async () => {
    setCopied((await copyToClipboard(value)) ? 'ok' : 'failed');
  };

  return (
    <div>
      <label htmlFor={inputId} className="mb-1 block text-sm font-medium text-content-strong">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          type="text"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setCopied(null);
          }}
          className={inputCls}
          required
          minLength={PASSWORD_RULE_VALUES.min}
          maxLength={PASSWORD_RULE_VALUES.max}
          autoComplete="new-password"
          spellCheck={false}
          data-testid="account-password"
        />
        {canGeneratePassword() && (
          <button
            type="button"
            onClick={generate}
            title={t('accounts.generatePassword')}
            aria-label={t('accounts.generatePassword')}
            data-testid="account-password-generate"
            className="shrink-0 rounded-lg border border-edge-strong px-2.5 text-content-muted transition-colors hover:bg-surface-muted"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => void copy()}
          disabled={!value}
          title={t('common.copy')}
          aria-label={t('common.copy')}
          className="shrink-0 rounded-lg border border-edge-strong px-2.5 text-content-muted transition-colors hover:bg-surface-muted disabled:opacity-40"
        >
          {copied === 'ok' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
      <p className="mt-1 text-xs text-content-faint">
        {copied === 'failed'
          ? t('accounts.copyFailed')
          : t('auth.changePassword.hint', PASSWORD_RULE_VALUES)}
      </p>
    </div>
  );
}
