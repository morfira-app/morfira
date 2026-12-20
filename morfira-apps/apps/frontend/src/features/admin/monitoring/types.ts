import type { SchrittFehlerTeile } from '../../shared/schritt-fehler-satz.js';
// Response shapes of the monitoring endpoints — mirror of the backend
// `services/monitoring-service.ts` payloads (the API returns plain JSON, no shared package type).

export type MonitoringRange = '1h' | '24h' | '7d' | '30d';

export interface StatusCount {
  status: string;
  count: number;
}

export interface RunSummary {
  total: number;
  success: number;
  error: number;
  running: number;
  /** Created, not yet started (ADR 0445); older servers do not deliver it. */
  pending?: number;
  avgMs: number;
}

export interface TimeBucket {
  bucket: string;
  actionSuccess: number;
  actionError: number;
  workflowSuccess: number;
  workflowError: number;
}

export interface FailureRow {
  kind: string;
  id: number;
  appId: number | null;
  appName: string | null;
  objectName: string | null;
  status: string;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface MonitoringOverview {
  range: MonitoringRange;
  appId: number | null;
  generatedAt: string;
  actions: RunSummary;
  workflows: RunSummary;
  auditCount: number;
  sse: { users: number; connections: number };
  actionRunsByStatus: StatusCount[];
  workflowRunsByStatus: StatusCount[];
  timeSeries: TimeBucket[];
  byApp: { appId: number; appName: string; total: number; errors: number }[];
  topFailingActions: {
    actionId: number;
    name: string;
    appId: number;
    appName: string;
    errors: number;
    total: number;
  }[];
  slowestActions: { actionId: number; name: string; avgMs: number; runs: number }[];
  stepFailures: { kind: string; stepType: string; count: number }[];
  auditByAction: { action: string; count: number }[];
  auditByUser: { username: string; count: number }[];
  recentFailures: FailureRow[];
}

export interface RunStep {
  stepIndex: number;
  stepType: string;
  status: string;
  error: string | null;
  errorInfo?: SchrittFehlerTeile;
  output: unknown;
  /** Workflow: what the step changed in the variables (ADR 0414). */
  varsDiff?: VarsDiff | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}

/** What a step changed in the variables — values as a copy (files without content). */
export interface VarsDiff {
  neu?: Record<string, unknown>;
  geaendert?: Record<string, { vorher: unknown; nachher: unknown }>;
  entfernt?: string[];
}

/** A record change of a workflow run, from the history (ADR 0414). */
export interface ChangedRecord {
  appId: number;
  collection: string;
  recordKey: string;
  action: string;
  changedBy: string | null;
  changedAt: string | null;
  before: unknown;
  after: unknown;
}

/** The AI calls of a run from `ai_usage` (ADR 0466) — delivered for admins only. */
export interface LaufKi {
  aufrufe: number;
  /** Of these, to the connection to Core — only then is there something to see there. */
  anCore: number;
  ohnePreis: number;
  kosten: { currency: string; amount: number }[];
}

/** A run with a sought identifier (`GET /api/admin/monitoring/runs?rid=`, ADR 0466). */
export interface LaufMitKennung {
  kind: 'action' | 'workflow';
  id: number;
  objectName: string | null;
  status: string;
  startedAt: string | null;
}

export interface RunDetail {
  kind: 'action' | 'workflow';
  id: number;
  objectName: string | null;
  appId: number | null;
  appName: string | null;
  status: string;
  startedBy: string | null;
  /** The identifier of the run (ADR 0144/0466); older servers do not deliver it. */
  requestId?: string | null;
  ki?: LaufKi;
  error: string | null;
  /** Parts of a structured error (ADR 0440) or the key of the server's message (ADR 0591). */
  errorInfo?: SchrittFehlerTeile;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  steps: RunStep[];
  /** Workflow: copy of the variables at the end or at the wait point (ADR 0414). */
  vars?: Record<string, unknown> | null;
  /** Workflow: the records the run changed (ADR 0414). */
  changedRecords?: ChangedRecord[];
}
