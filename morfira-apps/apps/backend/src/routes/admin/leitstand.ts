import { Router } from 'express';
import { createLeitstandSchema, type CreateLeitstandInput } from '@morfira/zod-schemas';

import { validateBody, AppError, audit, parseId } from './shared.js';
import {
  createLeitstand,
  getLeitstand,
  listLeitstand,
  revokeLeitstand,
} from '../../services/betreuung/leitstand.js';

/**
 * Administration of the Leitstand (ADR 0517) — admin-only like the whole `/api/admin` space. Creating issues
 * the entry address and secret exactly once; the audit log names the name, never both.
 */
export const leitstandAdminRouter = Router();

leitstandAdminRouter.get('/leitstand', async (_req, res) => {
  res.json({ data: await listLeitstand() });
});

leitstandAdminRouter.get('/leitstand/:id', async (req, res) => {
  const eintrag = await getLeitstand(parseId(req.params['id']));
  if (!eintrag) throw new AppError(404, 'NOT_FOUND', 'Entry not found.');
  res.json({ data: eintrag });
});

leitstandAdminRouter.post('/leitstand', validateBody(createLeitstandSchema), async (req, res) => {
  const input = req.body as CreateLeitstandInput;
  const { eintrag, token, geheimnis } = await createLeitstand(input, req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'create',
    objectType: 'leitstand_instanz',
    objectId: eintrag.id,
    after: { name: eintrag.name },
  });
  res.status(201).json({
    data: { ...eintrag, eingangsPfad: `/api/leitstand/eingang/${token}`, geheimnis },
  });
});

leitstandAdminRouter.delete('/leitstand/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const eintrag = await revokeLeitstand(id);
  if (!eintrag) throw new AppError(404, 'NOT_FOUND', 'Entry not found or already revoked.');
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'leitstand_instanz',
    objectId: id,
    before: { name: eintrag.name },
  });
  res.json({ data: eintrag });
});
