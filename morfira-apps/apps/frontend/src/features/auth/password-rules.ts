import { KONTO_PASSWORT_MAX, KONTO_PASSWORT_MIN } from '@morfira/zod-schemas';

/**
 * The password policy of the local accounts (ADR 0280), pre-checked in the browser — the same
 * rules the server enforces (`pruefeRichtlinie` + `kontoPasswortSchema`): length between
 * minimum and maximum, not the sign-in name, not the previous password. The server remains the
 * authority that decides; the pre-check only spares the detour via an error message.
 *
 * Returns the i18n key of the first violation or `null`. The repetition is only checked
 * if it is passed in — for the initial password, which the admin assigns, there is none.
 */
export function passwordProblem(input: {
  username: string;
  next: string;
  repeat?: string;
  current?: string;
}): string | null {
  const { username, next, repeat, current } = input;
  if (next.length < KONTO_PASSWORT_MIN) return 'auth.passwordRules.tooShort';
  if (next.length > KONTO_PASSWORT_MAX) return 'auth.passwordRules.tooLong';
  if (username && next.trim().toLowerCase() === username.trim().toLowerCase()) {
    return 'auth.passwordRules.sameAsUsername';
  }
  if (current !== undefined && next === current) return 'auth.passwordRules.sameAsCurrent';
  if (repeat !== undefined && next !== repeat) return 'auth.passwordRules.mismatch';
  return null;
}

/** Values for the placeholders in the policy texts (`{{min}}`, `{{max}}`). */
export const PASSWORD_RULE_VALUES = { min: KONTO_PASSWORT_MIN, max: KONTO_PASSWORT_MAX };
