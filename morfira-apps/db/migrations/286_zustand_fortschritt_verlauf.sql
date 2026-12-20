-- 286_zustand_fortschritt_verlauf.sql
-- State, progress and timeline on the section card, with tone and accent (ADR 0495).
--
-- `status`, `progress` and `timeline` were in the exception list from ADR 0479: old card, colors only
-- as hex value, `progress`/`timeline` fixed blue without a setting. From look generation 2 they sit on the
-- section card, take the app's accent without a setting and know the tones from ADR 0484:
--
--   sectionCard          — »Als Karte zeigen« (show as card) on all three (like migration 279), on without a setting.
--   status.defaultTone   — tone when no mapping applies; per mapping »tone« in »mappings«.
--   progress.tone        — fixed tone of the bar; thresholds with »tone« take precedence.
--   progress.thresholds  — help text: threshold with »tone« next to the older form with »color«.
--   timeline.colorColumn — help text: the column may carry a tone name.
--
-- The list of types with a card is `ABSCHNITTSKARTE_TYPEN` in `@morfira/builder-shared` (guard:
-- `abschnittskarte-schema.test.ts` reads migration 279 and this one). Saved elements do not change;
-- in the previous look (generation 1) none of this has an effect.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order)
SELECT 'element.' || typ, 'sectionCard',
       jsonb_build_object(
         'type', 'boolean',
         'label', 'Als Karte zeigen',
         'group', 'Darstellung',
         'rank', 'normal',
         'sortOrder', 3001,
         'defaultValue', true,
         'helpText', 'In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte '
           || 'mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der '
           || 'Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem '
           || 'Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine '
           || 'eigene. In der bisherigen Optik ohne Wirkung.'
       ),
       3001
  FROM unnest(ARRAY['status', 'progress', 'timeline']) AS typ
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.status', 'defaultTone',
 '{"type":"select","label":"Standard-Ton","group":"Darstellung","rank":"expert","sortOrder":3040,
   "options":[{"label":"Neutral","value":"neutral"},{"label":"Gut","value":"gut"},{"label":"Warnung","value":"warnung"},{"label":"Kritisch","value":"kritisch"},{"label":"Info","value":"info"}],
   "helpText":"Ton, wenn keine Zuordnung greift. Ohne Angabe neutral (oder die Standard-Farbe, wenn sie gesetzt ist). Sichtbar in der aktuellen Optik (Optik-Generation 2)."}',
 3040),
('element.progress', 'tone',
 '{"type":"select","label":"Ton","group":"Darstellung","rank":"normal","sortOrder":3050,
   "options":[{"label":"Neutral","value":"neutral"},{"label":"Gut","value":"gut"},{"label":"Warnung","value":"warnung"},{"label":"Kritisch","value":"kritisch"},{"label":"Info","value":"info"}],
   "helpText":"Wie der Fortschritt zu lesen ist: Der Balken nimmt die Farbe des Tons, ein bunter Ton trägt dazu ein Zeichen neben dem Wert. Schwellenwerte mit »tone« gehen vor. Ohne Ton und ohne Schwellenfarbe zeigt der Balken die Akzentfarbe der App. Sichtbar in der aktuellen Optik (Optik-Generation 2)."}',
 3050)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Array: [{"value":"ok","label":"Läuft","tone":"gut"},{"value":"fehler","label":"Gestört","tone":"kritisch"}]. Je Zuordnung »tone« (neutral, gut, warnung, kritisch, info) — in der aktuellen Optik (Optik-Generation 2) Punkt in der Tonfarbe, Zeichen und Vorlese-Text; »color« (Hexwert) ist die ältere Form und gewinnt, wenn kein Ton gesetzt ist.'
            )
 WHERE scope = 'element.status' AND field_key = 'mappings';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Array: [{"value":80,"tone":"warnung"},{"value":100,"tone":"kritisch"}] — es gilt die höchste Schwelle, die der Wert erreicht. »tone« (neutral, gut, warnung, kritisch, info) färbt den Balken in der aktuellen Optik (Optik-Generation 2); »color« (Hexwert) ist die ältere Form.'
            )
 WHERE scope = 'element.progress' AND field_key = 'thresholds';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Spalte mit einer Farbe je Eintrag: ein Ton-Name (kritisch, warnung, gut, info, neutral) oder eine CSS-Farbe. Ohne Angabe ist der Punkt in der aktuellen Optik (Optik-Generation 2) in der Akzentfarbe der App, in der bisherigen blau.'
            )
 WHERE scope = 'element.timeline' AND field_key = 'colorColumn';

COMMIT;
