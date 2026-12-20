-- 320_agent_overview_element.sql
-- ADR 0594 (Core ADR-113): the page element `agent-overview` — one tile per agent the person sees:
-- state, last and next run, what is waiting, the daily budget; pause and cancel from there.
--
-- Field order by the properties canon (ADR 0082): group × 1000 + position × 10. Scope and period
-- are read by the server **only** from this configuration; which agents a person sees is decided at
-- every call from her permissions — the scope narrows, it never widens.

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
  ('element.agent-overview', 'label',
   '{"type":"token","label":"Bezeichnung","group":"Inhalt","rank":"primary","sortOrder":1010,"localizable":true,"helpText":"Titel über den Kacheln."}', 1010),
  ('element.agent-overview', 'scope',
   '{"type":"select","label":"Umfang","group":"Daten","rank":"primary","sortOrder":2010,"defaultValue":"app","options":[{"value":"app","label":"Agenten dieser App"},{"value":"all","label":"Alle Agenten, die die Person sieht"}],"helpText":"Welche Agenten als Kacheln erscheinen. Jede Person sieht nur, was sie verantwortet oder verwaltet — der Umfang grenzt ein, er erweitert nichts."}', 2010),
  ('element.agent-overview', 'days',
   '{"type":"number","label":"Zeitraum in Tagen","group":"Daten","rank":"normal","sortOrder":2020,"defaultValue":30,"placeholder":"30","helpText":"Über wie viele Tage Läufe und Eingriffe gezählt werden (höchstens 366)."}', 2020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition,
      sort_order = EXCLUDED.sort_order;
