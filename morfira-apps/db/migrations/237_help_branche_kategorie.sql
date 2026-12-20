-- 237_help_branche_kategorie.sql
-- Help gets the sixth category `branche` (industry) — industry guides (demo finding U17, ADR 0398):
-- what the terms of an industry mean (MHD and consumption date, § 35a EStG, HOAI work phases)
-- and what follows from it for the data model. They travel through the same pipeline as the design guides
-- (mig. 127, ADR 0088). Without this extension the CHECK rejected every branche seed.

ALTER TABLE app.help_doc DROP CONSTRAINT IF EXISTS help_doc_category_check;
ALTER TABLE app.help_doc ADD CONSTRAINT help_doc_category_check
  CHECK (category IN ('element', 'action_step', 'report_block', 'workflow_step', 'design', 'branche'));
