import { z } from 'zod';
import { recordFilterSchema, recordLookupSchema } from './record.js';

/**
 * Release of a view for the user assistant.
 *
 * The release hangs on the **data source**, not on the element config: the view *is* the
 * data source, and so the same declaration applies to every element type that loads data — instead of
 * repeating the same `config_schema` rows across a dozen types.
 *
 * **The default is “off”.** No view becomes queryable automatically; the admin releases them
 * one by one. `purpose` is what the model reads for selection, `fields` the field boundary
 * (empty ⇒ the element's columns), `params` declares tokens that would have no value without an open
 * page and therefore must come from the caller.
 */
export const assistantViewSchema = z.object({
  /** Released? If the field is missing or `false`, the view is invisible to the assistant. */
  enabled: z.boolean().optional(),
  /** One sentence: which question does this view answer? Basis of the model's selection. */
  purpose: z.string().max(300).optional(),
  /** Visible fields. Empty ⇒ the element's configured columns. */
  fields: z.array(z.string().max(120)).max(100).optional(),
  /**
   * Personal-data fields of this view (ADR 0103). The assistant may read rows; it declines **metrics
   * over these fields** — an analysis across people is something different from a
   * lookup, and it is subject to co-determination (§ 87 BetrVG).
   */
  personFields: z.array(z.string().max(120)).max(50).optional(),
  /** Required inputs: token paths that the caller must set (e.g. `page.elements.kunde.value`). */
  params: z
    .array(
      z.object({
        token: z.string().min(1).max(200),
        label: z.string().max(120).optional(),
      })
    )
    .max(20)
    .optional(),
});
export type AssistantView = z.infer<typeof assistantViewSchema>;

/** `agent-metrics`: which figures become rows (ADR 0593). */
export const AGENT_METRICS_VIEWS = ['agents', 'totals', 'timeline', 'tools'] as const;
export type AgentMetricsView = (typeof AGENT_METRICS_VIEWS)[number];

/** `agent-runs`/`agent-metrics`: the agents of this page's app, or every agent the person sees. */
export const AGENT_SOURCE_SCOPES = ['app', 'all'] as const;
export type AgentSourceScope = (typeof AGENT_SOURCE_SCOPES)[number];

/** `agent-runs`/`agent-metrics`: longest period a source may cover, in days. */
export const AGENT_SOURCE_MAX_DAYS = 366;

