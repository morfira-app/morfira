/**
 * The step budget of the build agent — **one** number that the loop respects and the system prompt
 * names (ADR 0119).
 *
 * It used to live only in `agent.ts`. The agent thus did not know how much room it had: it
 * began a six-part build task, used up its budget on the first two parts and
 * aborted with "Reached the maximum number of steps" — without ever having considered working in
 * stages. The agent had not failed; a constant had decided, of which it knew
 * nothing.
 *
 * A file of its own, because both sides need it: `agent.ts` imports the system prompt, so the
 * system prompt must not import `agent.ts`.
 */

/** Model turns per run. Each turn can call several tools. */
export const MAX_ITERATIONS = 8;

/** Additional rounds after the build when self-repair runs (N4, ADR 0041). */
export const MAX_REPAIR_ROUNDS = 2;

/**
 * Steps for the platform acceptance round (ADR 0398, 0496). The acceptance check begins only when the
 * agent is done **itself** — its round is a request of the platform, not work of the build task.
 * Until ADR 0496 it came out of the build's step budget: in five of six runs of the test bench case
 * `S1-seitenarten` the agent was done after 13 of 14 steps, the platform looked at six views
 * and fed back findings — and the run ended at `max_iterations`, because one step was left for
 * "fix and answer". What was measured was the acceptance check's budget, not the instructions.
 *
 * Now the round has at least that many steps (fix, answer, one step of slack). The build's budget
 * stays at {@link agentBudget} and tight — as a measuring instrument (ADR 0130): whoever needs the 14 steps
 * for the build still ends at the limit before the acceptance check even begins.
 */
export const ABNAHME_SCHRITTE = 3;

/**
 * The actual budget of a run. With self-repair (ADR 0041) repair rounds are
 * added; whoever logs the budget should not have to compute it themselves (ADR 0120).
 */
export function agentBudget(selfRepair: boolean): number {
  return selfRepair ? MAX_ITERATIONS + MAX_REPAIR_ROUNDS * 3 : MAX_ITERATIONS;
}
