-- 304_heute_zustellung.sql
-- Matters and delivery of the page “Heute” (Today) (ADR 0549).
--
-- Three things:
--
-- 1. **A notification without an app** (`application_notification.app_id` may be missing) and with the key
--    of its matter. What the assistant reports belongs to the person, not to an app.
--
-- 2. **How a person gets things delivered** — on the same row as the “seen” marker
--    (`heute_stand`): dial (off · summary · summary and urgent items), hour,
--    time zone, quiet hours, address. Plus what a run without a session needs: the person's groups
--    from their last session (E12) and when they were last there. The marker itself may now be missing —
--    whoever sets up delivery has not “seen” anything yet.
--
-- 3. **What has been reported** (`heute_meldung`): per person and matter the state with which it was last
--    reported. The unique key is also the lock across processes: two servers
--    report the same matter in the same state only once.

BEGIN;

ALTER TABLE app.application_notification ALTER COLUMN app_id DROP NOT NULL;
ALTER TABLE app.application_notification ADD COLUMN IF NOT EXISTS angelegenheit text;

COMMENT ON COLUMN app.application_notification.angelegenheit IS
  'Schlüssel der Angelegenheit einer Meldung des Assistenten (ADR 0549) — NULL bei Meldungen der Apps.';

ALTER TABLE app.heute_stand ALTER COLUMN gesehen_bis DROP NOT NULL;
ALTER TABLE app.heute_stand
  ADD COLUMN IF NOT EXISTS regler     text NOT NULL DEFAULT 'aus',
  ADD COLUMN IF NOT EXISTS stunde     smallint NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS zeitzone   text,
  ADD COLUMN IF NOT EXISTS ruhe_von   smallint,
  ADD COLUMN IF NOT EXISTS ruhe_bis   smallint,
  ADD COLUMN IF NOT EXISTS email      text,
  ADD COLUMN IF NOT EXISTS per_email  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gruppen    text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS zuletzt_da timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'heute_stand_regler') THEN
    ALTER TABLE app.heute_stand ADD CONSTRAINT heute_stand_regler
      CHECK (regler IN ('aus', 'zusammenfassung', 'zusammenfassung-und-dringendes'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'heute_stand_stunden') THEN
    ALTER TABLE app.heute_stand ADD CONSTRAINT heute_stand_stunden
      CHECK (stunde BETWEEN 0 AND 23
             AND (ruhe_von IS NULL) = (ruhe_bis IS NULL)
             AND (ruhe_von IS NULL OR (ruhe_von BETWEEN 0 AND 23 AND ruhe_bis BETWEEN 0 AND 23)));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS app.heute_meldung (
  person      text NOT NULL,
  schluessel  text NOT NULL,
  abdruck     text NOT NULL,
  gemeldet_am timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person, schluessel)
);

COMMENT ON TABLE app.heute_meldung IS
  'Was der Assistent einer Person gemeldet hat (ADR 0549): je Angelegenheit der Zustand der letzten Meldung.';

COMMIT;
