import type { BuilderProblem } from '@morfira/builder-shared';
import { logger } from '../../logger.js';
import { actionStatementProblems } from '../actions/statement-check.js';

/**
 * What the database says about the SQL of the actions, as the assistant reads it (ADR 0641): in
 * `check_app` next to the other findings of an action, and right after saving one — there it is one
 * correction away instead of one round of `check_app`.
 */

/** Stands in the result of `check_app` when Postgres could not be asked: silence would read as “fine”. */
const NOT_ASKED =
  'The SQL of the action steps was NOT checked (the database did not answer) — do not report it as fine.';

export async function actionSqlFindings<K>(
  appId: number,
  actions: ReadonlyArray<readonly [key: K, config: unknown]>
): Promise<{ problems: Map<K, BuilderProblem[]>; note?: string }> {
  try {
    return { problems: await actionStatementProblems(appId, actions) };
  } catch (err) {
    logger.warn({ err, appId }, 'The SQL of the action steps could not be checked');
    return { problems: new Map(), note: NOT_ASKED };
  }
}

/** Addition to the result of `create_action`/`update_action` — empty if the database accepts every step. */
export async function savedActionSql(
  appId: number,
  config: unknown
): Promise<Record<string, unknown>> {
  const found = (await actionSqlFindings(appId, [['saved', config]])).problems.get('saved') ?? [];
  if (found.length === 0) return {};
  return {
    sqlProblems: found.map((p) => ({
      step: p.messageParams?.['name'],
      problem: p.messageParams?.['reason'],
    })),
    sqlNote:
      'The action is saved, but these steps fail on EVERY run: the database rejects their SQL. Fix them now with ONE update_action.',
  };
}
