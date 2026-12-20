-- 266_automatik_herkunft.sql
-- Origin of automations that an agent built (ADR 0448; post-acceptance to
-- ADR 0446, finding N1).
--
-- A workflow with an event, time or poll trigger and an action with a webhook run without a click
-- of a human. If an agent created or last changed them, every call they trigger afterward should
-- visibly carry that: “Workflow …, built/changed by agent … on …, switched on by …
-- on …”.
--
--  * `agent_stand`    — the last state by an agent: kind (`bau-assistent`, `mcp`), who exactly
--                       (`mcp:<account>#<id>` or the login name), tool, build run (`ai_run`), the
--                       human who stands behind it, time. A human who saves afterward does not delete it
--                       — they have not necessarily read everything the agent wrote.
--  * `eingeschaltet`  — who last turned “off” to “on” and how: `mensch` (Administration), `agent`
--                       (permitted without external effect), `bestaetigt` (a human by code in the assistant).
--  * `connector_aufruf.automatik` — both, as they stood at the moment of the call, for calls from
--                       such an automation (workflow run or action without a human) — and for the
--                       action whose event triggered the workflow run (`workflow_run.ausloesende_aktion`).
--
-- Why not derived from the audit: the operator may shorten the audit, it has no index per
-- object, and saving in the editor wrote nothing there. The values themselves come from the evidence
-- (ADR 0420) and the build run (ADR 0424/0427).

BEGIN;

ALTER TABLE app.workflow ADD COLUMN IF NOT EXISTS agent_stand jsonb;
ALTER TABLE app.workflow ADD COLUMN IF NOT EXISTS eingeschaltet jsonb;
ALTER TABLE app.application_action ADD COLUMN IF NOT EXISTS agent_stand jsonb;
ALTER TABLE app.application_action ADD COLUMN IF NOT EXISTS eingeschaltet jsonb;
ALTER TABLE app.connector_aufruf ADD COLUMN IF NOT EXISTS automatik jsonb;
-- The action whose event (action:completed/failed, webhook:received) started a workflow run —
-- so that the calls of the follow-up workflow also show whether an agent built the triggering action.
-- No foreign key: the run survives deleting the action.
ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS ausloesende_aktion integer;

COMMENT ON COLUMN app.workflow.agent_stand IS
  'Letzter Stand durch einen Agenten (ADR 0448): ausfuehrend, agent, werkzeug, aiRunId, verantwortlich, am.';
COMMENT ON COLUMN app.workflow.eingeschaltet IS
  'Wer zuletzt einschaltete (ADR 0448): von, am, art (mensch | agent | bestaetigt).';
COMMENT ON COLUMN app.application_action.agent_stand IS
  'Letzter Stand durch einen Agenten (ADR 0448): ausfuehrend, agent, werkzeug, aiRunId, verantwortlich, am.';
COMMENT ON COLUMN app.application_action.eingeschaltet IS
  'Wer zuletzt einschaltete (ADR 0448): von, am, art (mensch | agent | bestaetigt).';
COMMENT ON COLUMN app.connector_aufruf.automatik IS
  'Aufruf aus einem Automatismus, den ein Agent gebaut/geändert hat (ADR 0448): [{art, id, name, agent, eingeschaltet}] im Moment des Aufrufs.';

COMMIT;
