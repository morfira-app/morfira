-- 140_solver_elemente.sql
-- The two page elements of the solver (ADR 0150).
--
-- `solver-input` assembles the VALUES of an optimization model, `solver-result` shows the
-- result. What deliberately does NOT arise here is an element for building the model: whoever can change the
-- structure changes the constraints — that stays in the administration (ADR 0147).
--
-- The division of labor of `solver-input` lives in its two fields: `rowBindings` is wired up
-- by the admin once (the jobs come from a data source), the scalar parameters are typed in by the
-- user on every run. Both in one hand would be either unusable or superfluous.
--
-- The field order follows the properties canon (ADR 0082, mig. 125): `group` from the six
-- slots, `sort_order` = slot × 1000 + position × 10, `rank` instead of `advanced`, and
-- `definition->sortOrder` is written along (editor and help generator read different
-- sources and had drifted apart once before, ADR 0081). Every `primary` field carries a
-- help text — it forms the core view that a beginner sees first.

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
  ('element.solver-input', 'label',
   '{"type":"token","label":"Bezeichnung","group":"Inhalt","rank":"normal","sortOrder":1010,"localizable":true,"helpText":"Überschrift über den Feldern. Leer ⇒ die Bezeichnung des Modells."}', 1010),
  ('element.solver-input', 'helpText',
   '{"type":"token","label":"Hilfetext","group":"Inhalt","rank":"normal","sortOrder":1020,"localizable":true,"multiline":true,"helpText":"Erklärung unter der Überschrift. Leer ⇒ die Beschreibung des Modells."}', 1020),
  ('element.solver-input', 'model',
   '{"type":"text","label":"Modell","group":"Daten","rank":"primary","sortOrder":2010,"placeholder":"schichtplan","helpText":"Name eines Optimierungsmodells aus Bausteine → Optimierungsmodelle. Das Element zeigt dessen Parameter — nie seine Restriktionen."}', 2010),
  ('element.solver-input', 'rowBindings',
   '{"type":"json","label":"Zeilen-Verdrahtung","group":"Daten","rank":"primary","sortOrder":2020,"helpText":"Je Zeilen-Parameter ein Token, das die Zeilen liefert — z. B. {\"auftraege\": \"${page.elements.tabelle.rows}\"}. Skalare Werte gibt der Anwender selbst ein."}', 2020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
  ('element.solver-result', 'label',
   '{"type":"token","label":"Bezeichnung","group":"Inhalt","rank":"normal","sortOrder":1010,"localizable":true,"helpText":"Überschrift über dem Ergebnis."}', 1010),
  ('element.solver-result', 'source',
   '{"type":"token","label":"Ergebnis","group":"Daten","rank":"primary","sortOrder":2010,"placeholder":"${page.elements.lauf.value}","helpText":"Token, das das Ergebnis eines solve-Schritts liefert ({ rows, metrics, explanation }) — etwa über die Ergebnis-Zuordnung einer Schaltfläche."}', 2010),
  ('element.solver-result', 'maxRows',
   '{"type":"number","label":"Höchstens Zeilen","group":"Darstellung","rank":"normal","sortOrder":3010,"defaultValue":100,"helpText":"Ab dieser Zahl wird die Tabelle gekürzt und der Rest gezählt."}', 3010),
  ('element.solver-result', 'showExplanation',
   '{"type":"boolean","label":"Engpässe zeigen","group":"Darstellung","rank":"normal","sortOrder":3020,"defaultValue":true,"helpText":"Zeigt die ausgelasteten Grenzen — die Antwort auf „warum nicht mehr?“."}', 3020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;
