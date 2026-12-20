-- 139_application_solver_model.sql
-- Stored optimization models for the solver (ADR 0147).
--
-- Why a table instead of a structure in the step: the use case is “a language model
-- supplies the values”. If the structure lived in the step, it would come along with every run — and thus
-- the language model would determine **what** is computed, not only **with what**. This is the same
-- lesson that mig. 111 drew for the code of a computation rule (ADR 0068, audit finding
-- S-01), transferred here to data: build the structure once, check, freeze; values travel.
--
-- The second reason is comparability. An optimization result without the version of the model
-- that produced it can later neither be recomputed nor defended — that is why
-- `structure_hash` travels into every result, just as `code_hash` into every run of a computation rule.
--
-- `seed` is not a convenience field: the JS sandbox deliberately stubs `Math.random` (ADR 0068) so that
-- “deterministic” is true. Heuristics need randomness, though — so the model gets it as a
-- fixed, stored start value instead of taking it for itself.
--
-- Follows the table naming hierarchy (application_<child>) and the cascade rule: app-scoped
-- FKs on application(id) carry ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS app.application_solver_model (
  id             SERIAL PRIMARY KEY,
  app_id         INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name           VARCHAR(60) NOT NULL,   -- natural key in the app (step reference)
  label          VARCHAR(100) NOT NULL,  -- display name; `name` stays technical and immutable
  description    TEXT,
  -- The structure: parameters, variables, constraints, objective, bounds. No runtime value.
  structure      JSONB NOT NULL,
  -- SHA-256 of the canonicalized structure — travels into every result (see header).
  structure_hash TEXT NOT NULL,
  engine_default TEXT NOT NULL DEFAULT 'greedy',
  time_budget_ms INTEGER NOT NULL DEFAULT 10000,
  seed           INTEGER NOT NULL DEFAULT 42,
  -- Sample values for the test run in the workshop: the place where a human checks the model
  -- before it goes live. Without a sample, “checked” would stay an intention (cf. mig. 111).
  value_example  JSONB,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by     TEXT,
  updated_by     TEXT,
  UNIQUE (app_id, name)
);

-- The workshop list is sorted by display name and always app-scoped.
CREATE INDEX IF NOT EXISTS idx_solver_model_app ON app.application_solver_model (app_id, label);

COMMENT ON TABLE app.application_solver_model IS
  'Optimierungsmodelle (Struktur, nicht Werte) für den Solver — ADR 0147.';
COMMENT ON COLUMN app.application_solver_model.structure_hash IS
  'SHA-256 der kanonisierten Struktur; belegt, welche Fassung ein Ergebnis erzeugt hat.';
COMMENT ON COLUMN app.application_solver_model.seed IS
  'Fester Startwert für zufallsgesteuerte Engines — ohne ihn ist Wiederholbarkeit nicht wahr.';
