import type { Pool, PoolClient } from 'pg';
import { capabilityMatches } from '@morfira/zod-schemas';

import { assertPluginUrl } from './actions/url-guard.js';
import { guardedFetch, readBodyText } from './http-fetch.js';
import { runJsTransform } from './skills/sandbox/js-runner.js';
import { resolveSecret } from './secrets/index.js';

/**
 * The two **extensible** step cores — out-of-process (`remote_call`) and a stored
 * computation rule in the sandbox (`js_transform`) —, separated from their action handlers so that
 * the workflow engine can call them too.
 *
 * The reason is an imbalance with consequences: `remote_call` is the intended landing place for
 * everything that has to run **outside** the backend process — a browser service, a
 * special library, a foreign system with its own protocol. It existed only in actions. A
 * workflow, i.e. the place for time- and event-driven flows, reached this landing place only
 * through a purpose-built intermediate action.
 *
 * Both cores accept a `client` (transaction client of the action **or** the workflow's pool) —
 * they only read, so the difference does not matter to them.
 */

/** What database access both engines can bring along. */
export type Queryable = Pick<Pool | PoolClient, 'query'>;

const REMOTE_TIMEOUT_MS = 15_000;
const CONTRACT_VERSION = '1';

export interface RemoteStepInput {
  client: Queryable;
  stepKey: string;
  input: unknown;
  params: Record<string, string>;
  /** App for resolving the optional service token; often none in a cross-app workflow. */
  appId?: number | undefined;
  signal: AbortSignal;
}

/**
 * Calls a skill-provided out-of-process step.
 *
 * **Security boundary = process boundary** (ADR 0032/AL6): the service is reached only if its
 * skill is active **and** holds a `net:plugin:<host>` grant on the manifest-fixed address;
 * `assertPluginUrl` blocks anything foreign to http(s) and the metadata range. A crashing or slow
 * service only topples the step, never the backend.
 */
export async function callRemoteStep(opts: RemoteStepInput): Promise<unknown> {
  const def = await opts.client.query<{
    service_url: string;
    secret_ref: string | null;
    skill_id: number;
  }>(
    `SELECT r.service_url, r.secret_ref, r.skill_id
       FROM app.skill_remote_step r
       JOIN app.skill s ON s.id = r.skill_id
      WHERE r.step_key = $1 AND s.status = 'active'`,
    [opts.stepKey]
  );
  const row = def.rows[0];
  if (!row) {
    throw new Error(`remote_call: step '${opts.stepKey}' not found or its skill is not active`);
  }

  const host = new URL(row.service_url).hostname; // without port (capability scope is host-granular)
  const grants = await opts.client.query<{ capability: string }>(
    "SELECT capability FROM app.skill_grant WHERE skill_id = $1 AND capability LIKE 'net:plugin:%'",
    [row.skill_id]
  );
  const granted = grants.rows.some((g) => capabilityMatches(g.capability, `net:plugin:${host}`));
  if (!granted) {
    throw new Error(`remote_call: skill lacks the net:plugin:${host} grant`);
  }

  await assertPluginUrl(row.service_url, { resolveDns: true });

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-morfira-plugin-contract': CONTRACT_VERSION,
  };
  const token = await resolveSecret(row.secret_ref, opts.appId ? { appId: opts.appId } : {});
  if (token) headers['authorization'] = `Bearer ${token}`;

  // Process boundary: its own timeout, additionally coupled to the run abort.
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  opts.signal.addEventListener('abort', onAbort);
  const timer = setTimeout(() => controller.abort(), REMOTE_TIMEOUT_MS);
  try {
    // Internal service (ADR 0170): no redirect, reply read with a size limit.
    const { response: res, url } = await guardedFetch(
      row.service_url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ step: opts.stepKey, input: opts.input, params: opts.params }),
        signal: controller.signal,
      },
      { kind: 'internal', label: 'remote_call' }
    );
    const text = await readBodyText(res, url);
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    if (!res.ok) {
      throw new Error(`remote_call: plugin service returned HTTP ${res.status}`);
    }
    if (body && typeof body === 'object' && 'error' in body) {
      throw new Error(`remote_call: ${String((body as { error: unknown }).error)}`);
    }
    return body && typeof body === 'object' && 'output' in body
      ? (body as { output: unknown }).output
      : body;
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('remote_call: plugin service timed out or was aborted', { cause: err });
    }
    throw err instanceof Error ? err : new Error(`remote_call: ${String(err)}`, { cause: err });
  } finally {
    clearTimeout(timer);
    opts.signal.removeEventListener('abort', onAbort);
  }
}

export interface JsTransformOutput {
  ok: boolean;
  value: unknown;
  error: string | null;
  durationMs: number;
  codeHash: string;
}

/**
 * Runs a **stored** computation rule of the app in the QuickJS sandbox (ADR 0068).
 *
 * The code comes from the database, not from the step: if it were stored in the step, LLM-generated
 * code would travel along on every run — attackable and not reproducible over time.
 */
export async function runStoredJsTransform(
  client: Queryable,
  appId: number,
  fnName: string,
  input: unknown
): Promise<JsTransformOutput> {
  const res = await client.query<{ code: string; code_hash: string; timeout_ms: number }>(
    `SELECT code, code_hash, timeout_ms
       FROM app.application_js_function
      WHERE app_id = $1 AND name = $2 AND is_active = true`,
    [appId, fnName]
  );
  const fn = res.rows[0];
  if (!fn) {
    // Deterministic failure instead of silently continuing: a missing or deactivated
    // rule is a build error, not a data error.
    throw new Error(`js_transform: function '${fnName}' not found or inactive in this app`);
  }

  const result = await runJsTransform(fn.code, input, { timeoutMs: fn.timeout_ms });
  return {
    ok: result.ok,
    value: result.value ?? null,
    error: result.error ?? null,
    durationMs: result.durationMs,
    codeHash: fn.code_hash,
  };
}
