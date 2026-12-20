-- 271_uhrzeit_mit_tag.sql
-- Times with day (ADR 0459, addendum to ADR 0457).
--
-- A series of times across midnight did not say on which day it lies. The axis therefore names
-- date and time at the first value and at every change of day, the tooltip always both. Here
-- only the help text of `options.labelFormat` changes, so that it says what the chart shows.
BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb('Wie die Werte der Beschriftungsspalte an der Achse und im Tooltip erscheinen. »Automatisch« (Vorgabe) formatiert nur, wenn jeder Wert ein Zeitpunkt in ISO-Schreibweise ist (etwa 2026-11-13T20:00:00Z): Stehen alle auf Mitternacht, zeigt die Achse das Datum, liegen alle innerhalb von zwei Tagen, die Uhrzeit, sonst Datum und Uhrzeit — in der Sprache der Oberfläche. Bei Uhrzeiten trägt der erste Wert und jeder Tageswechsel zusätzlich das Datum, und der Tooltip nennt bei jedem Zeitpunkt Datum und Uhrzeit. Kategorien wie »2024« oder »Modell 1« und Zahlen bleiben unverändert. »Datum«, »Datum und Uhrzeit« und »Uhrzeit« legen die Form fest; »Unverändert« zeigt die Werte roh.'::text))
 WHERE scope = 'element.chart' AND field_key = 'options.labelFormat';

COMMIT;
