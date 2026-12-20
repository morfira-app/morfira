-- The trace of a run records what a reading returned (ADR 0600).
--
-- The evidence below an answer is read again when the person opens it (E1: live, no snapshot of the
-- rows). To say "there were 7 at the time of the answer, now there are 6", the trace needs the hit
-- count and a fingerprint of the rows at the time of the call — no data, only numbers.
ALTER TABLE app.lauf_spur
  ADD COLUMN IF NOT EXISTS total integer,
  ADD COLUMN IF NOT EXISTS abdruck text;

COMMENT ON COLUMN app.lauf_spur.total IS
  'Trefferzahl der Abfrage zum Zeitpunkt des Aufrufs (ADR 0600).';
COMMENT ON COLUMN app.lauf_spur.abdruck IS
  'Abdruck der gelieferten Zeilen, unabhängig von ihrer Reihenfolge — keine Daten (ADR 0600).';
