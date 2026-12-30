import type { PoolClient, QueryConfig } from 'pg';
import type { ContextTree } from '@morfira/types';
import { isCastAbort, type BuilderProblem } from '@morfira/builder-shared';
import { resolveSqlTokens } from '@morfira/token-resolver';
import { sqlCreatesTable, sqlStatementScopes, sqlTouchesAllRows } from '@morfira/zod-schemas';

import { appSuchpfad, connectAppWriter, pool, schemaOfApp } from '../../db/pool.js';
import { assertReadOnly } from '../connectors/guards.js';

/**
 * Can the SQL of an action step run at all? (ADR 0641)
 *
 * A step that calls a function with the wrong types or names a column that does not exist fails on
 * every run — and was found by whoever pressed the button: `check_app` looked at the graph around the
 * statement, never at the statement, and the dry run only describes a `write`. Postgres answers without
 * running anything: `PREPARE` reads the statement, looks up tables, columns, functions and types, and
 * stops there. Asked is the role that runs the step (ADR 0218), with the parameters open as at runtime,
 * so the answer is the one the first click would have got.
 *
 * What only the values decide (a missing row, a broken rule) stays open: this check says “never”, not
 * “always”.
 */

interface AuthoredStep {
  id: string;
  name: string;
  type: 'query' | 'write';
  query: string;
  allRows: boolean;
}

interface Statement extends AuthoredStep {
  text: string;
  parameters: number;
}

const EMPTY: ContextTree = {
  sys: {},
  user: {},
  app: {},
  page: { elements: {} },
  params: {},
  flow: {},
  vars: {},
} as unknown as ContextTree;

/** What `PREPARE` accepts. `TRUNCATE`, `CALL` or `CREATE TEMP TABLE` run too, but cannot be asked about. */
const PREPARABLE = /^\(*\s*(?:select|with|insert|update|delete|merge|values|table)\b/i;
const LEADING_COMMENTS = /^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/;
/** SQLSTATE classes that judge the statement: syntax and names, literals, schemas, limits. */
const ABOUT_THE_STATEMENT = /^(?:0A|22|3F|42|54)/;
const UNDEFINED_TABLE = '42P01';

/** `UPDATE`/`DELETE` without `WHERE` and `TRUNCATE` need an explicit confirmation (ADR 0220). */
export function assertAllRowsConfirmed(text: string, allRows: boolean | undefined): void {
  if (allRows === true || !sqlTouchesAllRows(text)) return;
  throw new Error(
    'This write step changes or deletes ALL rows (UPDATE/DELETE without WHERE, TRUNCATE) — confirm it explicitly (allRows) or add a condition'
  );
}

function authoredSteps(config: unknown): AuthoredStep[] {
  const nodes = (config as { nodes?: unknown } | null)?.nodes;
  if (!Array.isArray(nodes)) return [];
  return (nodes as Array<Record<string, unknown> | null>).flatMap((n) => {
    const type = n?.['type'];
    const query = n?.['query'];
    // An external connector is another database with a dialect of its own.
    if ((type !== 'query' && type !== 'write') || typeof query !== 'string' || n?.['connectorId'])
      return [];
    const id = String(n?.['id'] ?? '');
    const name = typeof n?.['name'] === 'string' && n['name'] ? n['name'] : type;
    return [{ id, name, type, query, allRows: n?.['allRows'] === true }];
  });
}

const problem = (step: AuthoredStep, messageKey: string, reason: string): BuilderProblem => ({
  id: `step-sql:${step.id}`,
  severity: 'error',
  messageKey,
  messageParams: { name: step.name, reason },
  targetId: step.id,
});
const rejected = (step: AuthoredStep, reason: string) =>
  problem(step, 'problems.stepSqlRejected', reason);
/** `reason` is for the assistant; the panel has the whole sentence in its own language. */
const tokenIsText = (step: AuthoredStep) =>
  problem(
    step,
    'problems.stepTokenInText',
    "a ${…} placeholder inside a longer text in quotes or in a comment is not replaced — join it instead: '%' || ${…} || '%'"
  );

/** The rules the step itself applies before it asks the database — the same functions, the same words. */
function refusedByTheStep(step: Statement): BuilderProblem | null {
  try {
    if (step.type === 'query') assertReadOnly(step.text);
    else assertAllRowsConfirmed(step.text, step.allRows);
    return null;
  } catch (err) {
    return rejected(step, (err as Error).message);
  }
}

function canBeAsked(step: Statement): boolean {
  if (!PREPARABLE.test(step.text.replace(LEADING_COMMENTS, ''))) return false;
  // Without parameters several statements in one step do run — one after the other, not to be prepared.
  if (step.parameters === 0 && sqlStatementScopes(step.text).length > 1) return false;
  // “No” by a failing cast: reported with the better way out (ADR 0387).
  return !isCastAbort(step.text);
}

/**
 * The problems of the authored SQL of several actions, by the key of the action. One connection, one
 * read-only transaction that is always rolled back.
 */
export async function actionStatementProblems<K>(
  appId: number,
  actions: ReadonlyArray<readonly [key: K, config: unknown]>
): Promise<Map<K, BuilderProblem[]>> {
  const found = new Map<K, BuilderProblem[]>();
  const open: Array<{ key: K; step: Statement; ownTables: boolean }> = [];
  for (const [key, config] of actions) {
    const steps = authoredSteps(config).map((step): Statement => {
      const { text, values } = resolveSqlTokens(step.query, EMPTY, true, {
        nullBinden: () => true,
      });
      return { ...step, text, parameters: values.length };
    });
    // A step may create a temporary table for the next one; that one cannot be known yet.
    const ownTables = steps.some((s) => sqlCreatesTable(s.text));
    const problems: BuilderProblem[] = [];
    for (const step of steps) {
      const refusal = refusedByTheStep(step);
      if (refusal) problems.push(refusal);
      else if (canBeAsked(step)) open.push({ key, step, ownTables });
    }
    found.set(key, problems);
  }
  if (open.length === 0) return found;

  const writer = await connectAppWriter(appId);
  // Without per-app roles the steps run on the run connection with the app's search path (ADR 0497).
  const db = writer ?? (await pool.connect());
  try {
    await db.query('BEGIN TRANSACTION READ ONLY');
    await db.query("SET LOCAL statement_timeout = '5s'; SET LOCAL lock_timeout = '1s'");
    const schema = writer ? null : await schemaOfApp(appId);
    if (schema) await db.query(`SET LOCAL search_path = ${appSuchpfad(schema)}`);
    for (const [i, { key, step, ownTables }] of open.entries()) {
      const verdict = await ask(db, `morfira_check_${i}`, step, ownTables);
      if (verdict) found.get(key)!.push(verdict);
    }
    return found;
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    // Thrown away, not returned: a prepared statement outlives the rollback and would stay on it.
    db.release(true);
  }
}

/** Comments, texts and quoted names — read together, so that an apostrophe in a comment opens no text. */
const QUOTED = /--[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|'(?:[^']|'')*'/g;

