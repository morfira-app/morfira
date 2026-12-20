-- 143_ernten_und_fundstellen.sql
-- The answer gets its provenance — and a path into the knowledge base (Core ADR-026).
--
-- Until now the chain ended at the element: Morfira Core delivers its citations with every RAG answer
-- and, on request, carries the conversation history — neither ever reached the UI.
-- Without citations an answer stands there without provenance; without history a “Merk dir
-- das” (remember this) button would have nothing to harvest.
--
-- Two fields per element, both optional:
--   `harvestActionId`   — set ⇒ below every answer there is a “Merk dir das” button. The action calls
--                         Core's `/api/v1/notes/harvest`; Core fetches the text from its history,
--                         not from the browser.
--   `sourceLinkPrefix`  — where a citation jumps to. Empty ⇒ citations are named but
--                         not linked: which app shows the knowledge, an element does not know, and
--                         a hard-wired address would be wrong in every second installation.
--
-- Field order per the properties canon (ADR 0082, mig. 125): `group` from the six slots,
-- `sort_order` = slot × 1000 + position × 10, `rank` instead of `advanced`, `definition->sortOrder`
-- written along.

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
  ('element.knowledge', 'harvestActionId',
   '{"type":"number","label":"Ernten über Aktion","group":"Verhalten","rank":"expert","sortOrder":5020,"helpText":"Aktion, die aus der letzten Antwort einen Notiz-Entwurf macht (Cores /api/v1/notes/harvest). Leer = kein Knopf."}', 5020),
  ('element.knowledge', 'sourceLinkPrefix',
   '{"type":"text","label":"Fundstelle verlinken auf","group":"Verhalten","rank":"expert","sortOrder":5030,"placeholder":"/wissen/notizen?note_id=","helpText":"Adresse, an die die Notiz-Kennung angehängt wird. Leer = Fundstellen werden genannt, aber nicht verlinkt."}', 5030),
  ('element.ai-chat', 'harvestActionId',
   '{"type":"number","label":"Ernten über Aktion","group":"Verhalten","rank":"expert","sortOrder":5010,"helpText":"Aktion, die aus der letzten Antwort einen Notiz-Entwurf macht (Cores /api/v1/notes/harvest). Leer = kein Knopf."}', 5010),
  ('element.ai-chat', 'sourceLinkPrefix',
   '{"type":"text","label":"Fundstelle verlinken auf","group":"Verhalten","rank":"expert","sortOrder":5020,"placeholder":"/wissen/notizen?note_id=","helpText":"Adresse, an die die Notiz-Kennung angehängt wird. Leer = Fundstellen werden genannt, aber nicht verlinkt."}', 5020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;
