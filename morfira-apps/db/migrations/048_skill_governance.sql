-- 048_skill_governance.sql
-- Stage B (AGENTIC_LOWCODE_ROADMAP AL4, ADR 0032): governance gate for skill activation.
-- Opt-in two-person rule (config `SKILL_REQUIRE_APPROVAL`): a **second** admin approves a
-- skill before it may be activated (applied). `approved_by` holds the approving admin
-- (≠ `created_by`), `approved_at` the timestamp. Without an active gate the columns stay unused.

ALTER TABLE app.skill ADD COLUMN IF NOT EXISTS approved_by TEXT;
ALTER TABLE app.skill ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
