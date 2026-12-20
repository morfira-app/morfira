import { z } from 'zod';

import { FEHLER_BEREICHE, statusberichtSchema, statusSchluesselSchema } from './statusbericht.js';

/**
 * **The support bundle** (ADR 0515) — a file with which someone from
 * outside can help with a fault without touching the server.
 *
 * Two tiers:
 *
 * - **neutral** — the status report (ADR 0513) and what troubleshooting needs beyond it:
 *   module switches, configuration **without values** (which login method, whether mail can be sent),
 *   thresholds, errors of the last seven days by day, kind and area, the latest errors with
 *   request ID. Like the report **without a free text field** — a caretaker with `bundle:read` may retrieve it.
 * - **protokolle** (logs) — in addition the messages from the error buffer (ADR 0144: redacted on write, routes
 *   masked). This tier **may contain personal data**; it is explicitly marked as such,
 *   only the instance admin downloads it, and every retrieval is in the audit log.
 *   It does not contain usernames either.
 */

export const SUPPORT_BUNDLE_FORMAT = 'morfiraBundle:1' as const;
export const SUPPORT_BUNDLE_STUFEN = ['neutral', 'protokolle'] as const;
export type SupportBundleStufe = (typeof SUPPORT_BUNDLE_STUFEN)[number];

const zeitpunktSchema = z.string().datetime({ offset: true });
const anzahlSchema = z.number().int().min(0);
const tagSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const fehlerKopf = {
  quelle: z.enum(['server', 'client']),
  art: statusSchluesselSchema,
  bereich: z.enum(FEHLER_BEREICHE),
};

export const supportBundleNeutralSchema = z
  .object({
    format: z.literal(SUPPORT_BUNDLE_FORMAT),
    stufe: z.literal('neutral'),
    erzeugtAm: zeitpunktSchema,
    bericht: statusberichtSchema,
    /** Instance-wide module switches (ADR 0034) — key and on/off. */
    module: z.record(statusSchluesselSchema, z.boolean()),
    /** Configuration without values: what is set up, never with what. */
    konfiguration: z
      .object({
        /** Active login methods — the fixed provider names (`konten`, `local`, `oidc`, `ldap`). */
        anmeldung: z.array(statusSchluesselSchema),
        https: z.boolean(),
        mailVersand: z.boolean(),
        sicherungEingerichtet: z.boolean(),
        alarmEmpfaenger: anzahlSchema,
        schwellen: z
          .object({
            plattenProzent: z.number().finite(),
            sicherungStunden: z.number().finite(),
            langsameQuelleMs: z.number().finite(),
          })
          .strict(),
      })
      .strict(),
    fehler7Tage: z.array(
      z.object({ tag: tagSchema, ...fehlerKopf, anzahl: anzahlSchema }).strict()
    ),
    /** The latest errors with their request ID — so that a helper can ask specifically about one. */
    letzteFehler: z
      .array(
        z
          .object({ at: zeitpunktSchema, ...fehlerKopf, requestId: z.string().uuid().nullable() })
          .strict()
      )
      .max(50),
  })
  .strict();

export const supportBundleProtokolleSchema = supportBundleNeutralSchema
  .extend({
    stufe: z.literal('protokolle'),
    /** **May contain personal data** — messages and stack heads from the error buffer. */
    protokolle: z
      .array(
        z
          .object({
            at: zeitpunktSchema,
            ...fehlerKopf,
            requestId: z.string().uuid().nullable(),
            route: z.string().max(500).nullable(),
            status: z.number().int().nullable(),
            meldung: z.string().max(4000),
            stack: z.string().max(8000).nullable(),
          })
          .strict()
      )
      .max(200),
  })
  .strict();

export type SupportBundleNeutral = z.infer<typeof supportBundleNeutralSchema>;
export type SupportBundleProtokolle = z.infer<typeof supportBundleProtokolleSchema>;
export type SupportBundle = SupportBundleNeutral | SupportBundleProtokolle;
