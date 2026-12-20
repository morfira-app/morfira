-- Hard delete of an app (DELETE instead of soft delete): the DB must clean up all objects
-- belonging to the app itself. Most app-scoped tables already cascade
-- ON DELETE CASCADE (action/report/connector/secret/variable/record/resource/
-- user_role/access_request/notification, their children via the respective parent), and
-- audit_log deliberately keeps its entries (ON DELETE SET NULL).
--
-- Four edges of the page hierarchy were missing (they come from 001_page_system.sql, created before the
-- cascade convention):
--   1. application_page.app_id  → application   (was NO ACTION → blocked deleting the app)
--   2. application_page.parent_id → application_page (self-reference; subpage subtree)
--   3. application_page_version.page_id → application_page (version snapshots of the page)
--   4. application_page_element_template.app_id → application (had NO FK AT ALL → orphans)
-- The page's element/layout/UI rule already cascade via page_id and need nothing.
--
-- Constraint names come from the original table `page` (before the rename in 005);
-- a RENAME TO does not change FK constraint names.

BEGIN;

-- 1. application_page.app_id → application
ALTER TABLE app.application_page DROP CONSTRAINT IF EXISTS page_app_id_fkey;
ALTER TABLE app.application_page
  ADD CONSTRAINT page_app_id_fkey
  FOREIGN KEY (app_id) REFERENCES app.application(id) ON DELETE CASCADE;

-- 2. application_page.parent_id → application_page (self-reference)
ALTER TABLE app.application_page DROP CONSTRAINT IF EXISTS page_parent_id_fkey;
ALTER TABLE app.application_page
  ADD CONSTRAINT page_parent_id_fkey
  FOREIGN KEY (parent_id) REFERENCES app.application_page(id) ON DELETE CASCADE;

-- 3. application_page_version.page_id → application_page
ALTER TABLE app.application_page_version DROP CONSTRAINT IF EXISTS page_version_page_id_fkey;
ALTER TABLE app.application_page_version
  ADD CONSTRAINT page_version_page_id_fkey
  FOREIGN KEY (page_id) REFERENCES app.application_page(id) ON DELETE CASCADE;

-- 4. application_page_element_template.app_id → application (previously without FK)
ALTER TABLE app.application_page_element_template
  DROP CONSTRAINT IF EXISTS application_page_element_template_app_id_fkey;
ALTER TABLE app.application_page_element_template
  ADD CONSTRAINT application_page_element_template_app_id_fkey
  FOREIGN KEY (app_id) REFERENCES app.application(id) ON DELETE CASCADE;

COMMIT;
