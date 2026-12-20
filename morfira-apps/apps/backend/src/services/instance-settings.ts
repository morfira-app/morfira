import { appearanceSchema, type Appearance } from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';

/**
 * Instance-wide settings changeable at runtime (table `instance_setting`, migration 053) —
 * the counterpart to the env-bound `config.ts`. Single tenant: one process ⇒ one authoritative set.
 */

/** Key of the default AI model (which Core model apps use when a call specifies none). */
export const AI_DEFAULT_MODEL_KEY = 'ai.default_model';

/** Cross-app branding of the multi-app system (header logo + system name). */
export const BRANDING_LOGO_KEY = 'branding.logo_url';
export const BRANDING_TITLE_KEY = 'branding.title';

/**
 * Presentation of the app switcher (`ui.app_switcher`). The tile bar on the left was hard-wired until 2026-08-11;
 * it permanently costs 56 px and works well as long as the icons speak and there are few
 * apps — for an instance with a single app it is simply wasted space.
 * Hence an **operator decision** per instance, not a hard assumption.
 */
export const UI_APP_SWITCHER_KEY = 'ui.app_switcher';

/**
 * Instance-wide appearance (`ui.appearance`, ADR 0091) — the default that every app inherits
 * as long as it says nothing of its own.
 *
 * **One key instead of eight (decision E6):** the set is read as a whole and written as a whole.
 * Eight single keys would be eight opportunities for a half state — an
 * instance that already has the accent color but not yet the neutral row looks worse
 * than one with neither.
 */
export const UI_APPEARANCE_KEY = 'ui.appearance';

/**
 * The app that opens when the installation is opened (`ui.start_app`, ADR 0352) — as an **identifier**, not as a
 * short code: the short code changes on renaming (ADR 0269), the identifier does not. Without an entry the
 * first app of the list opens as before.
 */
export const UI_START_APP_KEY = 'ui.start_app';
/**
 * Minutes without operation after which a session is signed out (ADR 0616). Not set = the default;
 * `0` = never. Shared devices keep their own, shorter limit (ADR 0328).
 */
export const AUTH_IDLE_MINUTES_KEY = 'auth.idle_minutes';
export const DEFAULT_IDLE_MINUTES = 60;
/**
 * The note at the end of e-mails an AI had a hand in (ADR 0618): `off` switches it off, nothing
 * stored means on. The same key `services/ai/ki-vermerk.ts` reads when a mail is sent.
 */
export const AI_MAIL_NOTICE_KEY = 'ai.mail_notice';
export const MAX_IDLE_MINUTES = 1440;

export const APP_SWITCHER_MODES = ['sidebar', 'sidebar-wide', 'dropdown', 'tabs', 'none'] as const;
export type AppSwitcherMode = (typeof APP_SWITCHER_MODES)[number];
export const DEFAULT_APP_SWITCHER_MODE: AppSwitcherMode = 'sidebar';

export interface InstanceBranding {
  logoUrl: string | null;
  title: string | null;
  /** Never `null`: an unknown/missing value falls back to the previous mode. */
  appSwitcher: AppSwitcherMode;
  /** Instance-wide appearance default; `null` as long as nothing is set. */
  appearance: Appearance | null;
  /**
   * Identifier of the start app; `null` = first app of the list. It goes to everyone signed in — whether they may
   * see the app is still decided solely by their app list (the shell only chooses from it).
   */
  startApp: number | null;
  /**
   * Sign out after this many minutes without operation (ADR 0616); `0` = never. Never `null`: an
   * unset or unreadable value is the default — a typo must not switch the protection off.
   */
  idleMinutes: number;
  /** Do e-mails an AI had a hand in carry a note at the end (ADR 0618)? On unless switched off. */
  aiMailNotice: boolean;
}

/**
 * Convert stored JSON text into a validated appearance. What does not pass the schema
 * counts as “not set”: a corrupted entry must not drag the UI down
 * — it then falls back to the defaults from `index.css`, and that is a usable state.
 */
