-- 287_kachel_format.sql
-- Tile with cell format (ADR 0496).
--
-- The tile (`kpi`) knew no format: money appeared as “12.340” with `suffix: " €"`, without cents and
-- without the language's currency rule. The KPI group (`metric-group`) could already do it per metric
-- (`formatter`, as in the table). Now the single tile too:
--
--   formatter.type             — number / money / percent; without a setting the number stays as before.
--   formatter.params.precision — decimal places (expert).
--   formatter.params.currency  — currency for money, ISO code, default EUR (expert).
--
-- Plus the help text of `suffix`; trend format, thresholds and tone move in the group “Darstellung” (Appearance) behind the
-- format (number sequence group × 1000 + position × 10, rule 15l). Saved elements do not change.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.kpi', 'formatter.type',
 '{"type":"select","label":"Format","group":"Darstellung","rank":"normal","sortOrder":3030,
   "options":[{"label":"Zahl","value":"number"},{"label":"Geld","value":"money"},{"label":"Prozent","value":"percent"}],
   "helpText":"Wie die Zahl geschrieben wird — dasselbe Format wie in Tabellenspalten. Geld: »12.340,50 €« mit Währung und Cent. Prozent: 0,42 wird »42,0 %« (wer ganze Prozente speichert, setzt im Assistenten bzw. in JSON params.factor: false). Zahl: Trennzeichen der Sprache. Ohne Format steht die Zahl wie bisher, ab Tausend ohne Nachkommastellen."}',
 3030),
('element.kpi', 'formatter.params.precision',
 '{"type":"number","label":"Nachkommastellen","group":"Darstellung","rank":"expert","sortOrder":3040,
   "helpText":"Feste Zahl von Nachkommastellen für das gewählte Format — etwa 0 für Geld ohne Cent. Ohne Angabe gilt die Vorgabe des Formats."}',
 3040),
('element.kpi', 'formatter.params.currency',
 '{"type":"text","label":"Währung","group":"Darstellung","rank":"expert","sortOrder":3050,"placeholder":"EUR",
   "helpText":"Nur beim Format Geld: die Währung als dreistelliger Code (EUR, CHF, USD). Ohne Angabe Euro."}',
 3050)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Text direkt hinter der Zahl, etwa » Stk« oder » h«. Für Geld und Prozent besser das Format wählen — ein Suffix » €« hängt nur ein Zeichen an und kennt keine Cent.'
            )
 WHERE scope = 'element.kpi' AND field_key = 'suffix';

UPDATE app.config_schema AS c
   SET sort_order = n.pos,
       definition = c.definition || jsonb_build_object('sortOrder', n.pos)
  FROM (VALUES ('trendFormat', 3060), ('thresholds', 3070), ('tone', 3080)) AS n(feld, pos)
 WHERE c.scope = 'element.kpi' AND c.field_key = n.feld;

COMMIT;
