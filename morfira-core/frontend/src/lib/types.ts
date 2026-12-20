// Hand-maintained API types (OpenAPI type generation is a follow-up).

export interface Setting {
  key: string
  value: string
  value_type: string
  description: string
  category: string
  /** Display name of the category in the request's language; `category` stays the key. */
  category_label?: string
}

export interface Model {
  id: string
  name: string
  provider: string
  litellm_model: string
  api_base: string | null
  has_api_key: boolean
  capabilities: Record<string, unknown>
  temperature_default: number | null
  cost_per_1k_in: number | null
  cost_per_1k_out: number | null
  active: boolean
  // PII protection (ADR-050): setting (`null` = default) and what actually applies.
  data_location: 'local' | 'external' | null
  pii_action: PiiAction | null
  file_action: 'block' | 'allow' | null
  effective_data_location: 'local' | 'external'
  effective_pii_action: PiiAction
  effective_file_action: 'block' | 'allow'
}

export type PiiAction = 'pseudonymize' | 'redact' | 'block' | 'measure' | 'off'

export interface SecurityFinding {
  code: string
  severity: string
  message: string
  file: string
  line: number
}

export interface SecurityReport {
  findings: SecurityFinding[]
}

export interface PluginInfo {
  id: string
  name: string
  version: string
  type: string
  module_path: string
  entrypoint: string
  config: Record<string, unknown>
  active: boolean
  last_error: string | null
  loaded: boolean
  security_findings: SecurityReport | null
}

export interface Collection {
  id: string
  name: string
  embedder_plugin: string
  embedder_options: Record<string, unknown>
  embedding_dim: number
  chunk_size: number
  chunk_overlap: number
  active: boolean
}

export interface DocumentInfo {
  id: string
  title: string
  uri: string
  status: string
  error: string | null
  chunk_count: number
}

export interface Source {
  id: string
  name: string
  plugin: string
  config: Record<string, unknown>
  has_secret: boolean
  sync_interval_minutes: number | null
  last_sync: string | null
  active: boolean
}

export interface Rule {
  id: string
  name: string
  action: string
  match: Record<string, unknown>
  params: Record<string, unknown>
  order_index: number
  active: boolean
}

export interface SetupPrompt {
  type: string
  content: string
  order_index: number
}

export interface Setup {
  id: string
  slug: string
  name: string
  mode: string
  model: string | null
  root_agent: string | null
  config: Record<string, unknown>
  variables: Record<string, unknown>
  auth_mode: string
  rate_limit: number | null
  active: boolean
  prompts: SetupPrompt[]
  collections: { collection: string; top_k: number | null; max_distance: number | null }[]
  tools: { tool: string; config_override: Record<string, unknown> }[]
  skills: string[]
  mcp_servers: string[]
}

export interface PromptTemplate {
  id: string
  name: string
  description: string
  body: string
  active: boolean
}

export interface TemplateVariable {
  name: string
  description: string
}

export interface ToolDef {
  id: string
  name: string
  kind: string
  plugin: string | null
  mcp_tool: string | null
  description: string
  default_config: Record<string, unknown>
  active: boolean
}

export interface McpServer {
  id: string
  name: string
  transport: string
  endpoint: string | null
  command: string | null
  args: string[]
  has_auth: boolean
  config: Record<string, unknown>
  active: boolean
  last_error: string | null
  tool_count: number | null
}

export interface SkillItem {
  type: string
  content: string
  order_index: number
}

export interface Skill {
  id: string
  name: string
  description: string
  active: boolean
  items: SkillItem[]
}

export interface Agent {
  id: string
  name: string
  parent: string | null
  model: string | null
  profile_md: string
  playbook_md: string | null
  variables: Record<string, unknown>
  temperature: number | null
  max_iterations: number
  max_tokens_per_day: number | null
  routing_keywords: string[]
  pre_search: boolean
  heartbeat_cron: string | null
  heartbeat_enabled: boolean
  reflection_enabled: boolean
  output_schema: Record<string, unknown>
  playbook_suggestion: string | null
  active: boolean
  prompts: SetupPrompt[]
  tools: { tool: string; config_override: Record<string, unknown> }[]
  skills: string[]
  collections: string[]
}

export interface MemoryEntry {
  id: string
  kind: string
  content: string
  /** Whom the entry belongs to; null means agent-wide (ADR-024). */
  owner: string | null
  created_at: string | null
}

export interface VersionInfo {
  version: number
  created_by: string | null
  created_at: string | null
}

export interface Approval {
  id: string
  requester: string
  action_type: string
  payload: Record<string, unknown>
  status: string
  decided_by: string | null
  result: string | null
  created_at: string | null
}

export interface Task {
  id: string
  title: string
  body: string
  status: string
  created_by: string
  assigned_to: string | null
  result: string | null
  created_at: string | null
}

export interface MessageInfo {
  id: string
  sender: string
  recipient: string
  subject: string
  body: string
  read_at: string | null
  created_at: string | null
}

export interface Channel {
  id: string
  name: string
  plugin: string
  config: Record<string, unknown>
  events: string[]
  active: boolean
}

export interface EventRule {
  id: string
  event: string
  action: string
  params: Record<string, unknown>
  active: boolean
}

export interface Contact {
  id: string
  name: string
  kind: string
  address: string | null
}

export interface Stats {
  requests_24h: number
  tokens_in_24h: number
  tokens_out_24h: number
  agent_runs_24h: number
  failed_runs_24h: number
  tool_calls_24h: number
  failed_tool_calls_24h: number
  cost_24h: number
  pending_approvals: number
  documents: number
  setups: number
  agents: number
  models: number
}

