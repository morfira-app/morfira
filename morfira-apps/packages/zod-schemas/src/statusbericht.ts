import { z } from 'zod';

/**
 * **The status report of an instance** (ADR 0513) — the data contract
 * for what an instance gives about itself to a caretaker (IT service provider, central IT).
 *
 * It is deliberately **narrow**: only what is a number, timestamp, truth value or a key from
 * a fixed character set goes out. Spike V1 found, on a production instance, free text with app, connector and
 * user names in almost every source (`detail` of the operations check, alarm texts, error routes, cost centers)
 * — which is why there is **not a single free text field** here. Every string is either an enum or
 * bounded by a pattern; the schema is `.strict()` throughout, an unknown field is an
 * error, not a silent addition. Guard: `statusbericht-vertrag.test.ts` (searches the schema for every
 * string without a pattern).
 *
 * The overall status follows the **monitoring plugin convention** (`OK`/`WARNING`/`CRITICAL`/`UNKNOWN`,
 * code 0–3): Spike V4 showed that all six RMM tools examined integrate third-party applications only via a
 * script of their agent, and the script needs exactly this status and exit code.
 */

export const STATUSBERICHT_FORMAT = 'morfiraStatus:1' as const;

/** A key: technical identifier, not a sentence (check, reason, alarm, error kind, metric). */
export const statusSchluesselSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/);

/** A model in the form `@<connection>/<model>` (ADR 0065) — character set of an identifier. */
const modellSchluesselSchema = z.string().regex(/^[@A-Za-z0-9][A-Za-z0-9@._:/+-]{0,159}$/);

/** The software version: tag, commit or `dev+<commit>` (ADR 0048/0492). */
const versionSchema = z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,59}$/);

const zeitpunktSchema = z.string().datetime({ offset: true });
const anzahlSchema = z.number().int().min(0);
const zahlSchema = z.number().finite();

export const PLUGIN_STATUS = ['OK', 'WARNING', 'CRITICAL', 'UNKNOWN'] as const;
export type PluginStatus = (typeof PLUGIN_STATUS)[number];
/** Code per status per the monitoring plugin convention — also the exit code of a check script. */
export const PLUGIN_STATUS_CODE: Readonly<Record<PluginStatus, 0 | 1 | 2 | 3>> = {
  OK: 0,
  WARNING: 1,
  CRITICAL: 2,
  UNKNOWN: 3,
};

export const STATUSBERICHT_THEMEN = [
  'sicherheit',
  'sicherung',
  'benachrichtigung',
  'betrieb',
  'core',
  'updates',
] as const;
export const STATUSBERICHT_SCHWEREN = ['muss', 'sollte', 'info'] as const;
export const STATUSBERICHT_BEFUNDE = ['ok', 'warn', 'todo', 'unbekannt'] as const;

/**
 * Tiers instead of an exact number: for very small instances a caretaker who knows the staff
 * could attribute a number to a person (Spike V6, Scania/SRB). The tier says enough for
 * the calculation and too little for an inference.
 */
export const KONTEN_STUFEN = ['0', '1', '2-5', '6-20', '21-50', '51-200', '>200'] as const;
export type KontenStufe = (typeof KONTEN_STUFEN)[number];

/** Where an error occurred — the kind, never the path (a page path carries app and page names). */
export const FEHLER_BEREICHE = ['api', 'admin-api', 'mcp', 'seite', 'sonst'] as const;

/** Metrics of a check: only numbers and truth values under fixed keys. */
export const statusWerteSchema = z.record(
  statusSchluesselSchema,
  z.union([zahlSchema, z.boolean()])
);

const pruefungSchema = z
  .object({
    key: statusSchluesselSchema,
    thema: z.enum(STATUSBERICHT_THEMEN),
    schwere: z.enum(STATUSBERICHT_SCHWEREN),
    status: z.enum(STATUSBERICHT_BEFUNDE),
    grund: statusSchluesselSchema.optional(),
    werte: statusWerteSchema.optional(),
  })
  .strict();

