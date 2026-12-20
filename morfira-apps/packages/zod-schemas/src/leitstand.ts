import { z } from 'zod';

import type { PluginStatus, Statusbericht } from './statusbericht.js';

/**
 * **The “Leitstand” (control center)** (ADR 0517) — the instances that report to
 * this Morfira. An IT service provider creates one entry per customer and receives an inbound address and
 * secret; the customer enters both on their side under Push (ADR 0516, F9).
 */

export const LEITSTAND_TOKEN_PRAEFIX = 'mfl_';

/** After this much silence an instance counts as stale — three missed beats of 15 minutes each. */
export const LEITSTAND_VERALTET_MINUTEN = 45;

/** How far the send time of a report may deviate from the local clock. */
export const LEITSTAND_ZEITFENSTER_MINUTEN = 10;

export const createLeitstandSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    kontakt: z.string().trim().max(200).optional(),
  })
  .strict();
export type CreateLeitstandInput = z.infer<typeof createLeitstandSchema>;

/** The state of an entry at a glance — `veraltet` (stale) and `wartet` (waiting) weigh as much as `CRITICAL`. */
export type LeitstandZustand = PluginStatus | 'wartet' | 'veraltet' | 'widerrufen';

export interface LeitstandInstanzMeta {
  id: number;
  name: string;
  kontakt: string | null;
  angelegtVon: string;
  createdAt: string;
  revokedAt: string | null;
  instanzKennung: string | null;
  zuletztAm: string | null;
  meldungen: number;
  status: PluginStatus | null;
  zustand: LeitstandZustand;
  version: string | null;
  /** Keys of the open checks from the latest report (must-have items first). */
  offen: string[];
  /** Active alarm keys — from alarm reports and the latest report. */
  alarme: string[];
  abgelehntAm: string | null;
  abgelehntGrund: string | null;
}

export interface LeitstandInstanzDetail extends LeitstandInstanzMeta {
  bericht: Statusbericht | null;
  berichtAm: string | null;
}
