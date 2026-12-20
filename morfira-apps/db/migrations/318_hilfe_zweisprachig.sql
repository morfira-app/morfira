-- 318_hilfe_zweisprachig.sql
-- The builder help in two languages (Mehrsprachigkeit AP6, ADR 0060). One row per topic AND language:
-- German is the source (`docs/help/<category>/<type>.md`), English the translation
-- (`docs/help/en/<category>/<type>.md`); the seed writes both, an admin edits each one. Readers get
-- their language and, where a topic has no row in it, the other one.
--
-- The full-text search needs the stemming of the row's language: German words are stemmed as German,
-- English ones as English. `fts_config` is derived from `lang` (generated, never written) and is the
-- first argument of the index expression, so one index serves both languages.

BEGIN;

ALTER TABLE app.help_doc ADD COLUMN IF NOT EXISTS lang text NOT NULL DEFAULT 'de';

ALTER TABLE app.help_doc DROP CONSTRAINT IF EXISTS help_doc_lang_check;
ALTER TABLE app.help_doc ADD CONSTRAINT help_doc_lang_check CHECK (lang IN ('de', 'en'));

ALTER TABLE app.help_doc ADD COLUMN IF NOT EXISTS fts_config regconfig
  GENERATED ALWAYS AS (CASE WHEN lang = 'en' THEN 'english'::regconfig ELSE 'german'::regconfig END)
  STORED;

-- The key of a topic now includes its language (the old one came from `UNIQUE` in Mig. 073).
ALTER TABLE app.help_doc DROP CONSTRAINT IF EXISTS help_doc_category_type_key_key;
ALTER TABLE app.help_doc DROP CONSTRAINT IF EXISTS help_doc_category_type_key_lang_key;
ALTER TABLE app.help_doc ADD CONSTRAINT help_doc_category_type_key_lang_key
  UNIQUE (category, type_key, lang);

-- Same expression as before, with the language of the row instead of a fixed 'german'. The queries in
-- `services/help.ts` repeat it verbatim, otherwise the planner cannot use the index.
DROP INDEX IF EXISTS app.idx_help_doc_fts;
CREATE INDEX idx_help_doc_fts ON app.help_doc
  USING gin (to_tsvector(fts_config, coalesce(title, '') || ' ' || coalesce(content_md, '')));

COMMIT;
