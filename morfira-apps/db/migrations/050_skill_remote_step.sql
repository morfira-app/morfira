-- 050_skill_remote_step.sql
-- Stage C (AGENTIC_LOWCODE_ROADMAP AL6, ADR 0032): out-of-process plugin service. A skill provides,
-- through the `remote-step` seam, a step whose real logic runs in a **separate service**
-- (container); at runtime the backend delegates over a stable HTTP contract to the `service_url`
-- declared in the skill. The process boundary is the security boundary (a crash/timeout of the
-- service only degrades the step), additionally gated by the capability `net:plugin:<host>`.
-- FK CASCADE: a deleted skill removes its remote steps too.

CREATE TABLE IF NOT EXISTS app.skill_remote_step (
  id          SERIAL PRIMARY KEY,
  skill_id    INTEGER NOT NULL REFERENCES app.skill(id) ON DELETE CASCADE,
  step_key    TEXT NOT NULL UNIQUE,          -- kebab-case, referenced by the remote_call step
  service_url TEXT NOT NULL,                 -- http(s) endpoint of the plugin service
  secret_ref  TEXT,                          -- optional: auth token via secrets seam (env:/db:)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_skill_remote_step_skill ON app.skill_remote_step(skill_id);
