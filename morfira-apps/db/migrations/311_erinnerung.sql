-- 311_erinnerung.sql
-- Reminders a person sets for themselves (ADR 0571).
--
-- “Remind me on Friday about the Kaiser quote”: one row per reminder. It reports once
-- at the time `faellig_am` in the bell (`gemeldet_am` is also the lock across processes) and afterwards
-- stands under “Fällig” (Due) on the page “Heute” (Today) until the person completes it.
--
-- `vorschlag`: the assistant created it in a tainted run (E28) — it waits under
-- “Vorgeschlagen” (Proposed) until the person accepts it, and does not report until then.
-- `auftrag`: the person's wording from which the assistant created it (as with proposals, ADR 0562).
-- `bezug`: optionally app, table and key of a record — for display only.

BEGIN;

CREATE TABLE IF NOT EXISTS app.erinnerung (
  id           bigserial PRIMARY KEY,
  person       text NOT NULL,
  text         text NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  faellig_am   timestamptz NOT NULL,
  ganztags     boolean NOT NULL DEFAULT false,
  bezug        jsonb,
  quelle       text NOT NULL CHECK (quelle IN ('person', 'assistent')),
  vorschlag    boolean NOT NULL DEFAULT false,
  auftrag      text CHECK (auftrag IS NULL OR length(auftrag) <= 2000),
  angelegt_am  timestamptz NOT NULL DEFAULT now(),
  gemeldet_am  timestamptz,
  erledigt_am  timestamptz
);

-- What the delivery run looks for: due, not reported, no suggestion.
CREATE INDEX IF NOT EXISTS idx_erinnerung_offen
  ON app.erinnerung (faellig_am) WHERE gemeldet_am IS NULL AND NOT vorschlag;
CREATE INDEX IF NOT EXISTS idx_erinnerung_person
  ON app.erinnerung (person) WHERE erledigt_am IS NULL;

COMMENT ON TABLE app.erinnerung IS
  'Erinnerungen einer Person an sich selbst (ADR 0571): melden sich einmal zur Zeit, stehen danach unter „Fällig“, bis sie erledigt sind.';

COMMIT;
