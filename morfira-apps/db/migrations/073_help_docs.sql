-- Migration 073: help documentation per builder element (help system)
-- Stores, per element type (page element, action step, report block, workflow step), a
-- Markdown help text with a fixed structure. The source of the canonical content is the files
-- docs/help/<category>/<type>.md (seeded via `pnpm help:seed`); runtime admin edits land
-- here in the DB and can be written back to docs/help/ via `pnpm help:export`.
-- updated_by carries the username (like audit_log, no user FK).
BEGIN;

CREATE TABLE IF NOT EXISTS app.help_doc (
  id         SERIAL PRIMARY KEY,
  category   TEXT NOT NULL CHECK (category IN ('element', 'action_step', 'report_block', 'workflow_step')),
  type_key   TEXT NOT NULL,
  title      TEXT NOT NULL,
  content_md TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT,
  UNIQUE (category, type_key)
);

-- Full-text index for the global search (GET /api/admin/help/search).
CREATE INDEX IF NOT EXISTS idx_help_doc_fts ON app.help_doc
  USING gin (to_tsvector('german', coalesce(title, '') || ' ' || coalesce(content_md, '')));

COMMIT;
