import { Router } from 'express';
import { getActiveCss } from '../services/stylesheet-service.js';

/**
 * Delivery of the released stylesheets (ADR 0095).
 *
 * **As a route of its own with `text/css` and not as a `<style>` block in the bootstrap:** the browser may
 * cache it (ETag on the checksum), and it falls under `styleSrc: 'self'` instead of under
 * `'unsafe-inline'` — the pro door thus does not loosen the CSP but opens the way to strike
 * `'unsafe-inline'` entirely later (spike V6).
 *
 * **Reachable without sign-in**, because the public view also needs its look. Only the compiled CSS of a
 * **released** artifact is exposed — no source text, no list, no names.
 */
export const appearanceRouter = Router();

appearanceRouter.get('/stylesheet.css', async (req, res) => {
  const roh = req.query['app'];
  const slug = typeof roh === 'string' && /^[a-z0-9-]{1,64}$/.test(roh) ? roh : null;
  const { css, etag } = await getActiveCss(slug);

  res.type('text/css; charset=utf-8');
  res.setHeader('ETag', etag);
  // Short, but not zero: a release should arrive without a hard reload, and the ETag makes
  // the repeat fetch cheap.
  res.setHeader('Cache-Control', 'private, max-age=60, must-revalidate');
  if (req.headers['if-none-match'] === etag) {
    res.status(304).end();
    return;
  }
  res.send(css);
});
