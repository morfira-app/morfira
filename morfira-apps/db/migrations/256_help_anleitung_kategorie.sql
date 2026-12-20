-- 256_help_anleitung_kategorie.sql
-- Help category “Anleitungen” (guides) (ADR 0426): step-by-step ways for setting up — first
-- “Agenten anbinden” (connect agents). Unlike the design and industry guides
-- not for building, but for people who connect Morfira to something outside.

BEGIN;

ALTER TABLE app.help_doc DROP CONSTRAINT IF EXISTS help_doc_category_check;
ALTER TABLE app.help_doc ADD CONSTRAINT help_doc_category_check
  CHECK (category IN ('element', 'action_step', 'report_block', 'workflow_step', 'design', 'branche', 'anleitung'));

COMMIT;
