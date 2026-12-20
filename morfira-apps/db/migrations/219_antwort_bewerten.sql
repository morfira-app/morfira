-- 219_antwort_bewerten.sql
-- Answers from Knowledge cite in the text and can be rated (ADR 0341, Knowledge expansion M2).
--
-- The answer to the Knowledge question was plain text, the citations stood below and led to
-- the top of the note. And Core could accept ratings for a long time, no element used it.
-- Now `[n]` becomes a link to the cited section (`section=`), and below every answer
-- there are 👍/👎 — a 👎 with “Wie wäre es richtig?” (how would it be right?) becomes a proposal on the evidence note at Core.
--
-- Placement per rule 15l:
--   knowledge.feedbackActionId   Verhalten (Behavior)  5040 (after sourceLinkPrefix)
--   knowledge.sourceLinkPrefix   help text now names the section

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.knowledge', 'feedbackActionId',
 '{"type":"number","label":"Bewerten über Aktion","group":"Verhalten","rank":"expert","sortOrder":5040,"helpText":"Aktion, die 👍/👎 an Core gibt (/api/v1/notes/answer-feedback). Sie bekommt rating, session_id, message_no, setup, question, comment, correction, document_id und heading. Ein 👎 mit der richtigen Angabe wird ein Vorschlag an der Belegnotiz. Leer = keine Bewertung."}', 5040)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

UPDATE app.config_schema
   SET definition = definition
       || '{"helpText":"Adresse, an die die Notiz-Kennung angehängt wird, dazu section=<Abschnitt> — der Notiz-Editor springt an die Überschrift. Tokens erlaubt — ${app.APP_SLUG} ist das Kürzel dieser App. Leer = Fundstellen werden genannt, aber nicht verlinkt."}'::jsonb
 WHERE scope = 'element.knowledge' AND field_key = 'sourceLinkPrefix';

COMMIT;
