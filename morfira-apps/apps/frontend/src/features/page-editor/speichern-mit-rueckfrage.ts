import { ApiClientError } from '../../lib/api-client.js';

/** A save conflict in the sense of `assertNotStale`: someone else saved this page in the meantime. */
export function istVeraltet(err: unknown): boolean {
  return (
    err instanceof ApiClientError &&
    err.code === 'CONFLICT' &&
    (err.details as { reason?: unknown } | undefined)?.reason === 'stale'
  );
}

/**
 * Saves; on a save conflict it asks whether to save anyway (README limitation “if two people save
 * the same page, the second has to reload”, fixed 2026-12). Saving anyway sends no concurrency token
 * — the other state stays in the version history. Returns the error to show, or `null`.
 */
export async function speichernMitRueckfrage(
  speichern: (ueberschreiben: boolean) => Promise<void>,
  fragen: () => Promise<boolean>
): Promise<unknown> {
  try {
    await speichern(false);
    return null;
  } catch (err) {
    if (!istVeraltet(err) || !(await fragen())) return err;
  }
  try {
    await speichern(true);
    return null;
  } catch (err) {
    return err;
  }
}
