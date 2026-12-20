import { Router } from 'express';
import { validateBody, audit, helpDocUpdateSchema } from './shared.js';
import type { HelpDocUpdateInput } from './shared.js';
import { assertHelpCategory, upsertHelpDoc } from '../../services/help.js';

/**
 * Help system, **writing** access. Stays under `/api/admin/help` (requireAuth +
 * requireAdmin): whoever changes the instance's documentation changes it for all users. Reading and
 * search, by contrast, are open under `/api/help` (`routes/help.ts`) — justification there.
 */
export const helpAdminRouter = Router();

// PUT /api/admin/help/:category/:typeKey — Hilfetext anlegen/aktualisieren (Upsert).
helpAdminRouter.put(
  '/help/:category/:typeKey',
  validateBody(helpDocUpdateSchema),
  async (req, res) => {
    const category = assertHelpCategory(String(req.params['category']));
    const typeKey = String(req.params['typeKey']);
    // `lang` defaults to German in the schema: a client from before AP6 keeps editing the German text.
    const { title, content, lang } = req.body as HelpDocUpdateInput;
    const username = req.auth!.username;

    const data = await upsertHelpDoc(category, typeKey, lang, { title, content }, username);

    await audit({
      username,
      action: 'update',
      objectType: 'help_doc',
      objectId: `${category}/${typeKey}/${lang}`,
      after: { title, lang },
    });

    res.json({ data });
  }
);
