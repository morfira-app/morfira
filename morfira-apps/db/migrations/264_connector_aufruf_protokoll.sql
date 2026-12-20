-- 264_connector_aufruf_protokoll.sql
-- Log of the calls of connector operations (ADR 0446).
--
-- One row per call of an operation: step `connector_call` (action, workflow), read tool
-- (build assistant, MCP), test run of Administration, data sources (bundled per minute), plus the free
-- path of an agent on a connector without operations (without path) and the attempt that the boundary
-- “only reading operations” rejected (`abgewiesen`, nothing sent). Recorded is **who, when, what, with what
-- outcome** — connector, operation, effect, method, status, duration, rows, kind of result.
-- **Never:** payload data, parameter values, the address including query, the text of the remote system. A
-- log that also writes the answer would be a second copy of foreign data with weaker protection.
--
-- The poll on the beat (ADR 0445) writes its own log (`workflow_abfrage_protokoll`) and nothing
-- here; the views show both together.

BEGIN;

CREATE TABLE IF NOT EXISTS app.connector_aufruf (
  id               bigserial PRIMARY KEY,
  zeit             timestamptz NOT NULL DEFAULT now(),
  -- The app in whose context the call was made. A log survives its app (like `ai_run`, ADR 0130):
  -- what an agent did via a connector does not disappear with deleting the app.
  app_id           integer REFERENCES app.application (id) ON DELETE SET NULL,
  -- No foreign key: the row survives deleting the connector; the name stands beside it.
  connector_id     integer,
  connector        text NOT NULL,
  operation        text NOT NULL,
  wirkung          text NOT NULL CHECK (wirkung IN ('read', 'write', 'delete')),
  methode          text NOT NULL,
  -- Where the call came from: step of an action/workflow, read tool of an agent, test run
  -- of Administration, bundled polls of a data source (`anzahl` > 1, ADR 0446 § 5), free path of an
  -- agent on a connector without operations (`operation` empty — the path is never stored here).
  quelle           text NOT NULL CHECK (quelle IN ('schritt', 'lese_werkzeug', 'probelauf',
                                                   'datenquelle', 'freier_pfad')),
  werkzeug         text,
  -- Who (ADR 0420): kind of executor, their name (login name, `mcp:<account>#<id>`, `system:…`),
  -- the human who stands behind it, and the runs the call belongs to.
  ausfuehrend      text,
  ausloeser        text,
  verantwortlich   text,
  ai_run_id        integer,
  workflow_run_id  integer,
  action_id        integer,
  -- Outcome: HTTP status of the last response (missing if none came), `ok`/`fehler`, the kind of an
  -- error (`connector_status`, `connector_token` …) — never its text.
  -- `abgewiesen`: nothing sent (the boundary “only reading operations” stopped the call).
  status           integer,
  ergebnis         text NOT NULL CHECK (ergebnis IN ('ok', 'fehler', 'abgewiesen')),
  fehler_art       text,
  dauer_ms         integer NOT NULL,
  zeilen           integer,
  seiten           integer,
  ergebnis_art     text CHECK (ergebnis_art IN ('zeilen', 'koerper', 'kopfzeile', 'leer')),
  -- Bundled polls (data source): how many calls the row summarizes; `dauer_ms` and
  -- `zeilen` are then sums.
  anzahl           integer NOT NULL DEFAULT 1 CHECK (anzahl >= 1)
);

CREATE INDEX IF NOT EXISTS idx_connector_aufruf_zeit ON app.connector_aufruf (zeit DESC);
CREATE INDEX IF NOT EXISTS idx_connector_aufruf_connector
  ON app.connector_aufruf (connector_id, zeit DESC);
CREATE INDEX IF NOT EXISTS idx_connector_aufruf_verantwortlich
  ON app.connector_aufruf (verantwortlich, zeit DESC);

COMMENT ON TABLE app.connector_aufruf IS
  'Je Aufruf einer Connector-Operation eine Zeile (ADR 0446): wer, wann, Connector, Operation, Wirkung, Status, Dauer, Zeilen — nie Nutzdaten, Werte oder Adressen. Höchstens 90 Tage.';
COMMENT ON COLUMN app.connector_aufruf.app_id IS
  'App des Aufrufs; NULL nach dem Löschen der App oder bei einem instanzweiten Workflow-Schritt ohne Ziel-App.';
COMMENT ON COLUMN app.connector_aufruf.anzahl IS
  'Gebündelte Abrufe einer Datenquelle: so viele Aufrufe fasst die Zeile zusammen (dauer_ms, zeilen = Summen).';

-- The reader role for authored SQL (`app_reader`) does not see the table: it says who did what via
-- which connector and when — also which agent on behalf of which person. That is oversight,
-- not an app's data. Here, not only in scripts/db/rollen.sql: that one runs in operation **before**
-- the migrations, and the default privileges would otherwise give `app_reader` SELECT on every new table.
-- The same list is in rollen.sql (guard: rollen-reihenfolge-pg.test.ts).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_reader') THEN
    REVOKE ALL ON app.connector_aufruf FROM app_reader;
  END IF;
END $$;

COMMIT;
