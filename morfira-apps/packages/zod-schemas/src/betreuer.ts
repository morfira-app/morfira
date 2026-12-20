import { z } from 'zod';

/**
 * **Support provider of an instance** (ADR 0514) — a systems house, a
 * central IT or the manufacturer that may query the status report (ADR 0513).
 *
 * A caretaker is a record like an MCP access (ADR 0063): name, contact, token only as a hash,
 * permissions, expiry, revocation. `status:read` (observing) every caretaker has; `bundle:read`
 * (the neutral support bundle, ADR 0515) the customer adds. Interventions (maintenance window) come as
 * their own permission once they exist; a permission that unlocks nothing would be a
 * promise without content.
 */

export const BETREUER_SCOPES = ['status:read', 'bundle:read', 'wartung:act'] as const;
export type BetreuerScope = (typeof BETREUER_SCOPES)[number];

/** Longest validity of an access without renewal — after that the customer must renew it. */
export const BETREUER_HOECHSTENS_TAGE = 730;

/** Identifier at the start of every token — recognizable in configurations and secret scanners. */
export const BETREUER_TOKEN_PRAEFIX = 'mfb_';

export const createBetreuerSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    /** How the customer reaches the caretaker — hotline, contact person. Stands only in the instance. */
    kontakt: z.string().trim().max(200).optional(),
    expiresAt: z.string().datetime({ offset: true }).optional(),
    /** Additional permissions — `status:read` every caretaker has anyway. */
    scopes: z.array(z.enum(BETREUER_SCOPES)).max(BETREUER_SCOPES.length).optional(),
  })
  .strict();
export type CreateBetreuerInput = z.infer<typeof createBetreuerSchema>;

export interface BetreuerMeta {
  id: number;
  name: string;
  kontakt: string | null;
  scopes: BetreuerScope[];
  expiresAt: string | null;
  angelegtVon: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** How often the status report was retrieved — visible to the customer. */
  abrufe: number;
  revokedAt: string | null;
  /** Push to the caretaker (ADR 0516) — `null` if none is set up. */
  push: BetreuerPushStand | null;
  /** Maintenance (ADR 0518) — set only for caretakers with `wartung:act`. */
  wartung: BetreuerWartungStand | null;
}

// ── Push (ADR 0516) ─────────────────────────────────────────────────────────────────────────────

/** Address of the caretaker for push — `null` switches it off. */
export const betreuerPushSchema = z
  .object({
    url: z
      .string()
      .trim()
      .max(500)
      .url()
      .refine((u) => /^https?:\/\//i.test(u), 'only http(s)')
      .nullable(),
    /** The address is in the own network (VPN) — the SSRF protection allows exactly this host. */
    privat: z.boolean().default(false),
    /**
     * A secret that the caretaker specifies (its control center generated it, ADR 0517, F9). Without
     * it the instance generates one and shows it once.
     */
    geheimnis: z
      .string()
      .regex(/^[A-Za-z0-9_-]{32,128}$/, 'geheimnis: 32–128 characters A-Z a-z 0-9 _ -')
      .optional(),
  })
  .strict();
export type BetreuerPushInput = z.infer<typeof betreuerPushSchema>;

export interface BetreuerPushStand {
  url: string;
  privat: boolean;
  zuletztAm: string | null;
  zuletztOk: boolean | null;
  /** Key of the last failure (`http_503`, `nicht_erreichbar`, `zertifikat`, `abgelehnt`). */
  grund: string | null;
  fehlerInFolge: number;
}

// ── Maintenance window (ADR 0518) ─────────────────────────────────────────────────────────────

/** What a caretaker may do in the maintenance window — the customer freely chooses each action individually. */
export const WARTUNG_HANDLUNGEN = [
  'sicherung',
  'betriebsCheck',
  'bundleProtokolle',
  'alarmeZuruecksetzen',
  /** Via the return path to the host (ADR 0519): restart all containers of the bundle. */
  'neustart',
] as const;
export type WartungHandlung = (typeof WARTUNG_HANDLUNGEN)[number];

/** Longest duration of a window — after that it closes by itself. */
export const WARTUNG_HOECHSTENS_STUNDEN = 8;

export const wartungFensterSchema = z
  .object({
    stunden: z.number().int().min(1).max(WARTUNG_HOECHSTENS_STUNDEN),
    /** What for — appears in the customer's log, never goes out. */
    zweck: z.string().trim().min(1).max(200),
    handlungen: z.array(z.enum(WARTUNG_HANDLUNGEN)).min(1).max(WARTUNG_HANDLUNGEN.length),
  })
  .strict();
export type WartungFensterInput = z.infer<typeof wartungFensterSchema>;

export interface WartungFenster {
  id: number;
  zweck: string;
  handlungen: WartungHandlung[];
  geoeffnetVon: string;
  geoeffnetAm: string;
  endetAm: string;
}

export interface BetreuerWartungStand {
  totpEingerichtet: boolean;
  /** The currently open window — `null` if none is open. */
  fenster: WartungFenster | null;
}

export interface WartungProtokollEintrag {
  am: string;
  handlung: string;
  ok: boolean;
  /** Key of the failure (`code`, `kein_fenster`, `nicht_erlaubt`, `laeuft_schon` …). */
  grund: string | null;
}