export const dataSourceSchema = z.object({
  type: z.enum([
    'sql',
    'external',
    'static',
    'api',
    'record',
    'sse',
    'workflow-task',
    'agent-runs',
    'agent-metrics',
  ]),
  query: z.string().optional(),
  connectionId: z.number().int().positive().optional(),
  connectionQuery: z.string().optional(),
  staticData: z.array(z.unknown()).optional(),
  // `api`: absolute URL (without connector) OR — with `httpConnectorId` set — a **relative path**
  // on the connector's base URL. Hence `z.string()` instead of `.url()`; the absolute/SSRF check is done
  // by `assertPublicHttpUrl` anyway on the URL assembled at runtime.
  endpoint: z.string().optional(),
  // N1: reusable HTTP connector descriptor (base URL + auth + default headers); `endpoint`
  // is then interpreted as a relative path. Without this ID the previous absolute-URL path remains.
  httpConnectorId: z.number().int().positive().optional(),
  /**
   * `api` (ADR 0443): a **named operation** of the connector instead of `endpoint` — path, method,
   * encoding, result path and paging come from the operation. Only operations with
   * `effect: 'read'` are allowed; checked on saving **and** on every call. With `operation`
   * `endpoint`, `method`, `queryParams`, `headers`, `body`, `rootPath` and `errorPath` do not apply.
   */
  operation: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,59}$/)
    .optional(),
  /**
   * `api` with `operation`: values per parameter key as token templates (`${params.id}`,
   * `${page.elements.suche.value}`). A template that is exactly one token keeps the type of the
   * value; insertion follows the rules of the operation (ADR 0439) — a value can never rewrite the
   * operation's template.
   */
  params: z.record(z.string().max(4000)).optional(),
  method: z.enum(['GET', 'POST']).optional(),
  /**
   * `api` (ADR 0113): query parameters as **pairs**, not as text in the address. The values are
   * token templates and are inserted **encoded** — a title like `Fast & Furious` stays one
   * value instead of breaking the address and inventing a second parameter. Anyone who keeps writing a token
   * in `endpoint` retains the old behavior (and its injection gap).
   */
  queryParams: z.record(z.string()).optional(),
  headers: z.record(z.string()).optional(),
  body: z.record(z.unknown()).optional(),
  // `api`: optional dot path into the JSON response that extracts the row array (e.g. `series`
  // or `data.items`) — for envelope/nested responses. Empty ⇒ the root is used.
  rootPath: z.string().optional(),
  /**
   * `api` (ADR 0112): dot path to a field whose presence makes the response an **error**
   * — for interfaces that fail with status 200. OMDb answers an unknown title with
   * `{"Response":"False","Error":"Movie not found!"}`; without this path that is technically indistinguishable
   * from a hit. Empty ⇒ only the HTTP status decides.
   */
  errorPath: z.string().optional(),
  // `api` (F6): remove empty query parameters from the resolved URL. An empty filter token
  // (`?agent=${…}` → `?agent=`) otherwise filters for the empty string instead of “no filter” on `str|None` APIs,
  // an empty `int` parameter (`?limit=`) even produces 422. Opt-in, does not change existing sources.
  skipEmptyQuery: z.boolean().optional(),
  // `api` (B3): server-side paging. If a table is in `serverMode`, the `/page` backend appends
  // `<limitParam>=<pageSize>&<offsetParam>=<offset>` and reads the total count from `totalPath`
  // of the response (if missing ⇒ total unknown, next/previous without page count). Names with defaults.
  apiPaging: z
    .object({
      limitParam: z.string().optional(),
      offsetParam: z.string().optional(),
      totalPath: z.string().optional(),
    })
    .optional(),
  /**
   * **Without effect** — the effective setting is `refreshIntervalSec` in the element config
   * (`ElementWrapper` sets up a timer for it). The field stays only because
   * existing sources carry it; it is read nowhere.
   */
  refreshInterval: z.number().int().positive().optional(),
  /**
   * `api` (ADR 0116): seconds for which a successful response is cached — per
   * resolved address (app, method, headers and body count too). Spares the counterpart's quota:
   * “the same title searched three times” becomes **one** call. 0/empty ⇒ every call
   * goes out. Applies only to `api` — it is the only source with a foreign quota.
   */
  cacheSeconds: z.number().int().nonnegative().optional(),
  // `record` data source (app record store, migration 034): reads a collection as flat rows.
  // `filters` values are token templates (`${params.id}`) that are resolved before binding.
  collection: z.string().optional(),
  filters: z.record(z.string()).optional(),
  // Operator filters (ranges/sets/text search/NULL) in addition to the equality `filters` map.
  where: z.array(recordFilterSchema).optional(),
  // Declarative relations: attaches records from other collections to every row (no join DSL).
  lookups: z.array(recordLookupSchema).optional(),
  /**
   * Opt-in: also resolve the reference fields **declared in the collection schema**, instead of repeating them
   * here a second time as `lookups`. For each reference `<field>_label` arises (if a
   * display field is declared) or `<field>_ref` (the whole target record). Manually configured
   * `lookups` take precedence. Not automatic, because every relation costs an additional query.
   */
  resolveReferences: z.boolean().optional(),
  orderBy: z.string().optional(),
  orderDir: z.enum(['asc', 'desc']).optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
  /**
   * `workflow-task`: name of the page parameter that
   * names the run. Empty ⇒ `runId` — this is how `workflow-status` and “My tasks” jump to the page.
   */
  runParam: z.string().max(60).optional(),
  /**
   * `workflow-task`: key of a `rows` field of the task — then the source delivers its
   * rows. Empty ⇒ **one** row with one value per field of the contract.
   */
  field: z.string().max(120).optional(),
  /**
   * `agent-runs`/`agent-metrics` (ADR 0593): `app` (default) = the agents of the app this page
   * belongs to, `all` = every agent the person may see. What a person sees is decided by the
   * server at every call — the setting narrows, it never widens.
   */
  agentScope: z.enum(AGENT_SOURCE_SCOPES).optional(),
  /**
   * `agent-runs`/`agent-metrics`: only this agent — a name or a token template
   * (`${page.elements.auswahl.value.agent}`). Empty ⇒ every agent of the scope.
   */
  agent: z.string().max(200).optional(),
  /** `agent-runs`/`agent-metrics`: the last n days (default 30). */
  days: z.number().int().positive().max(AGENT_SOURCE_MAX_DAYS).optional(),
  /** `agent-runs`: only runs with this status (`ok`, `error`, `cancelled`) or a token template. */
  runStatus: z.string().max(200).optional(),
  /**
   * `agent-metrics`: what becomes a row — `agents` (default, one row per agent), `totals` (one
   * row), `timeline` (one row per day) or `tools` (one row per agent and tool).
   */
  metricsView: z.enum(AGENT_METRICS_VIEWS).optional(),
  /** Release for the user assistant (default: not released). */
  assistant: assistantViewSchema.optional(),
});

export type DataSource = z.infer<typeof dataSourceSchema>;
