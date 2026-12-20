BEGIN;

-- Rename page-content tables so every name encodes the full object hierarchy
-- (application → page → element → template). Foreign keys follow their tables
-- automatically; we also rename the explicitly-named indexes and the SERIAL
-- sequences so no schema object keeps a stale base name.
--
-- Global, app-/page-independent tables stay flat: app.application (root),
-- app.config_schema (editor meta schema), app.user_session.

-- ── Tables ──────────────────────────────────────────────────────────────────
ALTER TABLE IF EXISTS app.page             RENAME TO application_page;
ALTER TABLE IF EXISTS app.page_element     RENAME TO application_page_element;
ALTER TABLE IF EXISTS app.element_template RENAME TO application_page_element_template;
ALTER TABLE IF EXISTS app.page_layout      RENAME TO application_page_layout;
ALTER TABLE IF EXISTS app.ui_rule          RENAME TO application_page_ui_rule;
ALTER TABLE IF EXISTS app.page_version     RENAME TO application_page_version;

-- ── Indexes ─────────────────────────────────────────────────────────────────
ALTER INDEX IF EXISTS app.idx_page_meta           RENAME TO idx_application_page_meta;
ALTER INDEX IF EXISTS app.idx_page_element_page   RENAME TO idx_application_page_element_page;
ALTER INDEX IF EXISTS app.idx_page_element_type   RENAME TO idx_application_page_element_type;
ALTER INDEX IF EXISTS app.idx_page_element_config RENAME TO idx_application_page_element_config;
ALTER INDEX IF EXISTS app.idx_page_version_page   RENAME TO idx_application_page_version_page;

-- ── Sequences (SERIAL primary keys) ─────────────────────────────────────────
ALTER SEQUENCE IF EXISTS app.page_id_seq             RENAME TO application_page_id_seq;
ALTER SEQUENCE IF EXISTS app.page_element_id_seq     RENAME TO application_page_element_id_seq;
ALTER SEQUENCE IF EXISTS app.element_template_id_seq RENAME TO application_page_element_template_id_seq;
ALTER SEQUENCE IF EXISTS app.page_layout_id_seq      RENAME TO application_page_layout_id_seq;
ALTER SEQUENCE IF EXISTS app.ui_rule_id_seq          RENAME TO application_page_ui_rule_id_seq;
ALTER SEQUENCE IF EXISTS app.page_version_id_seq     RENAME TO application_page_version_id_seq;

COMMIT;
