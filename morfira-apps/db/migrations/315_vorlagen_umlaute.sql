-- 315_vorlagen_umlaute.sql
-- The early factory templates (migrations 052, 072, 110) wrote umlauts as ae/oe/ue and ß as ss —
-- on the templates page, the first impression of a fresh instance, it said “Beschaffungsantraege
-- stellen, pruefen …”.
--
-- Only display texts are changed: the description of seven templates and a help text in the bundle
-- of the “Wissens-Frage” (knowledge question). Technical identifiers in the bundle (table and field names like `antraege`,
-- `faellig`) stay, because pages, queries and sample data refer to them. Each row applies
-- only as long as the text is still the shipped one — a description changed by the operator
-- stays untouched. Apps already created from these templates do not change.

UPDATE app.app_template SET description = v.neu
FROM (VALUES
  ('Urlaubsantrag',
   'Urlaub beantragen und den Stand verfolgen — Übersicht mit Ampelfarben und Antragsformular. Mit 6 Beispielantraegen.',
   'Urlaub beantragen und den Stand verfolgen — Übersicht mit Ampelfarben und Antragsformular. Mit 6 Beispielanträgen.'),
  ('Inventar',
   'Anlagen und Geraete mit Wert, Standort und Zustand — Bestandsliste mit Wertsumme. Mit 10 Beispielgegenstaenden.',
   'Anlagen und Geräte mit Wert, Standort und Zustand — Bestandsliste mit Wertsumme. Mit 10 Beispielgegenständen.'),
  ('Besprechungsprotokolle',
   'Beschluesse und Aufgaben aus Besprechungen nachhalten — nach Thema gruppiert. Mit 5 Beispieleintraegen.',
   'Beschlüsse und Aufgaben aus Besprechungen nachhalten — nach Thema gruppiert. Mit 5 Beispieleinträgen.'),
  ('KPI-Dashboard',
   'Kennzahlen-Kacheln, Verlaufsdiagramm und Monatstabelle — fertig bestueckt mit Beispielzahlen zum Anschliessen der eigenen Daten.',
   'Kennzahlen-Kacheln, Verlaufsdiagramm und Monatstabelle — fertig bestückt mit Beispielzahlen zum Anschließen der eigenen Daten.'),
  ('Antrags-Workflow',
   'Beschaffungsantraege stellen, pruefen und freigeben — Uebersicht mit Ampelfarben und Antragsformular. Mit 6 Beispielantraegen.',
   'Beschaffungsanträge stellen, prüfen und freigeben — Übersicht mit Ampelfarben und Antragsformular. Mit 6 Beispielanträgen.'),
  ('Rechnungseingang',
   'Eingangsrechnungen erfassen, pruefen und freigeben — mit Faelligkeiten und Volumen-Summe. Mit 6 Beispielrechnungen.',
   'Eingangsrechnungen erfassen, prüfen und freigeben — mit Fälligkeiten und Volumen-Summe. Mit 6 Beispielrechnungen.'),
  ('Morfira entdecken',
   'Die Bausteine der Plattform an lebenden Beispielen — jede Seite zeigt eine Familie und erklaert daneben, wie sie gebaut ist. Ueber den Werkszustand jederzeit zurueckzusetzen.',
   'Die Bausteine der Plattform an lebenden Beispielen — jede Seite zeigt eine Familie und erklärt daneben, wie sie gebaut ist. Über den Werkszustand jederzeit zurückzusetzen.')
) AS v(name, alt, neu)
WHERE app.app_template.name = v.name AND app.app_template.description = v.alt;

UPDATE app.app_template
SET bundle = replace(
  bundle::text,
  'Waehlen Sie im Element die gewuenschte Core-Wissensbasis',
  'Wählen Sie im Element die gewünschte Core-Wissensbasis'
)::jsonb
WHERE name = 'Wissens-Frage'
  AND bundle::text LIKE '%Waehlen Sie im Element die gewuenschte Core-Wissensbasis%';
