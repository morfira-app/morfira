import { Router } from 'express';

import { AppError } from '../middleware/error-handler.js';
import type { ErrorCode } from '../middleware/error-codes.js';
import {
  ABLEHNUNG_STATUS,
  empfangeMeldung,
  type LeitstandAblehnung,
} from '../services/betreuung/leitstand.js';

/**
 * **Intake of the control center** (ADR 0517) — `POST /api/leitstand/eingang/:token`.
 *
 * No user JWT: the token names the entry, the signature proves the sender. The raw body
 * is available via the JSON parser's `verify` callback (`middleware/raw-body.ts`), because the
 * signature applies to exactly these bytes. Accepted is 204; a rejection names only the code — the control center
 * shows the reason on the entry.
 */
export const leitstandRouter = Router();

const CODE: Record<LeitstandAblehnung, ErrorCode> = {
  unbekannt: 'NOT_FOUND',
  signatur: 'UNAUTHORIZED',
  vertrag: 'VALIDATION_ERROR',
  zeitfenster: 'CONFLICT',
  wiederholung: 'CONFLICT',
  andere_instanz: 'CONFLICT',
};

leitstandRouter.post('/eingang/:token', async (req, res) => {
  const raw = req.params['token'];
  const token = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
  const roh = req.rawBody;
  if (!roh) throw new AppError(422, 'VALIDATION_ERROR', 'JSON body expected');
  const ergebnis = await empfangeMeldung(token, roh, req.headers);
  if (!ergebnis.ok) {
    throw new AppError(ABLEHNUNG_STATUS[ergebnis.grund], CODE[ergebnis.grund], 'Message rejected');
  }
  res.status(204).end();
});