/** A placeholder inside a longer text in quotes, not one that fills the quotes. */
const tokenInText = (query: string): boolean =>
  [...query.matchAll(QUOTED)].some(
    ([part]) => part.startsWith("'") && part.includes('${') && !/^'\$\{[^}]*\}'$/.test(part)
  );

async function ask(
  db: PoolClient,
  name: string,
  step: Statement,
  ownTables: boolean
): Promise<BuilderProblem | null> {
  // `extended` makes Postgres take exactly one command: `…; COMMIT; DELETE …` is refused, not run.
  const prepare: QueryConfig & { queryMode: 'extended' } = {
    text: `PREPARE ${name} AS ${step.text}`,
    queryMode: 'extended',
  };
  try {
    await db.query('SAVEPOINT step');
    await db.query(prepare);
    const known = await db.query<{ parameters: number }>(
      'SELECT cardinality(parameter_types) AS parameters FROM pg_prepared_statements WHERE name = $1',
      [name]
    );
    const takes = known.rows[0]?.parameters ?? 0;
    // A `$1` written by hand: the run has no value for it.
    if (takes > step.parameters) return rejected(step, `there is no parameter $${takes}`);
    // Inside quotes or a comment a placeholder is text; the run hands over a value nobody takes.
    return takes < step.parameters ? tokenIsText(step) : null;
  } catch (err) {
    const { code = '', message, hint } = err as { code?: string; message: string; hint?: string };
    if (!ABOUT_THE_STATEMENT.test(code) || (ownTables && code === UNDEFINED_TABLE)) return null;
    // `interval '${params.n} days'`: Postgres complains about a `$1` that nobody wrote.
    if (tokenInText(step.query)) return tokenIsText(step);
    return rejected(step, hint ? `${message}. ${hint}` : message);
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT step');
  }
}
