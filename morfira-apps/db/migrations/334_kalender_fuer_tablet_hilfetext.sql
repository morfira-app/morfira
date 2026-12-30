-- 334_kalender_fuer_tablet_hilfetext.sql
-- Help text of “Für Tablet” (for tablet) on the calendar: since ADR 0636 the option also makes the appointment
-- bars finger-sized, with wrapping text. The text from migration 244 named only the buttons.
-- Only the shipped wording is replaced; the other keys of the definition stay.

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'label', 'Für Tablet (große Knöpfe und Termine)',
         'helpText', 'Zurück, Weiter, Heute, die Wahl der Ansicht und die Terminbalken in Fingergröße (mindestens 44 px); lange Termintexte brechen um, statt abgeschnitten zu werden — für den Kalender am Tablet. Volle Wochen werden dadurch höher, der Kalender rollt dann.')
 WHERE scope = 'element.calendar' AND field_key = 'touch'
   AND definition->>'label' = 'Für Tablet (große Knöpfe)';
