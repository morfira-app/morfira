import { z } from 'zod';

/**
 * The polling trigger of a workflow (ADR 0445): on a beat the
 * platform calls a **reading** operation of an HTTP connector (ADR 0439), remembers per workflow how
 * far it has read, and starts a run per new element (or per batch). For instances without a
 * public address the only way to hear about new things from a counterpart (E6).
 *
 * Trigger type `poll` (UI: “Abfrage” (polling)). The name says what happens — the platform **asks**;
 * `cron` starts a workflow without data, `event` listens on the own bus.
 *
 * **Delivery “at least once”** (E13): an element can get a run twice (overlap,
 * memory list full, state reset, the counterpart delivers it again). A flow must
 * tolerate that; the platform does not promise “exactly once”.
 *
 * The **declaration** lives in `workflow.trigger_config` and travels with the version (versions); the
 * **state** (marker, follow-up address, seen identifiers) lives in a separate table and never travels.
 */

/** Beat: never under one minute (ADR 0445 § beat), at most one day. */
export const ABFRAGE_TAKT_MIN_S = 60;
export const ABFRAGE_TAKT_MAX_S = 86_400;
export const ABFRAGE_TAKT_VORGABE_S = 300;
/** Elements per call: default and upper limit. More comes at the next beat. */
export const ABFRAGE_ELEMENTE_VORGABE = 100;
export const ABFRAGE_ELEMENTE_MAX = 500;
/** Pages per call (paging): default and upper limit. */
export const ABFRAGE_SEITEN_VORGABE = 10;
export const ABFRAGE_SEITEN_MAX = 50;
/** Overlap of the timestamp marker against clock deviation (seconds). */
export const ABFRAGE_UEBERLAPPUNG_VORGABE_S = 120;
export const ABFRAGE_UEBERLAPPUNG_MAX_S = 3_600;
/** Maximum number of remembered identifiers per workflow — the oldest drop out. */
export const ABFRAGE_GESEHEN_MAX = 5_000;

/** Parameter types that can hold a timestamp marker (trigger and recommendation of an operation). */
export const POLL_MARKER_PARAM_TYPES = ['datetime', 'date', 'text', 'number'] as const;

/** Local time of the platform (ADR 0259) — default for zoneless timestamps. */
export const ABFRAGE_ZONE_VORGABE = 'Europe/Berlin';

function gueltigeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Key of an operation parameter (as in `connector-operation.ts`). */
const PARAM_KEY = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,59}$/, 'parameter key: lower-case letters, digits and underscore');
/** A path in an element or in the response (`fields.updated`, `@odata.deltaLink`). */
const PFAD = z.string().trim().min(1).max(200);

/**
 * State kind 1 — **timestamp marker**: the highest seen value of `field` goes back as parameter `param`
 * to the operation, `overlapSeconds` earlier (clock deviation, late-written elements).
 * Duplicates at the overlap are caught by the identifier (`idField`) together with the timestamp — an
 * element that changes again afterwards comes again. The operation must sort **ascending** by
 * `field` (Jira `ORDER BY updated ASC`), otherwise at a reached limit nothing
 * safe can advance — the trigger then stops.
 */
export const pollStateTimestampSchema = z
  .object({
    kind: z.literal('timestamp'),
    field: PFAD,
    param: PARAM_KEY,
    idField: PFAD,
    overlapSeconds: z
      .number()
      .int()
      .min(0)
      .max(ABFRAGE_UEBERLAPPUNG_MAX_S)
      .default(ABFRAGE_UEBERLAPPUNG_VORGABE_S),
    /**
     * How a timestamp **without** a time zone is to be read (`2026-11-12 10:00`, IANA name).
     * Default: the platform's local time — in this time an operation also inserts its date values
     * (ADR 0439, Ä11), so outbound and return path match. A plain calendar date counts as the
     * whole day in this zone.
     */
    timeZone: z
      .string()
      .min(1)
      .max(64)
      .refine(gueltigeZone, 'timeZone must be an IANA time zone, e.g. Europe/Berlin or UTC')
      .default(ABFRAGE_ZONE_VORGABE),
  })
  .strict();

/**
 * State kind 2 — **follow-up address/delta marker**: the last page of a round names under `deltaPath`
 * where it continues “since last time” (Graph `@odata.deltaLink`). Without `deltaParam` it is an
 * **address** (on the connector's origin, stored without login), with `deltaParam` a
 * **marker** that goes into this parameter on the next call. Paging only via `nextUrl`.
 */
export const pollStateDeltaSchema = z
  .object({
    kind: z.literal('delta'),
    deltaPath: PFAD,
    deltaParam: PARAM_KEY.optional(),
  })
  .strict();

/**
 * State kind 3 — **identifiers of elements already seen**: the operation returns a list; new is whatever
 * whose `idField` is not yet in the memory list (at most `ABFRAGE_GESEHEN_MAX`, the oldest
 * drop out).
 */
export const pollStateSeenIdsSchema = z
  .object({
    kind: z.literal('seen_ids'),
    idField: PFAD,
  })
  .strict();

export const pollStateSchema = z.discriminatedUnion('kind', [
  pollStateTimestampSchema,
  pollStateDeltaSchema,
  pollStateSeenIdsSchema,
]);
export type PollState = z.infer<typeof pollStateSchema>;
export type PollStateKind = PollState['kind'];

export const POLL_DELIVERY = ['item', 'batch'] as const;
export type PollDelivery = (typeof POLL_DELIVERY)[number];
/** First call: `from_now` only sets the state (safe default), `all` delivers what exists. */
export const POLL_FIRST_RUN = ['from_now', 'all'] as const;
export type PollFirstRun = (typeof POLL_FIRST_RUN)[number];

export const workflowPollTriggerSchema = z
  .object({
    /** App whose connectors the trigger sees (like `targetAppId`) — if missing, only instance-wide ones. */
    appId: z.number().int().positive().optional(),
    httpConnectorId: z.number().int().positive(),
    operation: PARAM_KEY,
    /** Values of the parameters — templates as with the `connector_call` step (`${app.X}`). */
    params: z.record(z.string().max(2000)).optional(),
    intervalSeconds: z
      .number()
      .int()
      .min(ABFRAGE_TAKT_MIN_S)
      .max(ABFRAGE_TAKT_MAX_S)
      .default(ABFRAGE_TAKT_VORGABE_S),
    delivery: z.enum(POLL_DELIVERY).default('item'),
    firstRun: z.enum(POLL_FIRST_RUN).default('from_now'),
    maxItems: z.number().int().min(1).max(ABFRAGE_ELEMENTE_MAX).default(ABFRAGE_ELEMENTE_VORGABE),
    maxPages: z.number().int().min(1).max(ABFRAGE_SEITEN_MAX).default(ABFRAGE_SEITEN_VORGABE),
    state: pollStateSchema,
  })
  // Strict: a typo (`intervalSecond`) would otherwise vanish silently, and the beat would be the default.
  .strict()
  .superRefine((t, ctx) => {
    // The trigger sets the marker — an own value beside it would be a second, contradictory one.
    const gesetzt =
      t.state.kind === 'timestamp'
        ? t.state.param
        : t.state.kind === 'delta'
          ? t.state.deltaParam
          : undefined;
    if (gesetzt !== undefined && t.params && Object.hasOwn(t.params, gesetzt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['params', gesetzt],
        message: `parameter '${gesetzt}' receives the marker of the trigger — it cannot also have a value`,
      });
    }
  });
export type WorkflowPollTrigger = z.infer<typeof workflowPollTriggerSchema>;
export type WorkflowPollTriggerInput = z.input<typeof workflowPollTriggerSchema>;