export type TimeWindow = '1h' | '24h' | '7d' | '30d'

export interface TimeseriesPoint {
  bucket: string
  requests: number
  errors: number
  tokens_in: number
  tokens_out: number
  cost: number
}

export interface Timeseries {
  window: string
  bucket_seconds: number
  series: TimeseriesPoint[]
}

export interface ToolStat {
  tool_name: string
  calls: number
  errors: number
  error_rate: number
  avg_ms: number
  p95_ms: number
}

export interface RouteStat {
  route: string
  method: string
  count: number
  errors: number
  error_rate: number
  avg_ms: number
  p95_ms: number
  max_ms: number
}

export interface CostRow {
  model?: string
  agent?: string
  tokens_in: number
  tokens_out: number
  messages?: number
  runs?: number
  cost: number
}

export interface CostBreakdown {
  window: string
  total_cost: number
  by_model: CostRow[]
  by_agent: CostRow[]
}

export interface AutonomyMetrics {
  window: string
  approvals_total: number
  approvals_by_status: Record<string, number>
  avg_decision_seconds: number
  avg_execution_seconds: number
  tasks_open: number
  tasks_in_progress: number
  tasks_done_window: number
  tasks_overdue: number
}

export interface Health {
  status: 'ok' | 'degraded' | 'down'
  db_ok: boolean
  requests_1h: number
  errors_1h: number
  error_rate_1h: number
  pending_approvals: number
  active_heartbeats: number
  last_heartbeat_at: string | null
}

export interface ToolCall {
  tool_name: string
  status: string
  duration_ms: number
  args_redacted: Record<string, unknown>
  created_at: string | null
}

export interface RunDetail extends RunInfo {
  tools: ToolCall[]
}

export interface FeedbackComment {
  rating: number
  category: string | null
  comment: string | null
  setup_slug: string | null
  created_at: string | null
}

export interface FeedbackSummary {
  window: string
  total: number
  positive: number
  negative: number
  avg_rating: number
  by_category: Record<string, number>
  recent_comments: FeedbackComment[]
}

export interface ApiKey {
  id: string
  name: string
  scopes: string[]
  /** Only effective for the `mcp` scope: the groups whose documents this access may see. */
  principal_groups: string[]
  active: boolean
  last_used_at: string | null
  created_at: string | null
  key?: string // present only in the create response (shown once)
}

/** Scopes a budget can be bound to (backend: `budgets.SCOPES`). */
export type BudgetScope = 'global' | 'agent' | 'mcp_client'

export interface Budget {
  id: string
  scope_type: BudgetScope
  scope_ref: string | null
  limit_cost: number | null
  limit_tokens: number | null
  warn_pct: number
  enforce: boolean
  active: boolean
  used_cost?: number
  used_tokens?: number
  ratio?: number
  state?: 'ok' | 'warning' | 'exhausted'
}

export interface RunInfo {
  id: string
  agent: string
  trigger: string
  question: string
  answer: string | null
  agent_path: string[]
  tokens_in: number
  tokens_out: number
  duration_ms: number
  status: string
  error: string | null
  created_at: string | null
}

export interface LogEntry {
  ts: string
  level: string
  logger: string
  message: string
}

// Eval (admin_eval.py)
export interface EvalDataset {
  id: string
  name: string
  description: string
  created_at: string | null
}

export interface EvalCase {
  id: string
  input: string
  expected: string | null
}

export interface EvalRun {
  id: string
  dataset_id: string
  setup_slug: string
  evaluator: string
  status: string
  score: number | null
  total: number
  passed_count: number
  error: string | null
  created_at: string | null
  finished_at: string | null
}

export interface EvalResult {
  id: string
  case_id: string | null
  input: string
  output: string
  expected: string | null
  passed: boolean
  score: number
  rationale: string | null
}

export interface EvalRunDetail extends EvalRun {
  results: EvalResult[]
}

export interface OptimizeCandidate {
  label: string
  instruction: string
  score: number
}

export interface OptimizeResult {
  agent: string
  best: OptimizeCandidate
  ranked: OptimizeCandidate[]
}

// Tracing (admin_tracing.py) — spans arrive flat with parent_id references.
export interface TraceRow {
  trace_id: string
  name: string | null
  spans: number
  total_ms: number
  ended_at: string | null
}

export interface Span {
  id: string
  trace_id: string
  parent_id: string | null
  name: string
  kind: string
  status: string
  attributes: Record<string, unknown>
  duration_ms: number
  created_at: string | null
}

// Setup recipes (admin_setups.py + recipes.py)
export interface Recipe {
  key: string
  name: string
  description: string
  mode: string
  needs_collection: boolean
  tools: string[]
}

// Agent ACE / governance (admin_agents.py, ace.py, telemetry.py, hygiene.py)
export interface ReflectResult {
  agent: string
  runs_considered: number
  reflection: string
  suggestion: string | null
  message?: string
}

export interface AgentTelemetryRow {
  agent: string
  runs: number
  errors: number
  error_rate: number
  tokens_in: number
  tokens_out: number
  avg_duration_ms: number
  by_trigger: Record<string, number>
}

export interface HandoffEdge {
  from: string
  to: string
  count: number
}

export interface TelemetryAlert {
  agent: string
  type: string
  error_rate: number
  runs: number
}

export interface AgentTelemetry {
  agents: AgentTelemetryRow[]
  handoffs: HandoffEdge[]
  alerts: TelemetryAlert[]
}

export interface HygieneIssue {
  type: string
  agent?: string
  agents?: string[]
  keyword?: string
  similarity?: number
}

export interface AgentHygiene {
  issues: HygieneIssue[]
  agent_count: number
}
