-- 314_assistent_erweiterung.sql
-- Personal assistant, extension I14–I18 (ADR 0579–0583).
--
-- erinnerung.nur_wenn / entfallen (I16, ADR 0581): a reminder can hang on a data state
--   (“only if the quote is still open by then”). If the condition no longer holds at the time, it
--   lapses — `entfallen` names the reason, nothing is reported.
-- heute_stand.rueckkehr_seit (I17, ADR 0582): whoever was not on “Heute” (Today) for three days gets a
--   return briefing from the last visit — until they close it.
-- assistent_auswahl (I15, ADR 0580): a follow-up question from the assistant with fixed answers, per run.
--   Belongs to the person's data (ADR 0578) and expires after a day.
-- assistent_pruefung (I14, ADR 0579): a test bench run per model — tool choice only, nothing
--   executed; no data of a person.

BEGIN;

ALTER TABLE app.erinnerung ADD COLUMN IF NOT EXISTS nur_wenn jsonb;
ALTER TABLE app.erinnerung ADD COLUMN IF NOT EXISTS entfallen text
  CHECK (entfallen IS NULL OR length(entfallen) <= 300);

ALTER TABLE app.heute_stand ADD COLUMN IF NOT EXISTS rueckkehr_seit timestamptz;

CREATE TABLE IF NOT EXISTS app.assistent_auswahl (
  id          bigserial PRIMARY KEY,
  person      text NOT NULL,
  run_id      text NOT NULL CHECK (length(run_id) BETWEEN 8 AND 64),
  frage       text NOT NULL CHECK (length(frage) BETWEEN 1 AND 300),
  optionen    jsonb NOT NULL,
  angelegt_am timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assistent_auswahl_lauf ON app.assistent_auswahl (person, run_id);

CREATE TABLE IF NOT EXISTS app.assistent_pruefung (
  id           bigserial PRIMARY KEY,
  modell       text NOT NULL,
  gestartet_von text NOT NULL,
  gestartet_am timestamptz NOT NULL DEFAULT now(),
  fertig_am    timestamptz,
  bestanden    integer,
  gesamt       integer,
  faelle       jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_assistent_pruefung_modell ON app.assistent_pruefung (modell, gestartet_am DESC);

COMMENT ON TABLE app.assistent_auswahl IS
  'Rückfrage des persönlichen Assistenten mit festen Antworten, je Lauf (ADR 0580); nach einem Tag gelöscht.';
COMMENT ON TABLE app.assistent_pruefung IS
  'Prüfstand je Modell (ADR 0579): Werkzeugwahl des Assistenten an festen Fällen, nichts ausgeführt.';

COMMIT;
