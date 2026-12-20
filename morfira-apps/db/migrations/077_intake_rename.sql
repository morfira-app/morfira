-- Migration 077: generalize the document intake provider seam (email → generic intake)
-- Besides `imap`, the intake seam (ADR 0038) gets the file providers `filesystem` and `webdav`
-- (ADR 0040). Conceptually it is a “document intake”, not “email” — hence the table
-- is renamed along with its indexes and SERIAL sequence (analogous to 005_table_hierarchy_rename.sql), so that no
-- schema object keeps an outdated base name. Pure rename, NO data loss: existing
-- IMAP channels with their secret_ref/sync_state stay valid unchanged. Foreign keys follow the
-- table automatically.
BEGIN;

ALTER TABLE    IF EXISTS app.application_email_intake                RENAME TO application_intake;
ALTER INDEX    IF EXISTS app.application_email_intake_pkey           RENAME TO application_intake_pkey;
ALTER INDEX    IF EXISTS app.application_email_intake_app_id_name_key RENAME TO application_intake_app_id_name_key;
ALTER INDEX    IF EXISTS app.idx_application_email_intake_app        RENAME TO idx_application_intake_app;
ALTER SEQUENCE IF EXISTS app.application_email_intake_id_seq         RENAME TO application_intake_id_seq;

COMMIT;
