export interface ElementStyle {
  width?: string;
  height?: string;
  maxWidth?: string;
  maxHeight?: string;
  padding?: string;
  margin?: string;
  background?: string;
  borderRadius?: string;
  fontSize?: string;
  color?: string;
  align?: 'left' | 'center' | 'right';
  customCss?: string;
}

export interface VisibilityRule {
  sourceRef: string;
  operator: '==' | '!=' | '>' | '<' | 'in' | 'not_in' | 'empty' | 'not_empty' | 'contains';
  value: unknown;
}

export interface BaseElementConfig {
  title?: string;
  description?: string;
  style?: ElementStyle;
  visibility?: VisibilityRule[];
}

export interface DataSource {
  type:
    | 'sql'
    | 'external'
    | 'static'
    | 'api'
    | 'record'
    | 'sse'
    | 'workflow-task'
    | 'agent-runs'
    | 'agent-metrics';
  query?: string;
  connectionId?: number;
  connectionQuery?: string;
  staticData?: unknown[];
  endpoint?: string;
  // N1: reusable HTTP connector descriptor; `endpoint` is then a relative path.
  httpConnectorId?: number;
  /** `api` (ADR 0443): named read operation of the connector instead of `endpoint`. */
  operation?: string;
  /** `api` with `operation`: values per parameter as token templates. */
  params?: Record<string, string>;
  method?: 'GET' | 'POST';
  // `api` (ADR 0113): query parameters as pairs; the values are token templates and are inserted
  // encoded (an `&` in the value stays a character and does not become a second parameter).
  queryParams?: Record<string, string>;
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
  // `api`: dot path into the JSON response that extracts the row array (e.g. `data.items`).
  rootPath?: string;
  // `api` (ADR 0112): dot path to a field whose presence makes the response an **error**
  // — for sources that fail with status 200 (OMDb: `{"Response":"False","Error":"…"}`).
  errorPath?: string;
  // `api` (F6): remove empty query parameters from the resolved URL (empty filter = no filter).
  skipEmptyQuery?: boolean;
  // `api` (B3): server-side paging — names of the query parameters + path to the total count.
  apiPaging?: { limitParam?: string; offsetParam?: string; totalPath?: string };
  refreshInterval?: number;
  cacheSeconds?: number;
  // `record` data source (app record store): reads a collection as flat rows.
  collection?: string;
  filters?: Record<string, string>;
  /**
   * Opt-in: also resolve the reference fields declared in the collection schema (ADR 0030) — per
   * reference, `<feld>_label` or `<feld>_ref` is produced. Full form: `dataSourceSchema`.
   */
  resolveReferences?: boolean;
  orderBy?: string;
  orderDir?: 'asc' | 'desc';
  limit?: number;
  /** `workflow-task` (ADR 0415): page parameter with the run (default `runId`). */
  runParam?: string;
  /** `workflow-task`: key of a `rows` field — then its rows instead of one row per task. */
  field?: string;
  /** `agent-runs`/`agent-metrics` (ADR 0593): this app's agents (default) or all the person sees. */
  agentScope?: 'app' | 'all';
  /** `agent-runs`/`agent-metrics`: only this agent (name or token template). */
  agent?: string;
  /** `agent-runs`/`agent-metrics`: the last n days (default 30). */
  days?: number;
  /** `agent-runs`: only runs with this status (or a token template). */
  runStatus?: string;
  /** `agent-metrics`: rows per agent (default), totals, per day, or per tool. */
  metricsView?: 'agents' | 'totals' | 'timeline' | 'tools';
  /**
   * Release for the user assistant. The default is "off" —
   * without this object the view does not exist for the assistant. Full form
   * with limits: `assistantViewSchema`.
   */
  /**
   * **Only in the client view** (ADR 0175, `clientDataSourceView`): whoever is not an admin does not get the
   * source, but its dependencies as empty token shells (`${page.elements.suche}`,
   * `${params.film}`) — read by the same depth-first search as the full source. Never stored.
   */
  dependsOn?: string[];
  assistant?: {
    enabled?: boolean;
    purpose?: string;
    fields?: string[];
    /** Personal-data fields — metrics over them are blocked (ADR 0103). */
    personFields?: string[];
    params?: Array<{ token: string; label?: string }>;
  };
}

export interface PageElement {
  id: number;
  app_id: number;
  page_id: number;
  element_type: string;
  ref_name: string | null;
  config: BaseElementConfig & Record<string, unknown>;
  data_source: DataSource | null;
  sort_order: number;
  is_active: boolean;
  initialData?: unknown[];
}
