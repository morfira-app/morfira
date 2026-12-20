-- 049_skill_wasm.sql
-- Stage C (AGENTIC_LOWCODE_ROADMAP AL5, ADR 0032): WASM sandbox for pure transform functions.
-- A skill provides, through the `transform-fn` seam, a pure `(rows, params) → rows` function as a
-- base64 WASM module; at runtime it runs sandboxed (worker thread, timeout, memory cap,
-- empty host import set) and is capability-gated via `compute:wasm`. The modules live here,
-- referenceable by `fn_key` from the `wasm_transform` step. FK CASCADE: a deleted skill removes
-- its modules too.

CREATE TABLE IF NOT EXISTS app.skill_wasm_fn (
  id         SERIAL PRIMARY KEY,
  skill_id   INTEGER NOT NULL REFERENCES app.skill(id) ON DELETE CASCADE,
  fn_key     TEXT NOT NULL UNIQUE,           -- kebab-case, referenced by the wasm_transform step
  wasm       TEXT NOT NULL,                  -- base64-encoded WASM module
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_skill_wasm_fn_skill ON app.skill_wasm_fn(skill_id);
