-- 253_aktion_vorlage.sql
-- A foreign agent proposes an action, a human approves it (ADR 0422).
--
-- Until here an action of the level “after consent” (delete, mail, notification …) for
-- an MCP account stood only under `onlyInUi`: the agent could neither execute nor propose it and had to
-- tell the human “do it yourself” (spike V2, finding B4). A proposal records **what exactly**
-- is to run — action and parameters are checked and **frozen** on proposing —, who proposes it
-- and who stands behind the account. Exactly what the human has seen is approved (E12).
--
-- `stand` (state): wartet → in_ausfuehrung → freigegeben | gescheitert; or wartet → abgelehnt | verfallen.
-- The change out of `wartet` is a conditional statement (`… AND stand = 'wartet'`): two clicks do not
-- run an action twice. Expiry after 72 hours (E14), caught up on reading.
-- No foreign key to the run: the proposal survives the cleanup of the runs, like the history.

BEGIN;

CREATE TABLE IF NOT EXISTS app.aktion_vorlage (
  id                     serial PRIMARY KEY,
  app_id                 integer NOT NULL REFERENCES app.application (id) ON DELETE CASCADE,
  action_id              integer NOT NULL REFERENCES app.application_action (id) ON DELETE CASCADE,
  aktion_name            text NOT NULL,
  params                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  begruendung            text,
  zugang_id              integer REFERENCES app.mcp_client (id) ON DELETE SET NULL,
  vorgelegt_von          text NOT NULL,
  zugang_verantwortlich  text,
  stand                  text NOT NULL DEFAULT 'wartet'
                         CHECK (stand IN ('wartet', 'in_ausfuehrung', 'freigegeben', 'gescheitert',
                                          'abgelehnt', 'verfallen')),
  erstellt_am            timestamptz NOT NULL DEFAULT now(),
  laeuft_ab_am           timestamptz NOT NULL DEFAULT now() + interval '72 hours',
  entschieden_von        text,
  entschieden_am         timestamptz,
  kommentar              text,
  lauf_id                integer,
  ergebnis               jsonb
);

CREATE INDEX IF NOT EXISTS idx_aktion_vorlage_wartend
  ON app.aktion_vorlage (app_id, erstellt_am) WHERE stand = 'wartet';
CREATE INDEX IF NOT EXISTS idx_aktion_vorlage_zugang ON app.aktion_vorlage (zugang_id, id);

COMMENT ON TABLE app.aktion_vorlage IS
  'Vorlage eines fremden Agenten zur Freigabe durch einen Menschen (ADR 0422).';
COMMENT ON COLUMN app.aktion_vorlage.params IS
  'Beim Vorlegen gegen den Vertrag geprüft und eingefroren — ausgeführt wird genau das.';
COMMENT ON COLUMN app.aktion_vorlage.begruendung IS
  'Text des Agenten — wird als Daten angezeigt, nie als Anweisung gelesen.';

COMMIT;
