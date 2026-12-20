import { Router } from 'express';

import { requireAuth, resolveLocale } from '../middleware/auth.js';
import { requireAppAccess } from '../middleware/rbac.js';
import {
  assertHelpCategory,
  assertHelpLanguage,
  getHelpDoc,
  helpLanguage,
  listHelpDocs,
  listPageHelp,
  searchHelpDocs,
} from '../services/help.js';
import { sichtbareSeiten } from '../services/seitenrecht/sichtbar.js';

/**
 * Help system, **read** access (ADR 0060). Until 2026-08-11 all of the help hung under
 * `/api/admin` — that is, behind `requireAdmin`. As a result, the very audience that
 * needs the knowledge saw nothing: an `editor` may build apps, but got no explanation for a
 * single building block. The help is **product documentation** (element options, examples, limits) — it
 * contains no instance data, no configuration, no content of others; there is nothing in it
 * that would justify a role barrier.
 *
 * Therefore: **read + search for everyone signed in**, writing stays admin-only
 * (`routes/admin/help.ts`) — whoever changes the instance's documentation changes it for everyone.
 * `requireAuth` stays, so that the help is not publicly on the network.
 *
 * Guard: `help-routes.test.ts` (non-admin reads, non-admin does not write).
 *
 * **Language (Mehrsprachigkeit AP6):** index, search and document come in the reader's language
 * (`resolveLocale`), a topic without a version in it in the other one; each row names its `lang`.
 */
export const helpRouter = Router();

helpRouter.use(requireAuth);

// GET /api/help — index of all help topics (without content): Help center and coverage view.
helpRouter.get('/', async (req, res) => {
  res.json({ data: await listHelpDocs(helpLanguage(resolveLocale(req))) });
});

// GET /api/help/search?q= — global full-text search across all help topics.
helpRouter.get('/search', async (req, res) => {
  res.json({
    data: await searchHelpDocs(String(req.query['q'] ?? ''), helpLanguage(resolveLocale(req))),
  });
});

// GET /api/help/pages/:appId — the page help of an app as a manual.
// MUST come before `/:category/:typeKey`: otherwise the catch-all route reads "pages" as a category
// and throws before this one gets its turn.
//
// Unlike the building block help, these texts belong to **one app** — only its members read them
// (ADR 0279). Until then signing in was enough: everyone saw the manual of every app, and a
// page help often describes exactly what a role should not see.
helpRouter.get('/pages/:appId', requireAppAccess, async (req, res) => {
  const appId = Number(req.params['appId']);
  if (!Number.isInteger(appId) || appId <= 0) {
    res.status(400).json({ code: 'BAD_REQUEST', message: 'appId muss eine Zahl sein' });
    return;
  }
  res.json({
    data: await listPageHelp(appId, await sichtbareSeiten(appId, req.auth!), resolveLocale(req)),
  });
});

// GET /api/help/:category/:typeKey[?lang=de|en] — read a help text. Without `lang` in the reader's
// language (else the other one); with `lang` exactly that version — the editor of each language.
helpRouter.get('/:category/:typeKey', async (req, res) => {
  const category = assertHelpCategory(String(req.params['category']));
  const exact = typeof req.query['lang'] === 'string' ? req.query['lang'] : null;
  const lang = exact !== null ? assertHelpLanguage(exact) : helpLanguage(resolveLocale(req));
  res.json({
    data: await getHelpDoc(category, String(req.params['typeKey']), lang, exact !== null),
  });
});
