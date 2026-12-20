import { Router } from 'express';

import { requireAuth, resolveLocale } from '../middleware/auth.js';
import { quickSearch } from '../services/quick-search.js';

/**
 * Quick search of the command palette (⌘K). One endpoint across apps, pages, actions and workflows;
 * the visibility of each hit is decided by `services/quick-search.ts` using the same
 * role logic as the rest of the platform (`roleAllows`, audit S-06).
 *
 * The help is deliberately left out: with `/api/help/search` it has its own German
 * full-text search with snippets; the palette calls both side by side and keeps the hits
 * separate, instead of throwing two different notions of relevance into one pot.
 */
export const searchRouter = Router();

searchRouter.get('/', requireAuth, async (req, res) => {
  const auth = req.auth!;
  const q = String(req.query['q'] ?? '');
  const data = await quickSearch(
    q,
    { isAdmin: auth.isAdmin, username: auth.username },
    resolveLocale(req)
  );
  res.json({ data });
});
