import { Router } from 'express';
import { requireSuperAdmin } from '../../middleware/auth.js';
import { AppError, audit } from './shared.js';
import {
  StylesheetError,
  MAX_SOURCE_BYTES,
  compileStylesheet,
} from '../../services/stylesheet-compile.js';
import {
  deleteStylesheet,
  getStylesheet,
  listStylesheets,
  saveStylesheet,
  setStylesheetActive,
} from '../../services/stylesheet-service.js';

/**
 * The pro door (ADR 0095) — CSS as a released artifact.
 *
 * **Super admin, not admin.** Free CSS is no longer a setting but a
 * level of trust: it can create and hide content, and thus lie about data. Whoever may build an
 * app may not thereby rewrite the look of the instance.
 */
export const stylesheetsRouter = Router();
stylesheetsRouter.use(requireSuperAdmin);

function parseAppId(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '' || raw === 'instance') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  return n;
}

/** `StylesheetError` is feedback to the person operating it, not a server error. */
function alsAppError(e: unknown): never {
  if (e instanceof StylesheetError) {
    throw new AppError(
      400,
      'STYLESHEET_INVALID',
      e.detail ? `${e.message}: ${e.detail}` : e.message
    );
  }
  throw e;
}

// GET /api/admin/stylesheets?appId=… — list of one scope (without appId: the instance).
stylesheetsRouter.get('/', async (req, res) => {
  res.json({ data: await listStylesheets(parseAppId(req.query['appId'])) });
});

// POST /api/admin/stylesheets — create. New means **off**: saving is not releasing.
stylesheetsRouter.post('/', async (req, res) => {
  const body = req.body as {
    appId?: unknown;
    name?: unknown;
    description?: unknown;
    source?: unknown;
  };
  if (typeof body.name !== 'string' || !body.name.trim()) {
    throw new AppError(400, 'BAD_REQUEST', 'name is required');
  }
  if (typeof body.source !== 'string') {
    throw new AppError(400, 'BAD_REQUEST', 'source is required');
  }
  try {
    const { stylesheet, warnings } = await saveStylesheet(
      {
        appId: parseAppId(body.appId),
        name: body.name.trim(),
        description: typeof body.description === 'string' ? body.description : null,
        source: body.source,
      },
      req.auth?.username
    );
    await audit({
      username: req.auth!.username,
      action: 'create',
      objectType: 'stylesheet',
      objectId: String(stylesheet.id),
      after: { name: stylesheet.name, appId: stylesheet.appId, hash: stylesheet.sourceHash },
    });
    res.status(201).json({ data: stylesheet, warnings });
  } catch (e) {
    alsAppError(e);
  }
});

// PUT /api/admin/stylesheets/:id — edit. The release state stays as it is.
stylesheetsRouter.put('/:id', async (req, res) => {
  const id = Number(req.params['id']);
  const vorher = await getStylesheet(id);
  if (!vorher) throw new AppError(404, 'NOT_FOUND', 'Stylesheet not found');
  const body = req.body as { name?: unknown; description?: unknown; source?: unknown };
  try {
    const { stylesheet, warnings } = await saveStylesheet(
      {
        id,
        appId: vorher.appId,
        name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : vorher.name,
        description: typeof body.description === 'string' ? body.description : vorher.description,
        source: typeof body.source === 'string' ? body.source : vorher.source,
      },
      req.auth?.username
    );
    await audit({
      username: req.auth!.username,
      action: 'update',
      objectType: 'stylesheet',
      objectId: String(id),
      before: { hash: vorher.sourceHash },
      after: { hash: stylesheet.sourceHash, active: stylesheet.isActive },
    });
    res.json({ data: stylesheet, warnings });
  } catch (e) {
    alsAppError(e);
  }
});

// POST /api/admin/stylesheets/:id/active { active } — release or revoke.
stylesheetsRouter.post('/:id/active', async (req, res) => {
  const id = Number(req.params['id']);
  const aktiv = (req.body as { active?: unknown }).active === true;
  const stylesheet = await setStylesheetActive(id, aktiv, req.auth?.username);
  if (!stylesheet) throw new AppError(404, 'NOT_FOUND', 'Stylesheet not found');
  // The release is the operation one must later be able to prove — hence with a checksum.
  await audit({
    username: req.auth!.username,
    action: aktiv ? 'activate' : 'deactivate',
    objectType: 'stylesheet',
    objectId: String(id),
    after: { name: stylesheet.name, appId: stylesheet.appId, hash: stylesheet.sourceHash },
  });
  res.json({ data: stylesheet });
});

stylesheetsRouter.delete('/:id', async (req, res) => {
  const id = Number(req.params['id']);
  const vorher = await getStylesheet(id);
  if (!vorher) throw new AppError(404, 'NOT_FOUND', 'Stylesheet not found');
  await deleteStylesheet(id);
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'stylesheet',
    objectId: String(id),
    before: { name: vorher.name, appId: vorher.appId, hash: vorher.sourceHash },
  });
  res.status(204).end();
});

/**
 * POST /api/admin/stylesheets/preview { appId, source } — compiles **without** saving.
 *
 * The reason for a route of its own: looking comes before releasing. Whoever had to save first to
 * see what happens would already have left the order that this is about.
 */
stylesheetsRouter.post('/preview', (req, res) => {
  const body = req.body as { appId?: unknown; source?: unknown };
  if (typeof body.source !== 'string') {
    throw new AppError(400, 'BAD_REQUEST', 'source is required');
  }
  try {
    const slug =
      typeof body.appId === 'string' && /^[a-z0-9-]+$/.test(body.appId) ? body.appId : null;
    const { compiled, warnings } = compileStylesheet(body.source, slug);
    res.json({ data: { compiled, warnings } });
  } catch (e) {
    alsAppError(e);
  }
});

// GET /api/admin/stylesheets/limits — what the compiler allows (the form displays it).
stylesheetsRouter.get('/limits', (_req, res) => {
  res.json({ data: { maxBytes: MAX_SOURCE_BYTES } });
});
