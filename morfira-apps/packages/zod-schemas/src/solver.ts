import { z } from 'zod';

/**
 * The solver's model format (ADR 0147).
 *
 * **The guiding decision: structure and values are separate.** What is here is the *structure* —
 * which variables exist, which restrictions apply, what is maximized. It is built once,
 * validated and stored versioned (`application_solver_model`). The *values*
 * (capacities, orders, weights) travel along with every run and may come from a form, a
 * variable or from a language model.
 *
 * This is the same reasoning with which ADR 0068 references the code of a calculation rule instead of
 * keeping it in the step — transferred here to data: **An LLM fills parameters, it does not write
 * the model.** If the structure traveled along with every run, the language model would determine what is
 * calculated, and no result would be comparable over time.
 *
 * **Why declarative constraint forms instead of free algebra:** An expression parser would be a
 * small programming language — hard to validate, hard to explain to an LLM and to
 * translate anew for every engine. The forms declared here (`sum_at_most`, `exactly_one`, …) can
 * instead be read directly by each of the planned engines: what `exactly_one` means over two index
 * sets is known to the Hungarian algorithm just as well as to CP-SAT.
 */

/** Lowercase with underscore — the key becomes the field name in the runtime values. */
export const solverKeySchema = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z][a-z0-9_]*$/, 'key must be snake_case (lowercase letters, digits, underscores)');

/**
 * A parameter is a value that the run brings along.
 *
 * `rows` is the most important case and at the same time the **index set**: over the rows of such a
 * collection variables are spanned (`variables[].over`). `fields` describes the columns —
 * the generated prompt (phase 3) draws its field list from it, and the validator checks from it whether
 * a weight exists at all.
 */
export const solverParameterSchema = z.object({
  key: solverKeySchema,
  kind: z.enum(['number', 'text', 'boolean', 'rows']),
  /** Plain text for humans **and** language model — the generated prompt quotes this line. */
  description: z.string().max(500).optional(),
  /** Display and prompt only (“Stunden” (hours), “€”): the solver calculates without units. */
  unit: z.string().max(30).optional(),
  required: z.boolean().default(true),
  /** Only `kind: 'number'`. */
  min: z.number().optional(),
  max: z.number().optional(),
  /** Only `kind: 'rows'`: column name → column type. */
  fields: z.record(z.string(), z.enum(['number', 'text', 'boolean'])).optional(),
  /** Only `kind: 'rows'`: upper limit of rows — the first line of defense against a model
   *  arriving as a denial of service. */
  maxRows: z.number().int().positive().max(1_000_000).optional(),
});
export type SolverParameter = z.infer<typeof solverParameterSchema>;

/**
 * A variable family, spanned over one or more index sets.
 *
 * `over: ['orders', 'machines']` creates one variable per pair (order, machine) — the
 * assignment question in its basic form. `over: []` is the single decision variable.
 */
export const solverVariableSchema = z.object({
  key: solverKeySchema,
  kind: z.enum(['binary', 'integer', 'continuous']),
  /** Keys of parameters with `kind: 'rows'`, in this order. */
  over: z.array(solverKeySchema).max(3).default([]),
  description: z.string().max(500).optional(),
  /** `integer`/`continuous` only; for `binary` the range is fixed at 0..1. */
  min: z.number().optional(),
  max: z.number().optional(),
});
export type SolverVariable = z.infer<typeof solverVariableSchema>;

/**
 * A weighted term: the variable, optionally multiplied by a weight.
 *
 * `weight` is either a fixed number, a column name of one of the variable's index sets
 * (`duration`) or the key of a `number` parameter. Without a weight the variable simply
 * counts — exactly what `exactly_one`-style counting constraints need.
 */
export const solverTermSchema = z.object({
  variable: solverKeySchema,
  weight: z.union([z.number(), solverKeySchema]).optional(),
});
export type SolverTerm = z.infer<typeof solverTermSchema>;

/**
 * Constraints in two families, because they say different things:
 *
 *  - **Sum form** (`sum_at_most` · `sum_at_least` · `sum_equals`): “The weighted sum per
 *    machine does not exceed the capacity.” Capacities, budgets, balances.
 *  - **Count form** (`exactly_one` · `at_most_one` · `at_least_one`): “Every order goes to exactly
 *    one machine.” This is the assignment condition — as its own form, because `assignment` and
 *    `min_cost_flow` must recognize it **structurally** to be applicable at all. Disguised as a
 *    sum with limit 1 it would be invisible to these engines.
 *
 * `groupBy` names the index sets over which to **group**; summing is over the rest.
 * Without `groupBy` the condition runs once over everything.
 */
const constraintBaseSchema = z.object({
  name: solverKeySchema,
  description: z.string().max(500).optional(),
  groupBy: z.array(solverKeySchema).max(3).default([]),
});

