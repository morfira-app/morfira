import { getInstanceSetting } from '../instance-settings.js';
import { logger } from '../../logger.js';

/**
 * Time and thresholds (ADR 0144, building block 6).
 *
 * There was **no time measure outside the debug path**: `durationMs` was only measured with
 * `collectDebug`, and no threshold distinguished "slow" from "normal". So "why does this take so
 * long" was a question without a number — and a slow source only stood out when someone complained.
 *
 * The threshold is an **instance setting** like `ops.diskAlertPercent` (ADR 0047), not an
 * env knob: it belongs to the operator, not to the deployment.
 */

export const DEFAULT_SLOW_SOURCE_MS = 2000;
/**
 * The **smallest** adjustable threshold. It is also the shortcut: a source that was
 * faster than that cannot break any threshold — then the setting does not even need to be
 * read. Without this shortcut every page load would ask the database per element.
 */
export const MIN_SLOW_SOURCE_MS = 100;
const SETTING_KEY = 'diagnostics.slowSourceMs';

/** How long a read value applies. A threshold rarely changes; otherwise every row asks again. */
const CACHE_MS = 60_000;

let zwischenwert: { wert: number; bis: number } | null = null;

/** Pure: the interpretation of the stored text (empty/nonsensical ⇒ default). */
export function parseSlowSourceMs(raw: string | null): number {
  const parsed = raw === null ? NaN : parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= MIN_SLOW_SOURCE_MS && parsed <= 120_000
    ? parsed
    : DEFAULT_SLOW_SOURCE_MS;
}

export async function readSlowSourceMs(
  getSetting: (key: string) => Promise<string | null> = getInstanceSetting,
  jetzt = Date.now()
): Promise<number> {
  if (zwischenwert && zwischenwert.bis > jetzt) return zwischenwert.wert;
  const wert = parseSlowSourceMs(await getSetting(SETTING_KEY));
  zwischenwert = { wert, bis: jetzt + CACHE_MS };
  return wert;
}

/** For tests only: discard the cached value. */
export function resetSlowSourceCache(): void {
  zwischenwert = null;
}

export interface LangsameQuelle {
  elementId: number;
  elementType: string;
  sourceType: string;
  durationMs: number;
  appId?: number;
  pageSlug?: string;
}

/**
 * A source above the threshold gets **one** log line — with the element identifier, so that it can be
 * attributed. Deliberately `warn`: whoever raises the level to get peace should still see the slow
 * sources. Fault tolerant: a diagnosis must not topple the page load.
 */
export async function meldeLangsameQuelle(info: LangsameQuelle): Promise<void> {
  // The shortcut first: below the smallest adjustable threshold there is nothing to report —
  // and nothing to look up.
  if (info.durationMs < MIN_SLOW_SOURCE_MS) return;
  try {
    const schwelle = await readSlowSourceMs();
    if (info.durationMs < schwelle) return;
    logger.warn({ ...info, thresholdMs: schwelle }, 'slow data source');
  } catch {
    // An unreadable setting is no reason to disturb the page load.
  }
}
