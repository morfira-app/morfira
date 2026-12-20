-- 216 — Start page per role (ADR 0330).
--
-- With the page permission a journeyman sees only part of the app — the start page of the app
-- (`application.meta.startPage`, ADR 0190) may not be visible to them at all, and “the first
-- menu page” would depend on the menu order. A role can therefore carry its own start page,
-- as a page shortcut like that of the app. If a person has several, the one of the highest level applies.
--
-- No foreign key: the shortcut of a page changes on renaming, and a version
-- rollback re-creates all pages. A start page that does not (or no longer) exist or that the person
-- may not see is skipped on opening.

BEGIN;

ALTER TABLE app.app_role ADD COLUMN IF NOT EXISTS start_page VARCHAR(200);

COMMIT;
