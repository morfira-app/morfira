# Agents at a glance (`agenten-im-blick`)

> What the Core agents did, how often a human had to step in and what it costs: two data sources deliver runs and metrics as rows that any element shows — KPI, chart, table, timeline.

## Overview

An agent that works on its own needs a place where the person responsible sees what it does. Two data sources provide that. Both read from Core, both deliver ordinary rows, and any element can show them.

**`agent-runs` — runs.** One row per run, newest first: `agent`, `started_at`, `status` (`ok`, `error`, `cancelled`), `trigger` (what started it), `finish_reason`, `output_valid`, `tool_calls`, `approvals`, `approvals_pending`, `question`, `answer`, `tokens`, `duration_ms`, `cost`, `currency`, `responsible`, `started_by`, `path`. Narrow with `agent`, `days` (default 30), `runStatus`, `limit` (default 50, at most 200) and `offset`.

**`agent-metrics` — metrics.** `metricsView` decides what a row is:

- `agents` (default): one row per agent — `runs`, `ok`, `errors`, `cancelled`, `error_rate`, `tokens`, `cost`, `cost_per_run`, `avg_duration_ms`, `without_tools_rate`, `output_valid_rate`, `approvals`, `approvals_pending`, `rule_share`, `avg_decision_seconds`, `intervention_rate`, `budget_used`, `state`, `last_run_at`, `last_run_status`, `next_run_at`.
- `totals`: **one** row with the sums — the source for KPI tiles.
- `timeline`: one row per day (`day`, `runs`, `errors`, `cancelled`, `tokens`) — for a chart.
- `tools`: one row per agent and tool (`calls`, `errors`, `error_rate`, `avg_duration_ms`).

**Scope.** `agentScope: "app"` (default) means the agents of the app the page belongs to; `"all"` every agent the person sees. `agent` takes a name or a token (`${page.elements.liste.value.agent}`) — that way a table of agents shows the runs of the selected one next to it.

**Who sees what is decided by the server at every call**, not by the source. Runs are visible to whoever started them, whoever is responsible for the agent and whoever manages its app. Metrics are visible to whoever is responsible or manages. Question and answer of a run are readable only by whoever started it or is responsible; the manager of the app sees that the run took place. A personal agent is visible only to its person. The same page therefore shows everyone something different — and whoever may see nothing gets no row, not even one of zeros.

**Which number says what.** `status` says whether a run crashed, not whether it was any good. The more honest numbers are: `intervention_rate` (how often a human had to cancel or reject), `without_tools_rate` (runs that answered without looking anything up — a warning sign for an agent with data tools), `output_valid_rate` (did the answer match the output schema), `avg_decision_seconds` (how long approvals wait for a human) and `rule_share` (how much the agent may already do by rule).

## Requirements & limits

- Metrics are per agent, never per person: no row of `agent-metrics` names who started a run. `started_by` is only on the single run, as a record.
- `cost` is empty when no price is known (local model without a price, personal agent) — empty means unknown, not free. For a tile, therefore add `cost_unknown` of the total.
- Runs from before the metrics were introduced do not know `tool_calls`, `finish_reason` and `output_valid`; the rates only count runs where the value is known.
- Without a connection to Core both sources are empty, not broken.
- Building and changing an agent stays in the `agent-workspace` element, deciding on approvals in oversight — these sources only show.
- For the agents as tiles with pause and cancel there is the `agent-overview` element; the finished page is created by “Agent cockpit” under “Manage pages”.

## Examples

### Example 1: Recipe: an “Agents” page for the person responsible

```jsonc
// At the top four tiles from ONE row (metricsView "totals"):
{ "element_type": "kpi", "config": { "label": "Runs (30 days)", "valueColumn": "runs",
    "subtitle": "${row.errors} failed · ${row.cancelled} cancelled" },
  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }
{ "element_type": "kpi", "config": { "label": "Waiting for approval", "valueColumn": "approvals_pending",
    "thresholds": [{ "value": 0, "tone": "gut" }, { "value": 1, "tone": "warnung" }] },
  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }
{ "element_type": "kpi", "config": { "label": "Interventions", "valueColumn": "intervention_rate",
    "formatter": { "type": "percent" }, "subtitle": "cancelled or approval rejected" },
  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }
{ "element_type": "kpi", "config": { "label": "Cost", "valueColumn": "cost",
    "formatter": { "type": "money" }, "subtitle": "${row.cost_unknown} agents without a price" },
  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }

// Below, the agents (ref_name "liste") and a chart over the days:
{ "element_type": "table", "ref_name": "liste",
  "data_source": { "type": "agent-metrics" } }   // columns: agent, state, runs, error_rate, next_run_at …
{ "element_type": "chart",
  "data_source": { "type": "agent-metrics", "metricsView": "timeline" } }   // day → runs, errors

// The runs of the agent selected in the table:
{ "element_type": "table",
  "data_source": { "type": "agent-runs", "agent": "${page.elements.liste.value.agent}", "days": 14 } }
```

## Related elements

- element/agent-overview
- element/agent
- element/agent-workspace
- element/kpi
- element/table
