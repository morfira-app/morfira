-- 051_skill_build_time_plugin.sql
-- Stage C (AGENTIC_LOWCODE_ROADMAP AL7, optional, ADR 0032/0003): build-time npm plugins. For
-- self-hosting operators who trust their own code: a classic in-process plugin
-- (npm package) is hooked into the existing build-time registries at deployment via `BACKEND_PLUGINS`
-- (registerStep/registerWorkflowStep/registerDriver/…). A skill brings **no**
-- code along but only **declares** the dependency on a `plugin_key`; on activation
-- the `build-time-plugin` seam checks whether the plugin is actually loaded. Full in-process power
-- ⇒ `compute:native` capability + redeploy price (deliberately the escalation level, not the default path).
-- FK CASCADE: a deleted skill removes its plugin declarations too.

CREATE TABLE IF NOT EXISTS app.skill_build_time_plugin (
  id           SERIAL PRIMARY KEY,
  skill_id     INTEGER NOT NULL REFERENCES app.skill(id) ON DELETE CASCADE,
  plugin_key   TEXT NOT NULL UNIQUE,         -- kebab-case, must be reported by the loaded build-time plugin
  package_name TEXT,                          -- npm package name / module specifier (docs/diagnostics)
  version      TEXT,                          -- expected plugin version declared by the skill (semver)
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_skill_build_time_plugin_skill ON app.skill_build_time_plugin(skill_id);
