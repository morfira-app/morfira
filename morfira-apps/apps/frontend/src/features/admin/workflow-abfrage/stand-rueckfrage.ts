import type { TFunction } from 'i18next';

import { apiErrorLine } from '../../../lib/api-error-text.js';
import { ApiClientError } from '../../../lib/api-client.js';
import type { ConfirmFn } from '../../shared/ConfirmProvider.js';

/**
 * Saving or restoring changed what the state of a poll on a schedule refers to (ADR 0445,
 * M2) — the server demands the explicit `resetPollState`.
 */
export function standZuruecksetzenNoetig(err: unknown): boolean {
  return err instanceof ApiClientError && err.code === 'POLL_STATE_RESET_REQUIRED';
}

/**
 * The same warning as “Stand zurücksetzen” (reset state) — a reset by saving or restoring
 * starts “from now on”. The button says what it does (K-d).
 */
export function bestaetigeStandZuruecksetzen(
  frage: ConfirmFn,
  t: TFunction,
  wie: 'speichern' | 'zurueckholen' = 'speichern'
): Promise<boolean> {
  return frage({
    title: t('workflows.poll.resetOnSaveTitle'),
    text: t('workflows.poll.resetOnSaveText'),
    confirmLabel: t(
      wie === 'zurueckholen'
        ? 'workflows.poll.resetOnRestoreConfirm'
        : 'workflows.poll.resetOnSaveConfirm'
    ),
  });
}

/** Reasons that the server names in `details.grund` on 409 and that the UI translates. */
const GRUENDE = new Set(['workflow_aus', 'abfrage_laeuft', 'pause', 'kein_element']);

/**
 * An error message of the server in the UI's language (K4, K-d): 409 responses carry `details.grund`,
 * the server's sentence is for tools and logs.
 */
export function abfrageFehlertext(e: unknown, t: TFunction, zeit?: (v: string) => string): string {
  const details =
    e instanceof ApiClientError
      ? (e.details as { grund?: unknown; pauseBis?: unknown } | undefined)
      : undefined;
  const grund = details?.grund;
  if (typeof grund === 'string' && GRUENDE.has(grund)) {
    const bis = typeof details?.pauseBis === 'string' ? details.pauseBis : '';
    return t(`workflows.poll.conflict.${grund}`, { zeit: zeit && bis ? zeit(bis) : bis });
  }
  return apiErrorLine(e, t);
}

/** The remote system asked for a pause (409 `grund: 'pause'`, K-a). */
export function pauseVerlangt(e: unknown): string | null {
  if (!(e instanceof ApiClientError)) return null;
  const d = e.details as { grund?: unknown; pauseBis?: unknown } | undefined;
  return d?.grund === 'pause' && typeof d.pauseBis === 'string' ? d.pauseBis : null;
}
