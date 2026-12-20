import {
  istOperationsQuelle,
  ladeOperationsQuelle,
} from '../data-sources/sources/api-operation.js';
import { AppError } from '../../middleware/error-handler.js';
import { pool } from '../../db/pool.js';
import { buildSystemContextTree } from '../context.js';
import { applyAppVariables } from '../app-variables.js';
import { runDataSourceQuery } from '../data-source.js';
import { listDiagnosticErrors, readRequestThread } from '../diagnostics/error-buffer.js';
import { assertKeinFreierPfad } from './tools-connector-lesen.js';
import {
  agentenQuellenSatz,
  freieQuelleGrund,
  pruefeQuelleFuerAgent,
  type AgentenQuellenGrund,
} from '../http-connectors/agenten-quellen.js';
import type { AgentTool, AgentToolContext } from './tools.js';

/**
 * **The assistant sees what the admin sees** (ADR 0146, building block 8b).
 *
 * The diagnostic core (ADR 0083/0084) made the assistant robust for server errors: `list_runs`,
 * `get_run_detail`, `debug_resolve_page`, `check_app`, `get_audit`, `list_events`, `get_ops_status`.
 * What was missing was everything below the tables and everything beyond the server:
 *
 *  - **The thread.** "What does the server know about this request?" — the admin has the request ID
 *    in front of them (diagnostics window, session panel, error message), the assistant could not
 *    redeem it.
 *  - **Errors of real users.** Of the error in the browser there was no trace on the server (D9);
 *    since ADR 0144 there is, and this tool reads it.
 *  - **The test run.** `test-data-source` was a route without a tool: the assistant could not try out a
 *    **hypothetical** source, only explain a stored one.
 *  - **Its own runs.** `ai_run` (migrations 135–137) was reachable only via `query_database` — the
 *    emergency exit for everything for which there is no tool.
 *
 * All four are **reading**, app-scoped (where an app is involved) and capped. They add no new power
 * to the assistant, but eyes: it can now look up what is logged anyway instead of rebuilding it.
 */

/** How many rows a tool returns at most — a context window is not storage. */
const LIMIT_MAX = 100;

function limitOf(input: Record<string, unknown>, standard: number): number {
  const roh = typeof input['limit'] === 'number' ? (input['limit'] as number) : standard;
  return Math.min(Math.max(Math.trunc(roh) || standard, 1), LIMIT_MAX);
}

function textOf(input: Record<string, unknown>, key: string): string | undefined {
  const wert = input[key];
  return typeof wert === 'string' && wert.trim() !== '' ? wert.trim() : undefined;
}

/** The same shape that `resolveRequestId` assigns — anything else is not even searched for. */
const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;

function appIdOf(input: Record<string, unknown>, ctx: AgentToolContext): number {
  // `0` is never an app — the model writes it instead of "omit" (finding D17); it counts as not given.
  const genannt =
    typeof input['appId'] === 'number' && input['appId'] !== 0
      ? (input['appId'] as number)
      : undefined;
  if (ctx.lockedAppId != null) {
    if (genannt != null && genannt !== ctx.lockedAppId) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `This run is locked to app ${ctx.lockedAppId}; it cannot touch app ${genannt}. Omit appId.`
      );
    }
    return ctx.lockedAppId;
  }
  const appId = genannt ?? ctx.appId;
  if (appId == null) throw new AppError(400, 'BAD_REQUEST', 'appId is required');
  return appId;
}

/**
 * **The test run only reads** (ADR 0169).
 *
 * `test_data_source` accepted every source the editor also knows — so also
 * `{ type: 'api', endpoint: <any address>, method: 'POST', body: … }`. That made the
 * "test run" a way of sending outward, without audit and without a human initiating it; with
 * `httpConnectorId` even with the credentials of a company connector. And the agent reads
 * third-party data: one sentence in a record sufficed to send it there.
 *
 * For the agent a narrower form therefore applies than in the editor, where a human writes the source:
 *  - for `api` only `GET`, no body, no custom header lines (auth and standard headers come
 *    from the connector, that is what it is for);
 *  - with `httpConnectorId` only a **relative** path — the host belongs to the connector (ADR 0164
 *    already holds an absolute address to its origin; here it does not exist in the first place);
 *  - no `${secret:…}` anywhere in the source: secrets belong in the connector, and a
 *    test run without a connector must not be able to carry one to an address it names itself.
 * Without a connector it stays with the SSRF protection of the normal path (`performHttpRequest`).
 */
