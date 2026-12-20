import type { ContextTree } from '@morfira/types';
import { pool } from '../../db/pool.js';
import { audit } from '../audit-service.js';
import '../actions/engine.js'; // side-effect: registers all core + macro step handlers
import { executeMacro } from '../actions/macro-steps.js';
import type { MacroStep } from '../actions/step-types.js';
import type { StepContext } from '../actions/types.js';
import { authoredSession } from '../actions/authored-session.js';
import { ORTSZEIT_SETZEN_SQL } from '../records/locale-coerce.js';

/**
 * Skill macro runner (agentic low code, stage D / AL8). Runs **one** skill-provided macro step
 * (`action_step_type_manifest`, `created_by='skill:<key>'`) as a self-contained operation — the
 * execution primitive behind the runtime agent tools.
 *
 * Reuse instead of a parallel engine: the **existing** `macro` step handler expands the manifest on
 * the same transaction and enforces the AL3 capability gate in the process (skill-own body steps
 * without `skill_grant` fail deterministically). Only the transaction shell is added here:
 * BEGIN → handler → COMMIT (or ROLLBACK on `dryRun` = R4) and one audit entry per call. A crashing
 * step never takes the backend down — it results in `status:'error'`.
 */

const DEFAULT_TIMEOUT_MS = 30_000;

export interface RunSkillMacroOptions {
  appId: number;
  macroType: string;
  /** Tool inputs of the model: set as **values**, never resolved as a token template. */
  params: Record<string, string>;
  context: ContextTree;
  isAdmin: boolean;
  username: string;
  /** R4: describe the effect, roll the transaction back instead of committing. */
  dryRun?: boolean;
}

export interface SkillMacroResult {
  status: 'success' | 'error';
  output?: unknown;
  vars: Record<string, unknown>;
  error?: string;
}

export async function runSkillMacro(opts: RunSkillMacroOptions): Promise<SkillMacroResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  const vars: Record<string, unknown> = {};
  opts.context.vars = vars;

  const client = await pool.connect();
  // Authored SQL in the macro as the app's write role (ADR 0218), as in the action run.
  const authored = authoredSession(opts.appId, client, opts.username);
  try {
    await client.query('BEGIN');
    await client.query(ORTSZEIT_SETZEN_SQL); // ADR 0408, as in the action run
    const stepCtx: StepContext = {
      context: opts.context,
      vars,
      isAdmin: opts.isAdmin,
      dryRun: opts.dryRun ?? false,
      signal: controller.signal,
      client,
      authoredClient: () => authored.get(),
      events: [],
      notifications: [],
      artifacts: [],
      invokeStack: [],
    };
    const step: MacroStep = {
      type: 'macro',
      macroType: opts.macroType,
      params: opts.params,
      onError: 'abort',
    };
    // The params are tool inputs of the model — values, not templates (ADR 0184).
    const result = await executeMacro(step, stepCtx, 'wert');
    if (opts.dryRun) await authored.rollback();
    else await authored.commit();
    await client.query(opts.dryRun ? 'ROLLBACK' : 'COMMIT');
    await audit({
      appId: opts.appId,
      username: opts.username,
      action: 'invoke',
      objectType: 'skill',
      objectId: opts.macroType,
      after: { via: 'runtime-agent', dryRun: opts.dryRun ?? false, status: 'success' },
    });
    return { status: 'success', output: result.output, vars };
  } catch (err) {
    await authored.rollback();
    await client.query('ROLLBACK').catch(() => undefined);
    const message = controller.signal.aborted
      ? 'skill macro timed out'
      : err instanceof Error
        ? err.message
        : String(err);
    await audit({
      appId: opts.appId,
      username: opts.username,
      action: 'invoke',
      objectType: 'skill',
      objectId: opts.macroType,
      after: {
        via: 'runtime-agent',
        dryRun: opts.dryRun ?? false,
        status: 'error',
        error: message,
      },
    });
    return { status: 'error', vars, error: message };
  } finally {
    clearTimeout(timeout);
    authored.release();
    client.release();
  }
}
