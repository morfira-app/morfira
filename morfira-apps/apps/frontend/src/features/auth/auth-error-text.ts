import type { TFunction } from 'i18next';
import { KONTO_PASSWORT_MAX, KONTO_PASSWORT_MIN } from '@morfira/zod-schemas';

import { AuthRequestError } from '../../stores/auth-store.js';

/**
 * Turn a failed sign-in or password call into a sentence (ADR 0280). Pure, so that
 * the mapping code → text stays testable without React; the texts live under `auth.errors.*`.
 *
 * The same `INVALID_CREDENTIALS` means two things: on sign-in “name or password wrong”
 * (deliberately without revealing which of the two), on change “the previous password is
 * not correct”. That is why the caller says where it stands.
 */
export function authErrorText(
  err: unknown,
  t: TFunction,
  context: 'login' | 'password' | 'pin'
): string {
  if (!(err instanceof AuthRequestError)) return t('auth.errors.network');
  switch (err.code) {
    case 'INVALID_CREDENTIALS':
      return context === 'login'
        ? t('auth.errors.invalidCredentials')
        : t('auth.errors.wrongCurrentPassword');
    case 'ACCOUNT_LOCKED':
      return t('auth.errors.accountLocked');
    case 'INVALID_TOTP':
      return t('auth.errors.invalidTotp');
    case 'PASSWORD_POLICY':
      return t('auth.errors.passwordPolicy');
    case 'VALIDATION_ERROR':
      return context === 'password'
        ? t('auth.errors.passwordLength', { min: KONTO_PASSWORT_MIN, max: KONTO_PASSWORT_MAX })
        : t('auth.errors.generic');
    case 'RATE_LIMITED':
      return t('auth.errors.rateLimited');
    case 'TOKEN_REVOKED':
    case 'UNAUTHORIZED':
      return t('auth.errors.sessionEnded');
    // Shared device (ADR 0328): The server states the remaining attempts.
    case 'INVALID_PIN': {
      const remaining = (err.details as { remaining?: unknown } | undefined)?.remaining;
      return typeof remaining === 'number'
        ? t('auth.errors.invalidPin', { count: remaining })
        : t('auth.errors.invalidPinPlain');
    }
    case 'PIN_BLOCKED':
      return t('auth.errors.pinBlocked');
    case 'PIN_NOT_SET':
      return t('auth.errors.pinNotSet');
    default:
      return err.message || t('auth.errors.generic');
  }
}