export function assertLesenderProbelauf(ds: Record<string, unknown>): void {
  // The rule itself stands once (`freieQuelleGrund`) — the same applies to every agent tool that
  // executes a data source (ADR 0446, check H1). Only the test run's messages are here.
  const grund = freieQuelleGrund(ds);
  if (!grund) return;
  const meldung: Record<AgentenQuellenGrund, string> = {
    geheimnis:
      'test_data_source does not resolve secrets. A source that needs credentials uses an HTTP ' +
      'connector (httpConnectorId) — the connector carries them.',
    nicht_get:
      'test_data_source only READS: an api source is tried with GET only. A POST source can be ' +
      'written into an element and tested by the admin in the editor.',
    koerper: 'test_data_source sends no request body (GET only).',
    kopfzeilen:
      'test_data_source sends no custom headers — auth and default headers come from the HTTP ' +
      'connector (httpConnectorId).',
    absolut:
      'With httpConnectorId the endpoint is a RELATIVE path under the connector base ' +
      '(e.g. "/customers?limit=5") — never an absolute address.',
    freier_pfad_an_operationen: agentenQuellenSatz('freier_pfad_an_operationen'),
    operation_nicht_lesend: agentenQuellenSatz('operation_nicht_lesend'),
  };
  throw new AppError(400, 'BAD_REQUEST', meldung[grund]);
}

