-- 299_notizbuch_netz.sql
-- Element `notebook`: two more tabs in the sidebar — `graph` (network of the open page with
-- suggestions and missing pages) and `outgoing` (outgoing links). ADR 0530.
--
-- No new fields, only the help text and the example of the existing field `panels`. Group, rank and
-- number sequence (rule 15l) stay as they were.

BEGIN;

UPDATE app.config_schema SET definition = '{"rank":"normal","type":"text","group":"Darstellung","label":"Reiter der Seitenleiste","helpText":"Welche Reiter neben der Seite stehen, kommagetrennt: outline (Gliederung), graph (Netz), backlinks (Verweise), outgoing (Ausgehend), comments (Kommentare), revisions (Versionen), proposals (Vorschläge), related (Verwandt), mentions (Erwähnt). Leer = alle.","sortOrder":3010,"placeholder":"outline,graph,backlinks,outgoing,comments,revisions,proposals,related,mentions"}'::jsonb
 WHERE scope = 'element.notebook' AND field_key = 'panels';

COMMIT;
