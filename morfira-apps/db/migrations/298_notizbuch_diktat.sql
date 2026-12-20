-- 298_notizbuch_diktat.sql
-- Element `notebook`: the help text of the AI help names dictation (ADR 0522).
--
-- No new field: dictation belongs to the writing help (`aiAssist`) and appears as soon as the bundle
-- brings the transcription service (overlay `docker-compose.morfira.diktat.yml`). Group, rank and
-- number sequence (rule 15l) stay.

BEGIN;

UPDATE app.config_schema SET definition = '{"rank":"normal","type":"boolean","group":"Verhalten","label":"KI-Hilfe im Text","helpText":"Knopf „✨ KI“ in der Leiste über dem Text: glätten, gliedern, kürzen, in Schritte, „Was fehlt?“, aus Stichpunkten Text, als Tabelle, übersetzen, weiterschreiben, freier Auftrag und „Vervollständigen …“ (als Vorschlag). Ergebnis immer als Vergleich zum Übernehmen. Mit dem Diktat-Dienst des Bündels (scripts/enable-diktat.sh) steht daneben das Mikrofon: sprechen, stoppen — der Text steht an der Schreibmarke. Nicht auf einer Seite nur zum Lesen.","sortOrder":5030,"defaultValue":false}'::jsonb
 WHERE scope = 'element.notebook' AND field_key = 'aiAssist';

COMMIT;