export const solverSumConstraintSchema = constraintBaseSchema.extend({
  form: z.enum(['sum_at_most', 'sum_at_least', 'sum_equals']),
  terms: z.array(solverTermSchema).min(1).max(20),
  /**
   * The limit — fixed number, `number` parameter, **or a column of the `groupBy` index set**.
   * The latter case is the normal case: “every machine has its own capacity”.
   */
  limit: z.union([z.number(), solverKeySchema]),
});

export const solverCountConstraintSchema = constraintBaseSchema.extend({
  form: z.enum(['exactly_one', 'at_most_one', 'at_least_one']),
  variable: solverKeySchema,
});

export const solverConstraintSchema = z.union([
  solverSumConstraintSchema,
  solverCountConstraintSchema,
]);
export type SolverConstraint = z.infer<typeof solverConstraintSchema>;

/** The objective function. `direction` alone decides between maximizing and minimizing. */
export const solverObjectiveSchema = z.object({
  direction: z.enum(['max', 'min']),
  terms: z.array(solverTermSchema).min(1).max(20),
});
export type SolverObjective = z.infer<typeof solverObjectiveSchema>;

/**
 * Hard upper limits (L4). **Not meant to be optional:** whoever accepts input from outside — and an
 * LLM is outside — caps it. The model is `maxOutputBytes` of the JS sandbox. The defaults are
 * deliberately generous enough for real cases and small enough that a slip does not
 * eat the process; the numbers of the phase-0 measurement (Spike V2) will correct them later.
 */
export const solverLimitsSchema = z.object({
  maxVariables: z.number().int().positive().max(1_000_000).default(50_000),
  maxConstraints: z.number().int().positive().max(1_000_000).default(50_000),
  maxBytes: z
    .number()
    .int()
    .positive()
    .max(16 * 1024 * 1024)
    .default(256 * 1024),
});
export type SolverLimits = z.infer<typeof solverLimitsSchema>;

/** The structure of a model — without a single runtime value. */
export const solverModelStructureSchema = z.object({
  parameters: z.array(solverParameterSchema).max(50).default([]),
  variables: z.array(solverVariableSchema).min(1).max(20),
  constraints: z.array(solverConstraintSchema).max(50).default([]),
  objective: solverObjectiveSchema,
  limits: solverLimitsSchema.default({}),
});
export type SolverModelStructure = z.infer<typeof solverModelStructureSchema>;

/**
 * The engines. **A union, no `switch`** — the handlers register themselves later via
 * `registerSolverEngine` (seam register, rule 15m). The union here is the single truth about
 * the set of engines, just as `recordFieldTypes` is for the field types (rule 15j).
 *
 * `assignment`, `min_cost_flow`, `greedy` and `local_search` run in the process; `milp` and
 * `cp_sat` run as a job in the solver service and are therefore **not** available in
 * actions (actions cannot wait).
 */
export const solverEngines = [
  'greedy',
  'assignment',
  'min_cost_flow',
  'local_search',
  'milp',
  'cp_sat',
] as const;
export const solverEngineSchema = z.enum(solverEngines);
export type SolverEngine = z.infer<typeof solverEngineSchema>;

/** Engines that need the wait point — an action's repertoire is the rest. */
export const solverJobEngines: readonly SolverEngine[] = ['milp', 'cp_sat'];

export function engineNeedsJob(engine: SolverEngine): boolean {
  return solverJobEngines.includes(engine);
}

/**
 * Upper limit of the time budget for the methods that compute **in the process** (ADR 0176).
 *
 * The schema allows up to one hour — that is intended for the service engines, which compute in a
 * separate process (ADR 0151). In the main process a run shares the CPU with every
 * other request; a budget of one hour would be an hour of standstill for everyone there. A
 * larger budget stays valid, but is capped to this value in the process — long runs
 * belong on the solver service.
 */
export const IN_PROCESS_SOLVER_MAX_BUDGET_MS = 30_000;

/** A stored model, as the administration creates it. */
export const createSolverModelSchema = z.object({
  name: solverKeySchema,
  label: z.string().min(1).max(100),
  description: z.string().max(1000).optional(),
  structure: solverModelStructureSchema,
  engineDefault: solverEngineSchema.default('greedy'),
  /** Time budget of the run; can be overridden at the step. */
  timeBudgetMs: z.number().int().min(100).max(3_600_000).default(10_000),
  /** Fixed seed for everything random — without it “repeatable” is not true (B5). */
  seed: z.number().int().min(0).max(2_147_483_647).default(42),
  /** Example values for the test run in the workshop. */
  valueExample: z.unknown().optional(),
  isActive: z.boolean().default(true),
});
export type CreateSolverModelInput = z.infer<typeof createSolverModelSchema>;

// `name` is immutable (steps reference it); everything else is changeable — the same rule
// as for the `typeKey` of a step type macro.
export const updateSolverModelSchema = createSolverModelSchema
  .omit({ name: true })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateSolverModelInput = z.infer<typeof updateSolverModelSchema>;
