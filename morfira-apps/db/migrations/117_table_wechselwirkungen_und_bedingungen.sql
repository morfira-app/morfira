-- 117_table_wechselwirkungen_und_bedingungen.sql
-- ADR 0072: the interactions of the table options live in the schema instead of in prose, and the
-- newly wired capabilities (conditional actions, filter choice values from an element,
-- server-side aggregates) are named in the properties panel.
--
-- Why the interactions as data: they always existed — `virtualized` switches off
-- pagination, grouping and detail rows, `groupBy` the pagination, `responsive` and
-- `detailFields` together produce two expand columns. But they lived in three places and in
-- none of them authoritatively: as an `if` branch in the renderer, as a sentence in the help, as knowledge in someone's head. Whoever
-- set both in the editor got no feedback; the code silently picked a winner. As a
-- schema field they now serve three consumers from one source: hint on the field, entry in
-- the problem list, paragraph in the generated help.

-- ── Interactions ──────────────────────────────────────────────────────────────
-- Declared pairwise (both sides) so that the hint appears on both fields; the
-- evaluation nevertheless reports the pair only once.

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'conflictsWith', jsonb_build_array('options.virtualized', 'options.groupBy'))
 WHERE scope = 'element.table' AND field_key = 'options.pagination';

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'conflictsWith', jsonb_build_array(
           'options.pagination', 'options.groupBy', 'options.detailFields', 'options.responsive'))
 WHERE scope = 'element.table' AND field_key = 'options.virtualized';

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'conflictsWith', jsonb_build_array('options.pagination', 'options.virtualized'))
 WHERE scope = 'element.table' AND field_key = 'options.groupBy';

-- Two expand columns next to each other are indistinguishable for the end user.
UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'conflictsWith', jsonb_build_array('options.responsive', 'options.virtualized'))
 WHERE scope = 'element.table' AND field_key = 'options.detailFields';

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'conflictsWith', jsonb_build_array('options.detailFields', 'options.virtualized'))
 WHERE scope = 'element.table' AND field_key = 'options.responsive';

-- ── Prerequisites ─────────────────────────────────────────────────────────────

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'requires', jsonb_build_array('options.pagination'))
 WHERE scope = 'element.table' AND field_key = 'options.pageSize';

-- Column widths and order are forgotten on every page view without “Layout merken” (remember layout).
UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'requires', jsonb_build_array('options.layoutPersist'))
 WHERE scope = 'element.table'
   AND field_key IN ('options.resizableColumns', 'options.reorderableColumns');

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'requires', jsonb_build_array('options.pendingParams'))
 WHERE scope = 'element.table' AND field_key = 'options.pendingParamsMessage';

-- ── Naming new capabilities in the panel ──────────────────────────────────────

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Buttons je Zeile. Bei »Aktion ausführen« stehen oben die Standard-Aktionen (Datensatz löschen/duplizieren) — sie brauchen keine gebaute Aktion und bringen Beschriftung, Symbol, Stil und Rückfrage mit; Voraussetzung ist eine Tabelle des Datenmodells als Datenquelle. URL/Parameter dürfen ${row.feld}-Platzhalter enthalten. Bei einer eigenen Aktion schreibt »Ergebnis → Elemente« Ergebnis-Variablen des Laufs in Seiten-Elemente zurück (abhängige Datenquellen laden neu). Je Aktion lässt sich festlegen, **wann** sie an einer Zeile erscheint (»Nur zeigen, wenn«) bzw. benutzbar ist (»Nur benutzbar, wenn«) — dieselben Bedingungen wie bei der bedingten Formatierung. »Symbol je Wert« wechselt das Icon abhängig von einem Feld der Zeile.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.rowActions';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Buttons in der Toolbar. Bei »Aktion ausführen« steht oben die Standard-Aktion »Ausgewählte löschen« (ohne gebaute Aktion, Tabelle des Datenmodells vorausgesetzt). »Auf Auswahl anwenden« verarbeitet die markierten Zeilen (Mehrfach-Auswahl nötig). »Ergebnis → Elemente« wie bei Zeilen-Aktionen. Bedingungen (»Nur zeigen, wenn« / »Nur benutzbar, wenn«) gelten hier für **jede** markierte Zeile; ohne Auswahl bleiben sie unausgewertet.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.headerActions';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Lädt bei großen Datenmengen nur die aktuelle Seite vom Server (Sortierung/Filter/Paginierung serverseitig). Nur für lokale SQL-Datenquellen (kein Connector/Record/API); Basis-Query ohne eigenes LIMIT. Tokens lösen aus params/app/user/sys/flow auf, nicht aus anderen Elementen. Footer-Aggregate und die Auswahlwerte der select-Filter rechnet in diesem Fall der Server über den **gesamten** gefilterten Bestand — sonst zeigte der Fuß die Summe der aktuellen Seite und der Filter nur die Werte, die ohnehin zu sehen sind.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.serverMode';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Strukturierter Spalten-Editor: Feld/Titel/Breite/Ausrichtung, Fixiert (links/rechts), Einklapp-Priorität, Formatter mit Parametern, Header-Filter (text|select|number|date; select optional durchsuchbar), Footer-Aggregat (sum|avg|min|max|count), berechnete Spalten (add|subtract|multiply|divide|percent|concat), bedingte Zell-Formatierung und Inline-Edit (Eingabetyp text|number|date|select|autocomplete|checkbox|textarea). Das Feld wird aus den Feldern der Datenquelle gewählt — freie Eingabe bleibt für berechnete Spalten und SQL-Aliase möglich. »Spalten aus Tabelle lesen« (bzw. »aus Abfrage lesen«) ergänzt fehlende Spalten; bereits angelegte bleiben unverändert. Ein select-Filter nimmt seine Auswahlwerte statisch, aus einem anderen Seiten-Element (Quell-Element/Wert-Feld/Anzeige-Feld — wie bei den Auswahlwerten eines Eingabefelds) oder, wenn beides fehlt, aus den geladenen Daten. Je Spalte schaltet »Editierbar« die Eingabe frei, die Vorgaben dazu stehen in der Rubrik »Bearbeiten« derselben Spalte — dort auch, **wann** die Spalte Eingabe zulässt (beim Anlegen und Ändern, nur beim Anlegen, nur beim Ändern), ihre Vorbelegung beim Anlegen (${…}-Tokens erlaubt) und ihr Platzhalter.'::text))
 WHERE scope = 'element.table' AND field_key = 'columns';