export const DIAGNOSTIC_TOOLS: AgentTool[] = [
  {
    untrustedOutput: true,
    definition: {
      name: 'get_request_trace',
      description:
        'Everything the server knows about ONE request, found by its correlation id (`requestId`): ' +
        'diagnostic errors (server AND browser), action runs, workflow runs, platform events and AI ' +
        'runs that this request started. THE tool when the admin quotes a reference from an error ' +
        'message, the session panel or the runtime diagnostics window — it turns "it broke at 14:32" ' +
        'into "this is what happened". Read-only.',
      input_schema: {
        type: 'object',
        properties: {
          requestId: { type: 'string', description: 'The correlation id (X-Request-Id).' },
        },
        required: ['requestId'],
      },
    },
    handler: async (input) => {
      const requestId = textOf(input, 'requestId') ?? '';
      if (!SAFE_ID.test(requestId)) {
        throw new AppError(400, 'BAD_REQUEST', 'requestId has an unexpected shape');
      }
      const faden = await readRequestThread(requestId);
      const leer =
        faden.errors.length === 0 &&
        faden.actionRuns.length === 0 &&
        faden.workflowRuns.length === 0 &&
        faden.events.length === 0 &&
        faden.aiRuns.length === 0;
      return JSON.stringify({
        ...faden,
        // An empty thread is a statement, not a breakdown — it belongs written down, otherwise
        // the model invents an explanation for it.
        ...(leer
          ? {
              note:
                'No records carry this id. Either nothing was logged for it (the request ' +
                'succeeded and started no run), or the id is from a different installation.',
            }
          : {}),
      });
    },
  },

  {
    untrustedOutput: true,
    definition: {
      name: 'list_diagnostic_errors',
      description:
        'The rolling error buffer: what failed recently — server 5xx AND errors that happened in a ' +
        "user's BROWSER (unhandled exceptions, render errors, failed resources). This is how you " +
        'answer "a user says they get a yellow box" without asking them to reproduce it. Filter by ' +
        '`since` (ISO timestamp), `route` (substring of the route pattern) and `source` ' +
        '("server" | "client"). Messages are redacted. Read-only.',
      input_schema: {
        type: 'object',
        properties: {
          since: { type: 'string', description: 'ISO timestamp — only newer entries.' },
          route: { type: 'string', description: 'Substring of the route pattern / page slug.' },
          source: { type: 'string', description: '"server" or "client".' },
          limit: { type: 'number', description: 'Max rows (default 20, max 100).' },
        },
      },
    },
    handler: async (input) => {
      const source = textOf(input, 'source');
      const zeilen = await listDiagnosticErrors({
        ...(textOf(input, 'since') ? { since: textOf(input, 'since') as string } : {}),
        ...(textOf(input, 'route') ? { route: textOf(input, 'route') as string } : {}),
        ...(source === 'server' || source === 'client' ? { source } : {}),
        limit: limitOf(input, 20),
      });
      return JSON.stringify(zeilen);
    },
  },

  {
    untrustedOutput: true,
    definition: {
      name: 'test_data_source',
      description:
        'Run a HYPOTHETICAL data source and report what came back — the same test run the editor ' +
        'offers (executed statement/address, bound values, duration, row count, error, first rows). ' +
        'Use it to VERIFY a source before you write it into an element: `{ "type": "sql", "query": ' +
        '"SELECT …" }`, `{ "type": "api", "httpConnectorId": 7, "endpoint": "/items" }`, ' +
        '`{ "type": "record", "collection": "…" }`. Nothing is saved, nothing is written; SQL is ' +
        'enforced read-only, an api source is tried with GET only (no body, no custom headers, no ' +
        'secrets; with a connector only a relative path), and the cache is bypassed so you see the ' +
        'real source and not a copy.',
      input_schema: {
        type: 'object',
        properties: {
          dataSource: { type: 'object', description: 'The data source config to try.' },
          params: { type: 'object', description: 'Optional page params for token resolution.' },
          appId: { type: 'number' },
        },
        required: ['dataSource'],
      },
    },
    handler: async (input, ctx) => {
      const dataSource = input['dataSource'];
      if (!dataSource || typeof dataSource !== 'object' || Array.isArray(dataSource)) {
        throw new AppError(400, 'BAD_REQUEST', 'dataSource (object) is required');
      }
      assertLesenderProbelauf(dataSource as Record<string, unknown>);
      const appId = appIdOf(input, ctx);
      // A connector with operations is read only via them (ADR 0446).
      await assertKeinFreierPfad(dataSource as Record<string, unknown>, appId);
      // An operation as a source (ADR 0443): reading only (the source checks itself) and here only GET —
      // a reading POST is sent by the administration's test run only after a human's confirmation.
      if (istOperationsQuelle(dataSource as Record<string, unknown>)) {
        const { op } = await ladeOperationsQuelle(dataSource as Record<string, unknown>, appId);
        if (op.method !== 'GET') {
          throw new AppError(
            400,
            'BAD_REQUEST',
            `test_data_source only reads with GET — operation "${op.key}" uses ${op.method}; the admin can try it in the editor.`
          );
        }
      }
      const context = buildSystemContextTree({ appId, username: ctx.username, isAdmin: true });
      const params = input['params'];
      if (params && typeof params === 'object') Object.assign(context.params, params);
      await applyAppVariables(context, appId);

      // The same rule as every other agent tool that executes a source (ADR 0446, H1) —
      // already met here by the checks above; it supplies the log of the free path.
      const entscheid = await pruefeQuelleFuerAgent(dataSource, appId, 'test_data_source');
      if (!entscheid.erlaubt) {
        throw new AppError(400, 'BAD_REQUEST', agentenQuellenSatz(entscheid.grund));
      }
      const begonnen = Date.now();
      const result = await runDataSourceQuery(
        dataSource as Record<string, unknown>,
        context,
        true,
        true,
        true,
        true
      );
      entscheid.nachher?.({
        ok: !result.debug?.error,
        dauerMs: Date.now() - begonnen,
        ...(result.rows ? { zeilen: result.rows.length } : {}),
      });
      const rows = (result.rows ?? []).slice(0, 5);
      return JSON.stringify({
        rowCount: result.rows?.length ?? 0,
        rows,
        // `rows: null` without an error means "an input is still missing here", not "broken" — the
        // difference decides what the assistant proposes next.
        pending: result.rows === null && !result.debug?.error,
        ...(result.debug ? { debug: result.debug } : {}),
      });
    },
  },

  {
    definition: {
      name: 'list_ai_runs',
      description:
        'Your OWN earlier runs (ai_run) in this app — not the one running now — including the run that CREATED this app ' +
        '(`created_this_app: true`; it ran from another app — get_ai_run on it gives the original request and the build plan): prompt, model, iterations, stop reason, tool calls with ' +
        'their outcome, tokens, duration and the human verdict (thumbs). Use it to answer "why did ' +
        'the assistant do that?" or to check whether a previous attempt already failed the same ' +
        'way. Filter by `kind` ("builder"/"assistant"/"skill"/"chat"/"council") and `onlyFailed`. ' +
        'Runtime runs (chat/council/skill) carry usage only, no prompt text. Read-only.',
      input_schema: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: 'builder | assistant | skill | chat | council' },
          onlyFailed: {
            type: 'boolean',
            description: 'Only runs with a stop reason or a bad verdict.',
          },
          limit: { type: 'number', description: 'Max rows (default 10, max 100).' },
        },
      },
    },
    handler: async (input, ctx) => {
      const kind = textOf(input, 'kind');
      const nurGescheitert = input['onlyFailed'] === true;
      const res = await pool.query(
        // Sorted by `id`, not by a time column: `ai_run` creates the row **before** the run
        // (ADR 0120), `finished_at` is empty for a crashed run — and `created_at`
        // does not exist there at all (migration 135).
        // The run that CREATED this app is listed under the app from which it ran. Without
        // it the assistant did not find its own plan in the new app (demo findings L2/A1).
        // It carries `created_this_app`, and the **running** run is missing: in demo run 909 it was
        // at the top, still without an answer, and the assistant read it instead of the plan — the task and
        // sample data from stage 1 were thus lost for all further stages.
        `WITH angelegt AS (
           SELECT run_id FROM app.audit_log
            WHERE app_id = $1 AND object_type = 'application'
              AND action = 'create' AND run_id IS NOT NULL)
         SELECT id, app_id, username, kind, model, iterations, budget, stop_reason,
                input_tokens, output_tokens, duration_ms, request_id, started_at, finished_at,
                (id IN (SELECT run_id FROM angelegt)) AS created_this_app
           FROM app.ai_run
          WHERE ($1::int IS NULL OR app_id = $1 OR id IN (SELECT run_id FROM angelegt))
            AND username = $5
            AND ($2::text IS NULL OR kind = $2)
            AND ($3::boolean IS FALSE OR stop_reason IS NOT NULL)
            AND ($6::int IS NULL OR id <> $6)
          ORDER BY id DESC
          LIMIT $4`,
        [
          ctx.appId,
          kind ?? null,
          nurGescheitert,
          limitOf(input, 10),
          ctx.username,
          ctx.runId ?? null,
        ]
      );
      return JSON.stringify(res.rows);
    },
  },

  {
    untrustedOutput: true,
    definition: {
      name: 'get_ai_run',
      description:
        'One of your own runs in full: the prompt, the tool call sequence with each call’s outcome, ' +
        'the reply and the verdict. Call it after list_ai_runs when you need to know WHAT a run ' +
        'actually tried. Read-only.',
      input_schema: {
        type: 'object',
        properties: { id: { type: 'number', description: 'ai_run id.' } },
        required: ['id'],
      },
    },
    handler: async (input) => {
      const id = typeof input['id'] === 'number' ? Math.trunc(input['id']) : NaN;
      if (!Number.isInteger(id) || id <= 0) {
        throw new AppError(400, 'BAD_REQUEST', 'id (positive number) is required');
      }
      const res = await pool.query(
        `SELECT id, app_id, username, kind, prompt, model, connection_slug, iterations, budget,
                stop_reason, tool_calls, input_tokens, output_tokens, duration_ms, reply,
                request_id, started_at, finished_at
           FROM app.ai_run WHERE id = $1`,
        [id]
      );
      const row = res.rows[0];
      if (!row) throw new AppError(404, 'NOT_FOUND', `ai_run ${id} not found`);
      return JSON.stringify(row);
    },
  },
];
