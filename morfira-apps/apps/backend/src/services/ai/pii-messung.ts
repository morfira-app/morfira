/**
 * Shared parts of the **measurement** in PII protection (ADR 0186, since ADR 0255 part of
 * `pii-schutz.ts`): the shape of the evidence, the upper limit of the characters searched and the
 * counter of failed detections. Measuring happens in every action except `off` — when pseudonymizing
 * just as in pure measure mode, with the same detection: the numbers in the "KI-Verbrauch" (AI usage)
 * tab mean the same in both cases.
 *
 * Counting happens **per call**: an agent sends its history again with every step, so an email
 * address from the first tool result counts again in every following step — it also goes out every
 * time (or rather its placeholder in its place).
 */

import type { PiiType } from '@morfira/builder-shared';

/**
 * Upper limit of the characters searched per call. Detection takes ~20 ms per 40k tokens (measured,
 * ADR 0186) and runs in the main process; no common context window holds a million characters
 * (~250k tokens). Above that, measure mode no longer searches (the measurement is then called
 * incomplete — never silently); a protecting call does not go out at all (ADR 0255).
 */
export const PII_MESS_GRENZE = 1_000_000;

export interface PiiMessung {
  /** Hits per type; only types with at least one hit. `null` if detection failed. */
  counts: Partial<Record<PiiType, number>> | null;
  /** Image and PDF blocks in the call — "file to external connection". */
  files: number;
  /** Detection failed or hit `PII_MESS_GRENZE` — the numbers are a lower bound. */
  incomplete: boolean;
}

let fehlgeschlagen = 0;

/**
 * Count a failed detection. It is counted (like audit S-14), otherwise a week without hits would
 * look like a week without data.
 */
export function zaehlePiiFehlschlag(): void {
  fehlgeschlagen += 1;
}

/** How often detection has failed since startup (metric like audit S-14). */
export function piiMeasureFailures(): number {
  return fehlgeschlagen;
}

/** Tests only. */
export function resetPiiMeasureFailures(): void {
  fehlgeschlagen = 0;
}
