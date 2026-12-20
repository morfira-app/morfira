-- 312_routine.sql
-- A person's routines (ADR 0572).
--
-- “Show me the overdue invoices every Wednesday”: one row per routine. A test run of the
-- assistant plans once which queries these are (`spur`, with relative date values); afterwards
-- Morfira repeats exactly these queries at the time — without a model — and reports only if the
-- result has changed (`abdruck`). The model only words the report.
--
-- `stand`: proposed (by the assistant, waits for the person) · off · on · paused. It is switched on
-- only by the person (ADR 0448). `letzter_tag` is also the lock across processes: one run per
-- routine and calendar day.
--
-- `lauf_spur`: what a run of the assistant read via the access on behalf of, per run in the Core —
-- the trace arises from it when the assistant proposes a routine. Gone after a day.

BEGIN;

CREATE TABLE IF NOT EXISTS app.routine (
  id                bigserial PRIMARY KEY,
  person            text NOT NULL,
  titel             text NOT NULL CHECK (length(titel) BETWEEN 1 AND 120),
  wortlaut          text NOT NULL CHECK (length(wortlaut) BETWEEN 1 AND 1000),
  auftrag           text CHECK (auftrag IS NULL OR length(auftrag) <= 2000),
  takt              text NOT NULL CHECK (takt IN ('taeglich', 'werktags', 'woechentlich', 'monatlich')),
  wochentag         smallint CHECK (wochentag BETWEEN 1 AND 7),
  monatstag         smallint CHECK (monatstag BETWEEN 1 AND 28),
  stunde            smallint NOT NULL DEFAULT 7 CHECK (stunde BETWEEN 0 AND 23),
  stand             text NOT NULL DEFAULT 'aus'
                    CHECK (stand IN ('vorgeschlagen', 'aus', 'an', 'pausiert')),
  quelle            text NOT NULL CHECK (quelle IN ('person', 'assistent')),
  spur              jsonb,
  vorschau          text,
  vorschau_am       timestamptz,
  letzter_tag       date,
  letzter_lauf_am   timestamptz,
  abdruck           text,
  letzte_meldung    text,
  letzte_meldung_am timestamptz,
  fehler            text,
  angelegt_am       timestamptz NOT NULL DEFAULT now(),
  eingeschaltet_am  timestamptz,
  CHECK (takt <> 'woechentlich' OR wochentag IS NOT NULL),
  CHECK (takt <> 'monatlich' OR monatstag IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_routine_an ON app.routine (person) WHERE stand = 'an';
CREATE INDEX IF NOT EXISTS idx_routine_person ON app.routine (person);

CREATE TABLE IF NOT EXISTS app.lauf_spur (
  id      bigserial PRIMARY KEY,
  run_id  text NOT NULL,
  person  text NOT NULL,
  tool    text NOT NULL,
  args    jsonb NOT NULL,
  am      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lauf_spur_run ON app.lauf_spur (run_id, person);

COMMENT ON TABLE app.routine IS
  'Routinen einer Person (ADR 0572): Morfira wiederholt die geplanten Abfragen zur Zeit ohne Modell und meldet nur bei geändertem Ergebnis.';
COMMENT ON TABLE app.lauf_spur IS
  'Was ein Lauf des Assistenten über den Zugang im Auftrag gelesen hat (ADR 0572) — Quelle der Spur einer vorgeschlagenen Routine; nach einem Tag gelöscht.';

COMMIT;