export function parseAppearance(value: string | null): Appearance | null {
  if (!value) return null;
  try {
    const parsed = appearanceSchema.safeParse(JSON.parse(value));
    return parsed.success && Object.keys(parsed.data).length > 0 ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Map a stored value to an identifier; everything else counts as “not set”. */
export function parseStartApp(value: string | null): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

/** Map a stored value to minutes (0 … MAX_IDLE_MINUTES); everything else is the default. */
export function parseIdleMinutes(value: string | null): number {
  if (!value || !/^\d{1,4}$/.test(value.trim())) return DEFAULT_IDLE_MINUTES;
  const n = Number(value.trim());
  return n <= MAX_IDLE_MINUTES ? n : DEFAULT_IDLE_MINUTES;
}

/** Map a stored value to a valid mode (foreign value ⇒ default). */
export function parseAppSwitcherMode(value: string | null): AppSwitcherMode {
  return (APP_SWITCHER_MODES as readonly string[]).includes(value ?? '')
    ? (value as AppSwitcherMode)
    : DEFAULT_APP_SWITCHER_MODE;
}

/** Read the instance-wide branding (logo + title) — used by the header for every signed-in user. */
export async function getBranding(): Promise<InstanceBranding> {
  const [logoUrl, title, switcher, appearance, startApp, idle, mailNotice] = await Promise.all([
    getInstanceSetting(BRANDING_LOGO_KEY),
    getInstanceSetting(BRANDING_TITLE_KEY),
    getInstanceSetting(UI_APP_SWITCHER_KEY),
    getInstanceSetting(UI_APPEARANCE_KEY),
    getInstanceSetting(UI_START_APP_KEY),
    getInstanceSetting(AUTH_IDLE_MINUTES_KEY),
    getInstanceSetting(AI_MAIL_NOTICE_KEY),
  ]);
  return {
    logoUrl,
    title,
    appSwitcher: parseAppSwitcherMode(switcher),
    appearance: parseAppearance(appearance),
    startApp: parseStartApp(startApp),
    idleMinutes: parseIdleMinutes(idle),
    aiMailNotice: mailNotice !== 'off',
  };
}

/** Persist branding; an empty/cleared field deletes the setting (admin-only at the route layer). */
export async function setBranding(
  patch: {
    logoUrl?: string | null;
    title?: string | null;
    appSwitcher?: string | null;
    appearance?: Appearance | null;
    /** Checked by the caller (the app must exist); `null` deletes the setting. */
    startApp?: number | null;
    /** Checked by the caller (0 … MAX_IDLE_MINUTES); `null` deletes the setting (= default). */
    idleMinutes?: number | null;
    /** `false` switches the AI note in e-mails off; `true` or `null` deletes the setting (= on). */
    aiMailNotice?: boolean | null;
  },
  updatedBy?: string
): Promise<InstanceBranding> {
  const apply = async (key: string, value: string | null | undefined) => {
    if (value === undefined) return;
    const trimmed = value?.trim() ?? '';
    if (trimmed) await setInstanceSetting(key, trimmed, updatedBy);
    else await deleteInstanceSetting(key);
  };
  await apply(BRANDING_LOGO_KEY, patch.logoUrl);
  await apply(BRANDING_TITLE_KEY, patch.title);
  // The default is deleted instead of stored: this way “nothing set” stays indistinguishable from “deliberately set to
  // the default” — and a later change of the default takes effect everywhere.
  if (patch.appSwitcher !== undefined) {
    const mode = parseAppSwitcherMode(patch.appSwitcher);
    if (mode === DEFAULT_APP_SWITCHER_MODE) await deleteInstanceSetting(UI_APP_SWITCHER_KEY);
    else await setInstanceSetting(UI_APP_SWITCHER_KEY, mode, updatedBy);
  }
  // Same line as with branding: an empty set deletes the entry instead of storing `{}` —
  // “nothing set” and “deliberately set to default” should stay indistinguishable.
  if (patch.appearance !== undefined) {
    const geprueft = patch.appearance ? appearanceSchema.parse(patch.appearance) : null;
    if (geprueft && Object.keys(geprueft).length > 0) {
      await setInstanceSetting(UI_APPEARANCE_KEY, JSON.stringify(geprueft), updatedBy);
    } else {
      await deleteInstanceSetting(UI_APPEARANCE_KEY);
    }
  }
  if (patch.startApp !== undefined) {
    if (patch.startApp === null) await deleteInstanceSetting(UI_START_APP_KEY);
    else await setInstanceSetting(UI_START_APP_KEY, String(patch.startApp), updatedBy);
  }
  if (patch.aiMailNotice !== undefined) {
    if (patch.aiMailNotice === false)
      await setInstanceSetting(AI_MAIL_NOTICE_KEY, 'off', updatedBy);
    else await deleteInstanceSetting(AI_MAIL_NOTICE_KEY);
  }
  // The default is deleted instead of stored, like the switcher mode: a later change of the
  // default then takes effect everywhere it was never set deliberately.
  if (patch.idleMinutes !== undefined) {
    if (patch.idleMinutes === null || patch.idleMinutes === DEFAULT_IDLE_MINUTES) {
      await deleteInstanceSetting(AUTH_IDLE_MINUTES_KEY);
    } else {
      await setInstanceSetting(AUTH_IDLE_MINUTES_KEY, String(patch.idleMinutes), updatedBy);
    }
  }
  return getBranding();
}

/** Only http(s) and data:image URLs are accepted as a logo source (same line as per-app logos). */
export function isSafeLogoUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || /^data:image\//i.test(url);
}

export async function getInstanceSetting(key: string): Promise<string | null> {
  const res = await pool.query<{ value: string }>(
    'SELECT value FROM app.instance_setting WHERE key = $1',
    [key]
  );
  // Null-safe: if this setting (or the result) is not present, it counts as “not set”.
  return res?.rows?.[0]?.value ?? null;
}

/**
 * The **operator** of the instance (ADR 0420): the human who stands behind schedule jobs (backup,
 * retention, deadlines), the house key and webhooks without a responsible person of their own.
 * A sign-in name; `null` as long as nobody is named — then the evidence counts a gap.
 */
export const BETREIBER_KEY = 'ops.betreiber';

export async function betreiber(): Promise<string | null> {
  try {
    return (await getInstanceSetting(BETREIBER_KEY))?.trim() || null;
  } catch {
    // An error while reading must not topple any schedule job or any access — then simply without.
    return null;
  }
}

/**
 * May people create an access for their agent themselves (ADR 0423, E17)? Off by default:
 * a personal agent sends read data to its provider, and whether that is wanted in the house is
 * decided by the operator. When switched off, the existing personal accesses also no longer apply.
 */
export const PERSOENLICHE_ZUGAENGE_KEY = 'mcp.persoenliche_zugaenge';

export async function persoenlicheZugaengeErlaubt(): Promise<boolean> {
  try {
    return (await getInstanceSetting(PERSOENLICHE_ZUGAENGE_KEY)) === 'true';
  } catch {
    // When in doubt closed — a fundamental decision of the operator does not silently fall to “allowed”.
    return false;
  }
}

/**
 * The personal assistant (ADR 0546): may every person set up an assistant? Off by default;
 * when switched off, every set-up one also rests — the access on behalf no longer applies
 * (`mcp/client.ts`). A switch of its own: `mcp.persoenliche_zugaenge` decides on **foreign**
 * agents, this one on the built-in one (spike V1, finding F2).
 */
export const ASSISTENT_KEY = 'assistent.erlaubt';

export async function assistentErlaubt(): Promise<boolean> {
  try {
    return (await getInstanceSetting(ASSISTENT_KEY)) === 'true';
  } catch {
    return false;
  }
}

/**
 * Building from outside (ADR 0427, E34): may the agent of an instance admin build structure via MCP? Off by
 * default; when switched off, a granted build approval no longer applies either (`mcp/client.ts`).
 */
export const BAUEN_KEY = 'mcp.bauen';

export async function bauenErlaubt(): Promise<boolean> {
  try {
    return (await getInstanceSetting(BAUEN_KEY)) === 'true';
  } catch {
    return false;
  }
}

export async function setInstanceSetting(
  key: string,
  value: string,
  updatedBy?: string
): Promise<void> {
  await pool.query(
    `INSERT INTO app.instance_setting (key, value, updated_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [key, value, updatedBy ?? null]
  );
}

export async function deleteInstanceSetting(key: string): Promise<void> {
  await pool.query('DELETE FROM app.instance_setting WHERE key = $1', [key]);
}
