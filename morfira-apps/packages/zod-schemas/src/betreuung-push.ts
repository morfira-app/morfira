import { z } from 'zod';

import { statusberichtSchema, statusSchluesselSchema } from './statusbericht.js';

/**
 * **A push message to a caretaker** (ADR 0516) — what the instance sends on its own to the address
 * of a caretaker. The contract from ADR 0513 still holds: a status report travels unchanged,
 * an alarm only as a **key** with state, never with its text (which names channels, tables and
 * foreign error texts, spike V1).
 *
 * The raw body is signed with HMAC-SHA256 in the header `X-Hub-Signature-256: sha256=<hex>` — the
 * form that GitHub uses and that Morfira's webhook inbound can check (ADR 0441). Against
 * replaying an old message the body carries `gesendetAm`; a recipient discards what is too old.
 */

export const PUSH_FORMAT = 'morfiraPush:1' as const;
export const PUSH_SIGNATUR_KOPF = 'X-Hub-Signature-256';

const kopf = {
  format: z.literal(PUSH_FORMAT),
  instanz: z.string().uuid(),
  gesendetAm: z.string().datetime({ offset: true }),
};

export const pushNutzlastSchema = z.discriminatedUnion('art', [
  z.object({ ...kopf, art: z.literal('status'), bericht: statusberichtSchema }).strict(),
  /** Triggered by the customer (“Test senden”, send test) — the same report, so that the recipient checks the whole path. */
  z.object({ ...kopf, art: z.literal('test'), bericht: statusberichtSchema }).strict(),
  z
    .object({
      ...kopf,
      art: z.literal('alarm'),
      alarm: z
        .object({ key: statusSchluesselSchema, zustand: z.enum(['aktiv', 'behoben']) })
        .strict(),
    })
    .strict(),
]);
export type PushNutzlast = z.infer<typeof pushNutzlastSchema>;
