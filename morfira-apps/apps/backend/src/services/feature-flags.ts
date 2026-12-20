import { AppError } from '../middleware/error-handler.js';
import {
  deleteInstanceSetting,
  getInstanceSetting,
  setInstanceSetting,
} from './instance-settings.js';

/**
 * Instance-wide feature/module switches — the operator-side "big lever": whole subsystems can be
 * turned off per deployment (e.g. "no LLM", "no public apps") without touching the core. Like
 * branding they are data in `instance_setting` (single-tenant: one process ⇒ one authoritative
 * set), maintained admin-only.
 *
 * **Opt-out semantics:** the default is always **on** (`true`); only an explicitly stored `'false'`
 * turns it off. That way an existing instance behaves unchanged as long as nobody turns anything
 * off, and a missing/deleted entry means "enabled" (no migration seed needed).
 *
 * It is enforced per module at **one** chokepoint (no scattered `if`): AI in the LLM facade
 * (`llm-client`), public apps in the `publicRouter`, end-user uploads at the upload route, skills
 * on activation, remote care at the router `/api/betreuung` (ADR 0514 — there the switch is the
 * master switch: on from the factory, but effective only once a caretaker is entered).
 */

/** Switchable modules. New switch = entry here + one `assertFeatureEnabled` call at the chokepoint. */
export const FEATURE_KEYS = [
  'ai',
  'publicApps',
  'fileUploads',
  'skills',
  'dbConsole',
  'intake',
  'retention',
  'backups',
  'betreuung',
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type FeatureFlags = Record<FeatureKey, boolean>;

/** Human-readable label per module — only for the error message (UI texts go through i18n). */
const FEATURE_LABELS: Record<FeatureKey, string> = {
  ai: 'AI',
  publicApps: 'Public apps',
  fileUploads: 'File uploads',
  skills: 'Skills',
  dbConsole: 'Database console',
  intake: 'Document intake',
  retention: 'Data retention',
  backups: 'Backups',
  betreuung: 'Remote care',
};

const PREFIX = 'features.';
function settingKey(key: FeatureKey): string {
  return `${PREFIX}${key}`;
}

export function isFeatureKey(k: string): k is FeatureKey {
  return (FEATURE_KEYS as readonly string[]).includes(k);
}

/** A module is active unless `'false'` is explicitly stored (opt-out default). */
export async function isFeatureEnabled(key: FeatureKey): Promise<boolean> {
  return (await getInstanceSetting(settingKey(key))) !== 'false';
}

/** All flags in one call — for the UI (`/api/features`) and the admin editor. */
export async function getFeatureFlags(): Promise<FeatureFlags> {
  const entries = await Promise.all(
    FEATURE_KEYS.map(async (k) => [k, await isFeatureEnabled(k)] as const)
  );
  return Object.fromEntries(entries) as FeatureFlags;
}

/** Throws 403 `FEATURE_DISABLED` if the module is turned off instance-wide — the chokepoint guard. */
export async function assertFeatureEnabled(key: FeatureKey): Promise<void> {
  if (!(await isFeatureEnabled(key))) {
    throw new AppError(
      403,
      'FEATURE_DISABLED',
      `${FEATURE_LABELS[key]} is disabled for this instance`
    );
  }
}

/**
 * Sets the passed flags (admin-only at the route). `true` = default ⇒ the entry is deleted (the
 * table stays lean), `false` = explicitly off. Flags not passed stay unchanged.
 */
export async function setFeatureFlags(
  patch: Partial<FeatureFlags>,
  updatedBy?: string
): Promise<FeatureFlags> {
  for (const key of FEATURE_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value) await deleteInstanceSetting(settingKey(key));
    else await setInstanceSetting(settingKey(key), 'false', updatedBy);
  }
  return getFeatureFlags();
}