const laufZahlenSchema = z.object({ gesamt: anzahlSchema, fehler: anzahlSchema }).strict();

const kiPostenSchema = z
  .object({
    aufrufe: anzahlSchema,
    eingabeTokens: anzahlSchema,
    ausgabeTokens: anzahlSchema,
    /** In the instance currency; `null` if no exchange rate is maintained for a part (ADR 0182). */
    kosten: zahlSchema.nullable(),
  })
  .strict();

const kiModellSchema = kiPostenSchema.extend({ modell: modellSchluesselSchema }).strict();
const kiArtSchema = kiPostenSchema.extend({ art: statusSchluesselSchema }).strict();

export const statusberichtSchema = z
  .object({
    format: z.literal(STATUSBERICHT_FORMAT),
    /** Random identifier of the instance — says nothing about the customer, only “the same as yesterday”. */
    instanz: z.string().uuid(),
    erzeugtAm: zeitpunktSchema,
    status: z.enum(PLUGIN_STATUS),
    statusCode: z.number().int().min(0).max(3),
    version: z
      .object({
        software: versionSchema,
        /** Number of the most recently applied migration (from `NNN_name.sql` only the number). */
        migration: anzahlSchema.nullable(),
        migrationenAusstehend: anzahlSchema.nullable(),
      })
      .strict(),
    pruefungen: z.array(pruefungSchema),
    ressourcen: z
      .object({
        platten: z.array(
          z
            .object({
              key: statusSchluesselSchema,
              gesamtBytes: anzahlSchema,
              freiBytes: anzahlSchema,
              belegtProzent: zahlSchema,
            })
            .strict()
        ),
        datenbankBytes: anzahlSchema,
        sicherungLokal: z
          .object({
            eingerichtet: z.boolean(),
            letzteAm: zeitpunktSchema.nullable(),
            alterStunden: zahlSchema.nullable(),
          })
          .strict(),
        sicherungExtern: z
          .object({
            gemeldet: z.boolean(),
            ok: z.boolean().nullable(),
            letzteAm: zeitpunktSchema.nullable(),
          })
          .strict(),
      })
      .strict(),
    laeufe24h: z
      .object({
        aktionen: laufZahlenSchema,
        workflows: laufZahlenSchema,
        eingangskanaeleGestaut: anzahlSchema,
        abfragenGestoert: anzahlSchema,
        loeschregelnGescheitert: anzahlSchema,
        auditLuecken: anzahlSchema,
        nachweisLuecken: anzahlSchema,
      })
      .strict(),
    fehler24h: z.array(
      z
        .object({
          quelle: z.enum(['server', 'client']),
          art: statusSchluesselSchema,
          bereich: z.enum(FEHLER_BEREICHE),
          anzahl: anzahlSchema,
        })
        .strict()
    ),
    /** Keys of the active operations alarms (`disk:backups`, `backup-age` …) — never their text. */
    alarme: z.array(statusSchluesselSchema),
    nutzung: z
      .object({
        apps: anzahlSchema,
        konten: z.enum(KONTEN_STUFEN),
        sitzungen: anzahlSchema,
      })
      .strict(),
    ki: z
      .object({
        zeitraumTage: anzahlSchema,
        waehrung: z.string().regex(/^[A-Z]{3}$/),
        gesamt: kiPostenSchema,
        heute: kiPostenSchema,
        /** `null` for small instances (coarsened, see `KONTEN_STUFEN`). */
        jeModell: z.array(kiModellSchema).nullable(),
        jeArt: z.array(kiArtSchema).nullable(),
      })
      .strict(),
  })
  .strict();

export type Statusbericht = z.infer<typeof statusberichtSchema>;
export type StatusberichtPruefung = z.infer<typeof pruefungSchema>;
export type StatusberichtKiPosten = z.infer<typeof kiPostenSchema>;
