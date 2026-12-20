-- 127_help_design_kategorie.sql
-- ADR 0088: the help gets its fifth category
-- `design` — guides for good building (page anatomy, element choice, language, theme), which
-- travel through the same pipeline as the building-block knowledge (specs → generator → docs/help →
-- app.help_doc, ADR 0060) and thereby reach all four delivery channels: HelpDialog/Help center,
-- builder agent (get_config_help/search_help), MCP (apps_help) and the skill export.
--
-- The CHECK constraint from mig. 073 only knew the four building-block categories — without this
-- extension the table rejected every design seed.

ALTER TABLE app.help_doc DROP CONSTRAINT IF EXISTS help_doc_category_check;
ALTER TABLE app.help_doc ADD CONSTRAINT help_doc_category_check
  CHECK (category IN ('element', 'action_step', 'report_block', 'workflow_step', 'design'));
