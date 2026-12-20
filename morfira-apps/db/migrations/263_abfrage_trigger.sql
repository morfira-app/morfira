-- 263_abfrage_trigger.sql
-- The poll trigger of a workflow (ADR 0445).
--
-- A workflow with `trigger_type = 'poll'` calls a reading connector operation on a beat and
-- starts a run per new element (or per batch). The declaration is in `trigger_config`;
-- the **state** — how far it has read — lives here, one row per workflow. It never travels with a
-- version or a bundle: a mark belongs to a remote system at a point in time.
--
-- Delivery “at least once”: the runs for new elements are created in the **same transaction**
-- (`workflow_run.status = 'pending'`, start variables in `workflow_run_start`) in which the state
-- advances. If the process dies afterward, the next beat starts the created runs.

BEGIN;

-- `prozess` names the backend process that executes a run from the trigger; if it no longer lives
-- (no heartbeat in `backend_prozess`), the run is orphaned and is re-created once
-- (`versuch`, `wiederholung_von`).
ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS prozess text;
ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS versuch integer NOT NULL DEFAULT 1;
ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS wiederholung_von integer;
COMMENT ON COLUMN app.workflow_run.prozess IS
  'Backend-Prozess, der den Lauf ausführt (ADR 0445) — ohne Lebenszeichen ist der Lauf verwaist.';

