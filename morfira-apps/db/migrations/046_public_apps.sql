-- 046_public_apps.sql
-- C1: public/anonymous app release (read-only). So far every access requires login
-- (requireAuth, bearer-only). This opt-in flag allows marking an app as publicly readable —
-- served exclusively through the separate, read-only `publicRouter` (/api/public/*),
-- which has NO requireAuth, resolves anonymously with isAdmin=false + enforceReadOnly and knows no writes/
-- no actions/no admin access. Default is NOT public (security: opt-in per app).

BEGIN;

ALTER TABLE app.application
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT false;

COMMIT;
