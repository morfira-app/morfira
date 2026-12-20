import { AppError } from '../../middleware/error-handler.js';

/**
 * Optimistic concurrency check (collaboration option 1, A3-compliant): compares the currently
 * stored `updated_at` of an object with the one the client saw when loading (`base`). If it
 * differs, someone else saved in the meantime → `409 CONFLICT`, instead of **silently overwriting**
 * the other state (today's full-PUT behavior, ADR 0027). If `base` is missing (older client
 * without a token), nothing is checked — backward compatible, no break for existing saves.
 * Pure/free of side effects (except the throw) — called as a chokepoint in the save transactions.
 *
 * `updated_at` is thus the conflict token for the fields the editor saves. A side route that only
 * changes fields outside of them (an action's webhook token) does **not** renew it — otherwise the
 * next save of the open editor would report a conflict that does not exist.
 */
export function assertNotStale(current: Date | string, base: string | undefined): void {
  if (base === undefined || base === '') return;
  const currentIso = (current instanceof Date ? current : new Date(current)).toISOString();
  const baseIso = new Date(base).toISOString();
  if (currentIso !== baseIso) {
    // `reason: 'stale'` distinguishes this conflict from the other 409s (identifier taken …): the
    // interface shows the translated sentence with a recommendation instead of the English raw message.
    throw new AppError(
      409,
      'CONFLICT',
      'This object was changed by someone else in the meantime — reload before saving.',
      { reason: 'stale' }
    );
  }
}
