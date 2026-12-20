import { AsyncLocalStorage } from 'node:async_hooks';

import { nachweisFuerSchreiben } from '../ai/cost-bearer.js';

/**
 * The **data run**: which AI run (`ai_run`) is currently responsible for the record changes
 * (ADR 0251).
 *
 * The history via trigger (ADR 0213) knows the author, but not the run — and without it the
 * changes of an AI run can be neither bundled nor undone. Every write path therefore sets
 * `morfira.run` alongside `morfira.user` (`laufSetzenSql`), fed from this context.
 *
 * Deliberately **not** the cost bearer (`cost-bearer.ts`): an action replaces that with its own
 * bracket — it pays for itself. The data changes of an action that an AI run triggers do however belong
 * to this run; only then does “Änderungen verwerfen” (discard changes) undo them as well.
 */
const speicher = new AsyncLocalStorage<{ runId: number; nurLesendeOperationen?: true }>();

/** Execute `fn` as part of the AI run `runId`; unchanged without an identifier. */
export function runInDatenLauf<T>(runId: number | null | undefined, fn: () => T): T {
  if (runId == null || !Number.isSafeInteger(runId) || runId <= 0) return fn();
  return speicher.run({ runId }, fn);
}

/**
 * Execute `fn` **outside** any run — for work that a run only triggers but does not
 * answer for: a workflow started by `action:completed` would otherwise inherit the context and write
 * under the run's identifier, also into foreign apps and after the run has been counted (review MCP S-25).
 */
export function ausserhalbDesDatenlaufs<T>(fn: () => T): T {
  return speicher.exit(fn);
}

/** The AI run that writes currently belong to — `undefined` outside a run. */
export function aktuellerDatenLauf(): number | undefined {
  return speicher.getStore()?.runId;
}

/**
 * Execute `fn` in the running AI run with the **boundary “read-only operations”** (ADR 0446): an
 * action that an agent executes without consent because each of its `connector_call`s only read, may not call
 * any other operation at the moment of sending — the step checks that at this boundary.
 *
 * Part of the data run, not a context of its own: a workflow started by an event of the action
 * runs `ausserhalbDesDatenlaufs` and therefore does not inherit the boundary — it does not belong to the agent's
 * run. Without a data run there is no autonomous execution (ADR 0252); then this is an error.
 */
export function runNurMitLesendenOperationen<T>(fn: () => T): T {
  const lauf = speicher.getStore();
  if (!lauf) throw new Error('runNurMitLesendenOperationen: no data run');
  return speicher.run({ ...lauf, nurLesendeOperationen: true }, fn);
}

/** Does the call run under the boundary “read-only operations”? */
export function nurLesendeOperationen(): boolean {
  return speicher.getStore()?.nurLesendeOperationen === true;
}

/**
 * The **workflow run** that is currently responsible for the record changes.
 * A context of its own beside the AI run: the identifiers come from
 * two tables (`ai_run`, `workflow_run`) and overlap, and the undoing applies only to
 * AI runs. Set by the workflow engine around every run and every resume; an action that
 * the workflow calls (`invoke_action`, `for_each`) thereby also writes under its identifier.
 */
const workflowSpeicher = new AsyncLocalStorage<{ runId: number }>();

/** Execute `fn` as part of the workflow run `runId`; unchanged without an identifier. */
export function runInWorkflowLauf<T>(runId: number | null | undefined, fn: () => T): T {
  if (runId == null || !Number.isSafeInteger(runId) || runId <= 0) return fn();
  return workflowSpeicher.run({ runId }, fn);
}

/** The workflow run that writes currently belong to — `undefined` outside. */
export function aktuellerWorkflowLauf(): number | undefined {
  return workflowSpeicher.getStore()?.runId;
}

/**
 * `set_config('morfira.run', …, true)` and `set_config('morfira.workflow_run', …, true)` as
 * **one** SQL expression for the FROM clause or a `SELECT` of its own. The identifiers are checked
 * integers from the own context and may therefore stand inline; **outside** a run
 * they are explicitly cleared, so that an earlier statement of the same transaction does not
 * linger on.
 */
export function laufSetzenSql(): string {
  const run = aktuellerDatenLauf();
  const workflowRun = aktuellerWorkflowLauf();
  return (
    `set_config('morfira.run', '${run ?? ''}', true) || ` +
    `set_config('morfira.workflow_run', '${workflowRun ?? ''}', true)`
  );
}

/**
 * The evidence (ADR 0420) as text for `set_config('morfira.nachweis', …)`: who vouches, who
 * executes. The history trigger reads it; if the responsible person is missing, it is counted
 * (`nachweisLuecken`). A value, not SQL text — user names enter the statement **bound**.
 */
export function nachweisWert(): string {
  return JSON.stringify(nachweisFuerSchreiben());
}

/** What a statement needs to execute queries — `pg` Pool and Client satisfy it. */
interface Abfragbar {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

/**
 * Sets for the running transaction what the history trigger needs to know about the writer
 * (ADR 0420) — **one** place instead of two designs. Before, actions and authored
 * sessions set run and workflow run, while table maintenance, template takeover and package import set only the
 * author (spike V5); now all of them set the evidence.
 *
 * - `username`: author (`morfira.user`); without it a set author stays untouched.
 * - `mitLauf`: also AI run and workflow run (`laufSetzenSql`). Only where it applied before — a
 *   run on table maintenance would make its transformations undoable, and that is a question of its own.
 */
export async function nachweisSetzen(
  db: Abfragbar,
  opts: { username?: string | undefined; mitLauf?: boolean } = {}
): Promise<void> {
  const teile = ["set_config('morfira.nachweis', $1, true)"];
  const werte: unknown[] = [nachweisWert()];
  if (opts.username !== undefined) {
    teile.push("set_config('morfira.user', $2, true)");
    werte.push(opts.username);
  }
  if (opts.mitLauf) teile.push(laufSetzenSql());
  await db.query(`SELECT ${teile.join(', ')}`, werte);
}

/**
 * Author and evidence as **one** bound value for write forms that have to set both in the same
 * statement (record store, `AUTHOR`): outside a transaction a
 * `set_config(…, true)` applies only to the one statement.
 */
export function autorWert(changedBy: string | null | undefined): string {
  return JSON.stringify({ user: changedBy ?? '', nachweis: nachweisWert() });
}

/**
 * Sets author, AI run (ADR 0251) and evidence (ADR 0420) for the history trigger — as part of
 * the same statement (FROM clause), because outside a transaction a `set_config(…, true)` applies only
 * to the one statement. `ph` is the placeholder for `autorWert(…)`: author and evidence
 * travel as **one** bound value, so that no name ever ends up in the SQL text.
 */
export function autorSetzenSql(ph: string): string {
  return (
    `(SELECT set_config('morfira.user', (${ph}::jsonb)->>'user', true) AS _u, ${laufSetzenSql()} AS _r,` +
    ` set_config('morfira.nachweis', (${ph}::jsonb)->>'nachweis', true) AS _n) AS _autor`
  );
}
