import { z } from 'zod';

/**
 * Local user accounts (ADR 0280). An account is a real
 * login with its own password — the counterpart to the dev login, which accepts any name with a
 * shared password.
 *
 * **The login name is the key.** Since ADR 0018 roles hang off the username
 * (`application_user_role.username`); an account with the same name takes them over without migration.
 * That is why the login name cannot be changed — only the display name.
 */

/** Letters, digits and `.` `_` `-` `@`; case does not matter when comparing. */
export const KONTO_LOGIN_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}._@-]{1,63}$/u;

/**
 * Password policy per NIST SP 800-63B: length instead of mandatory character classes. Ten characters are
 * the lower bound; 256 is enough as the upper bound (Argon2 handles any length, the cap only guards against
 * memory shenanigans).
 */
export const KONTO_PASSWORT_MIN = 10;
export const KONTO_PASSWORT_MAX = 256;

export const kontoLoginSchema = z
  .string()
  .trim()
  .regex(KONTO_LOGIN_PATTERN, 'login: 2–64 Zeichen, Buchstaben, Ziffern und . _ - @');

export const kontoPasswortSchema = z.string().min(KONTO_PASSWORT_MIN).max(KONTO_PASSWORT_MAX);

/**
 * The kind of an account (ADR 0328): a **person** logs in themselves; a **device** (shared
 * construction-site tablet) logs in once and then shows only the person picker — work is done
 * as the person who identifies themselves there with their PIN.
 */
export const KONTO_ARTEN = ['person', 'geraet'] as const;
export type KontoArt = (typeof KONTO_ARTEN)[number];

export const createKontoSchema = z
  .object({
    login: kontoLoginSchema,
    displayName: z.string().trim().max(200).optional(),
    /** Initial password; a person must change it at first login, a device need not. */
    password: kontoPasswortSchema,
    isAdmin: z.boolean().default(false),
    isSuperAdmin: z.boolean().default(false),
    kind: z.enum(KONTO_ARTEN).default('person'),
  })
  .refine((v) => v.kind === 'person' || (!v.isAdmin && !v.isSuperAdmin), {
    message: 'ein Gerät ist nie Admin',
    path: ['isAdmin'],
  });
export type CreateKontoInput = z.infer<typeof createKontoSchema>;

export const updateKontoSchema = z
  .object({
    displayName: z.string().trim().max(200).nullable().optional(),
    isAdmin: z.boolean().optional(),
    isSuperAdmin: z.boolean().optional(),
    locked: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');
export type UpdateKontoInput = z.infer<typeof updateKontoSchema>;

/** Reset the password as the admin — the owner must change it themselves afterwards. */
export const resetKontoPasswortSchema = z.object({ password: kontoPasswortSchema });
export type ResetKontoPasswortInput = z.infer<typeof resetKontoPasswortSchema>;

/** Change your own password (also the forced change after the first login). */
export const changeOwnPasswortSchema = z.object({
  currentPassword: z.string().min(1).max(KONTO_PASSWORT_MAX),
  newPassword: kontoPasswortSchema,
});
export type ChangeOwnPasswortInput = z.infer<typeof changeOwnPasswortSchema>;

// ── Device PIN (ADR 0328) ────────────────────────────────────────────────────────────────────────

/**
 * Four to eight digits (decision 2026-10-25): quick with gloves on the construction site.
 * Acceptable because the PIN only applies on a logged-in device, is no longer accepted after five failed attempts per device
 * and person, and never opens admin permissions.
 */
export const GERAET_PIN_MIN = 4;
export const GERAET_PIN_MAX = 8;
export const GERAET_PIN_PATTERN = new RegExp(`^\\d{${GERAET_PIN_MIN},${GERAET_PIN_MAX}}$`);

export const geraetPinSchema = z.string().regex(GERAET_PIN_PATTERN, 'PIN: 4–8 Ziffern');

/** The admin sets a person's PIN. */
export const setzePinSchema = z.object({ pin: geraetPinSchema });
export type SetzePinInput = z.infer<typeof setzePinSchema>;

/** Which people a device offers for selection (complete list, replaces the previous one). */
export const geraetPersonenSchema = z.object({
  personIds: z.array(z.number().int().positive()).max(200),
});
export type GeraetPersonenInput = z.infer<typeof geraetPersonenSchema>;

/** On the device: choose a person and confirm with PIN. */
export const geraetPinAnmeldungSchema = z.object({
  personId: z.number().int().positive(),
  pin: z.string().min(1).max(16),
});
export type GeraetPinAnmeldungInput = z.infer<typeof geraetPinAnmeldungSchema>;

/** On the device: unlock a locked PIN with your own password. */
export const geraetEntsperrenSchema = z.object({
  personId: z.number().int().positive(),
  password: z.string().min(1).max(KONTO_PASSWORT_MAX),
});
export type GeraetEntsperrenInput = z.infer<typeof geraetEntsperrenSchema>;
