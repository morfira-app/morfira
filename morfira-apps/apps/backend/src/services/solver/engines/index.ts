/**
 * Side-effect imports of the engines (ADR 0148) — here and only here do they register themselves.
 *
 * `min_cost_flow`, `milp` and `cp_sat` are in the engine union, but (not yet) here: the
 * union is the **plan**, the registry the **state**. The run reports the difference with a
 * sentence that says what to choose instead — rather than with "unknown engine".
 *
 * On `min_cost_flow` in particular: the model language can today express weights per row,
 * but no **cost matrix** over two index sets (c_ij). Without it a flow method solves
 * the same task as `greedy` — with continuous variables even with the same result. The
 * engine comes when the matrix is there; one that adds nothing today would be a promise
 * without backing.
 */
import './greedy.js';
import './assignment.js';
import './local-search.js';
