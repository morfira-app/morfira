import type { PoolClient } from 'pg';
import type { ContextTree } from '@morfira/types';
import type { ActionStep } from '@morfira/zod-schemas';
import type { SchrittFehlerInfo } from '../schritt-fehler-sicht.js';

/** An event a step asks to emit; replayed on the frontend bus after a successful run.
 *  `broadcast` events are instead delivered via SSE to every connected user with app access
 *  (ADR 0057) and stripped from the HTTP replay, so the trigger never sees them twice. */
export interface EmittedEvent {
  eventName: string;
  payload?: unknown;
  broadcast?: boolean;
}

/**
 * A notification a `notify` step inserted within the run transaction. Pushed to the recipient
 * via SSE by the engine only **after** COMMIT, so a rolled-back run pushes nothing.
 */
export interface PendingNotification {
  id: number;
  appId: number;
  recipient: string;
  level: string;
  title: string;
  body?: string;
  createdAt: string;
}

/** Everything a step handler may read/use. Steps run inside one DB transaction. */
export interface StepContext {
  /** Token tree; `context.vars` is the same object as `vars` below. */
  context: ContextTree;
  /** Run-local variables (`${vars.KEY}`). Step outputs are written here under `resultKey`. */
  vars: Record<string, unknown>;
  /** Admin may use raw-SQL (`||`) token syntax. */
  isAdmin: boolean;
  /** Dry-run (R4): side-effect steps report what they *would* do instead of doing it. */
  dryRun: boolean;
  /**
   * Test run with effect (ADR 0566): data steps (`write`, `upsert_record`, `delete_record`)
   * really write — the run is rolled back anyway —, so that the preview can show what
   * would happen. Only together with `dryRun`; everything with an effect to the outside stays `{ would }`.
   */
  vorschau?: boolean;
  /** Aborts on timeout — long-running steps (`delay`) must honour it. */
  signal: AbortSignal;
  /** Transaction client shared by all steps of the run. */
  client: PoolClient;
  /**
   * Connection for authored SQL (`query`/`write`, ADR 0218) — the app's write role, committed
   * with the run. If it is missing (tests, older callers), `client` applies.
   */
  authoredClient?: () => Promise<PoolClient>;
  /** Collector for `emit_event` steps. */
  events: EmittedEvent[];
  /** Collector for `notify` steps — flushed via SSE after the run commits. */
  notifications: PendingNotification[];
  /** Collector for export steps (`excel_export`/`pdf_export`) — returned in the run HTTP response,
   *  never persisted (avoids bloating the run `result` JSONB). The button bridges these to a download. */
  artifacts: ExportArtifact[];
  /**
   * Action-id call stack of the run (top-level action first). The orchestration steps
   * (`invoke_action`/`for_each`/`try`) push the sub-action they enter and reject re-entering an id
   * already on the stack — a synchronous cycle guard, since inline sub-graphs share the call stack.
   */
  invokeStack: number[];
  /**
   * The parameters that the action declares in its contract (ADR 0565): if one is missing,
   * authored SQL binds it as `NULL` instead of leaving `${params.x}` raw.
   */
  vertragsParameter?: ReadonlySet<string>;
}

/** A generated file produced by an export step; delivered to the caller as a base64 download. */
export interface ExportArtifact {
  filename: string;
  mimeType: string;
  base64: string;
}

export interface StepResult {
  /**
   * The line in the run log (`application_action_run_step.output`) — and, as long as `value` is missing,
   * also the value under `resultKey`.
   */
  output?: unknown;
  /**
   * What `vars[resultKey]` gets when it differs from the log: the rows of `parse_file`, the
   * text of `ocr_extract`, the file of `load_resource`. The log keeps the short form — the
   * full data would otherwise appear there a second time (the run keeps `vars` anyway).
   */
  value?: unknown;
  /** Which outgoing edge handle to follow: `true`/`false` for `condition`, a case handle for `switch`. */
  branch?: string;
  /**
   * An error that the step caught (`try`, `for_each … collect`, ADR 0440 § 3): the run goes
   * on, the log line records it — neutral text in `error`, the full parts including the
   * remote side's message in `error_info`. Otherwise it would stay nowhere, because the variables do not get
   * it. The run view shows it only to admins.
   */
  gefangen?: { message: string; info?: SchrittFehlerInfo };
}

export type StepHandler<S extends ActionStep = ActionStep> = (
  step: S,
  ctx: StepContext
) => Promise<StepResult>;