-- The element of a run from the trigger — **untruncated** (a text of 30 kB, a batch of up to 500
-- elements), unlike `workflow_run.vars`, which keeps the final state truncated. A table of its own instead of a
-- column on the run: the reader role for authored SQL (`app_reader`) reads `workflow_run` (existing —
-- `SELECT *` in console and data sources); a column could be withdrawn from it only by breaking
-- `SELECT *`. The block below withdraws this table. The row is deleted at the end of the run
-- (`finishRun`), on discarding and on expiry; if a run stays without a result after two aborts,
-- it stays until an admin delivers again or discards — or retention deletes the run.
CREATE TABLE IF NOT EXISTS app.workflow_run_start (
  run_id      integer PRIMARY KEY REFERENCES app.workflow_run (id) ON DELETE CASCADE,
  start_vars  jsonb NOT NULL,
  angelegt    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE app.workflow_run_start IS
  'Start-Variablen (das Element) eines Laufs aus dem Abfrage-Trigger (ADR 0445) — ungekürzt, bis zum Ende des Laufs (nach zweimaligem Abbruch bis zur Entscheidung des Admins).';

-- Soft-deleted (DELETE /workflows/:id) — distinguishes “deleted” from “switched off”: an orphaned
-- run of a deleted workflow is not re-created, its element is discarded (ADR 0445, N3).
ALTER TABLE app.workflow ADD COLUMN IF NOT EXISTS geloescht_am timestamptz;

CREATE TABLE IF NOT EXISTS app.backend_prozess (
  kennung       text PRIMARY KEY,
  gestartet     timestamptz NOT NULL DEFAULT now(),
  lebenszeichen timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE app.backend_prozess IS
  'Lebenszeichen der Backend-Prozesse (ADR 0445) — woran verwaiste Läufe und Sperren erkannt werden.';

CREATE INDEX IF NOT EXISTS idx_workflow_run_angelegt
  ON app.workflow_run (workflow_id, id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS app.workflow_abfrage_stand (
  workflow_id         integer PRIMARY KEY REFERENCES app.workflow (id) ON DELETE CASCADE,
  -- Fingerprint of the declaration parts to which the state belongs (connector, operation, values, state kind).
  abdruck             text,
  -- The first poll is still pending: 'ab_jetzt' only sets the state, 'alles' delivers what exists.
  einrichtung         text CHECK (einrichtung IN ('ab_jetzt', 'alles')),
  marke               text,
  folge               text,
  folge_art           text CHECK (folge_art IN ('delta', 'seite')),
  gesehen             jsonb NOT NULL DEFAULT '[]'::jsonb,
  letzter_abruf       timestamptz,
  naechster_abruf     timestamptz,
  letzter_erfolg      timestamptz,
  fehler_art          text,
  fehler              text,
  fehler_gegenstelle  text,
  fehler_in_folge     integer NOT NULL DEFAULT 0,
  -- The remote system demanded a pause (Retry-After) until here.
  pause_bis           timestamptz,
  -- Anomaly of the last poll without an error (e.g. a timestamp in the future).
  hinweis             text,
  zugestellt          bigint NOT NULL DEFAULT 0,
  abrufe              bigint NOT NULL DEFAULT 0,
  sperre              text,
  gesperrt_bis        timestamptz,
  aktualisiert        timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE app.workflow_abfrage_stand IS
  'Stand des Abfrage-Triggers je Workflow (ADR 0445) — nie im Bündel, nie in einer Fassung.';
COMMENT ON COLUMN app.workflow_abfrage_stand.folge IS
  'Folgeadresse (auf dem Ursprung des Connectors, ohne Anmeldung — ADR 0436/0437) oder Delta-Marke.';
COMMENT ON COLUMN app.workflow_abfrage_stand.gesehen IS
  'Merkliste [{k, t?}] — Kennungen (Zeitstempel-Marke: Kennung|Zeitpunkt), höchstens 5000, älteste fallen heraus.';
COMMENT ON COLUMN app.workflow_abfrage_stand.fehler_gegenstelle IS
  'Text der Gegenstelle zum letzten Fehler — nur für Admins.';
COMMENT ON COLUMN app.workflow_abfrage_stand.sperre IS
  'Zeichen des Abrufs, der die Zeile hält; geschrieben wird nur mit diesem Zeichen (Fencing).';

CREATE TABLE IF NOT EXISTS app.workflow_abfrage_protokoll (
  id                  bigserial PRIMARY KEY,
  workflow_id         integer NOT NULL REFERENCES app.workflow (id) ON DELETE CASCADE,
  begonnen            timestamptz NOT NULL,
  dauer_ms            integer NOT NULL,
  connector_id        integer,
  connector           text,
  operation           text,
  seiten              integer NOT NULL DEFAULT 0,
  elemente            integer NOT NULL DEFAULT 0,
  neu                 integer NOT NULL DEFAULT 0,
  laeufe              integer NOT NULL DEFAULT 0,
  ergebnis            text NOT NULL CHECK (ergebnis IN ('ok', 'leer', 'begrenzt', 'eingerichtet',
                                                       'uebersprungen', 'fehler', 'angehalten')),
  fehler_art          text,
  fehler              text,
  fehler_gegenstelle  text,
  hinweis             text,
  ausloeser           text NOT NULL DEFAULT 'takt' CHECK (ausloeser IN ('takt', 'hand'))
);

CREATE INDEX IF NOT EXISTS idx_workflow_abfrage_protokoll_wf
  ON app.workflow_abfrage_protokoll (workflow_id, id DESC);

COMMENT ON TABLE app.workflow_abfrage_protokoll IS
  'Je Abruf des Abfrage-Triggers eine Zeile (ADR 0445): Zahlen und Namen, nie Nutzdaten; je Workflow die jüngsten 200.';

-- The reader role for authored SQL (`app_reader`) does not see the three tables: the watch list carries
-- foreign identifiers, state and log the text of the remote system (only for admins), `workflow_run_start`
-- the elements untruncated. Here, not only in
-- scripts/db/rollen.sql: that one runs in operation **before** the migrations (initial setup,
-- switchover), and the default privileges would otherwise give `app_reader` SELECT on every new table.
-- The same list is in rollen.sql (guard: rollen-reihenfolge-pg.test.ts).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    REVOKE ALL ON app.workflow_abfrage_stand FROM app_reader;
    REVOKE ALL ON app.workflow_abfrage_protokoll FROM app_reader;
    REVOKE ALL ON app.workflow_run_start FROM app_reader;
  END IF;
END $$;

COMMIT;
