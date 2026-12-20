-- 332_assistent_fragt_ab_werk.sql
-- During the preview a new app asks before EVERY assistant action (ADR 0632, tightens ADR 0615).
--
-- Until now the switch from Mig. 326 was off for every app, and an action that only touches data ran
-- at once. While Morfira is a preview, an assistant, the build assistant or a foreign agent should not
-- change data of a new app without being asked; whoever wants the faster way switches it off in the
-- settings of the app. Existing apps keep their setting: an update must not change how a running
-- business works.

BEGIN;

ALTER TABLE app.application
  ALTER COLUMN assistant_always_confirm SET DEFAULT true;

COMMIT;
