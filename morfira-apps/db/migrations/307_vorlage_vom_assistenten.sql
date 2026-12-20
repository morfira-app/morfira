-- 307_vorlage_vom_assistenten.sql
-- The personal assistant submits actions for approval (ADR 0562; Core ADR-104).
--
-- A proposal from the assistant names the person it works for, the wording with which they
-- commissioned it (Ü12), and whether its run had read foreign text beforehand (taint, Core ADR-102).
-- All three come from the run in the Core, never from the model's arguments. For proposals from other
-- accesses the columns stay empty.

BEGIN;

ALTER TABLE app.aktion_vorlage
  ADD COLUMN IF NOT EXISTS fuer_person text,
  ADD COLUMN IF NOT EXISTS auftrag     text,
  ADD COLUMN IF NOT EXISTS befleckt    text[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN app.aktion_vorlage.fuer_person IS
  'Vom persönlichen Assistenten dieser Person vorgelegt (ADR 0562) — sonst NULL.';
COMMENT ON COLUMN app.aktion_vorlage.auftrag IS
  'Wortlaut der Person aus dem Lauf (Ü12) — wird als Daten angezeigt, nie als Anweisung gelesen.';
COMMENT ON COLUMN app.aktion_vorlage.befleckt IS
  'Gründe der Befleckung des Laufs beim Vorlegen (Core ADR-102) — leer: sauber.';

COMMIT;
