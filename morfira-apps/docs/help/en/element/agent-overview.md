# Agent overview (`agent-overview`)

> One tile per agent: state, last and next run, what is waiting, daily limit — with pause and cancel.

## Overview

Shows the Core agents that the signed-in person **is responsible for or manages** as tiles. Each tile names the state (active, paused, off), how far the agent acts on its own (reads only, proposes, acts with approval, acts by rules — derived from its tools and rules, not a setting), the last run with its outcome, the next run that starts by itself, the runs in the period with the share of interventions, open tasks and the daily limit. The dot at the top left sums it up: red after a failed run, yellow when an approval or a question is waiting or the agent is paused, otherwise green; tiles that need someone come first.

**What you do from here:** **pause** an agent or let it continue — whoever is only responsible for it stops its schedule this way too —, **cancel a running run** and jump to the **workspace**. If an approval or a question of the agent is waiting, the tile leads to **oversight**: deciding and answering happen there — an approval also with corrected values —, building in the workspace. This element shows and stops. If a person approved the same tool often and never rejected it, the tile suggests an approval rule and leads to the agent's rules; creating it and setting its conditions is up to you. The feedback on its results (helpful or not) is shown there too.

**Selection as a value:** a click on the name selects the agent; it is then in `${page.elements.<ref>.value.agent}`. A table with the data source `agent-runs` and this token as `agent` shows its runs next to it — without a selection those of all agents.

The page **Manage pages** creates a finished page with “Agent cockpit”: metrics, this overview, runs per day and the latest runs.

## Requirements & limits

- Who sees what is decided by the server at every call: agents the person is responsible for or whose app they manage, and their own personal agent. Whoever is none of these sees no tile.
- Cancelling is for whoever started the run or is responsible for the agent — the manager of the app sees that something is running but does not cancel it.
- The next run is shown only where one really starts: schedule on, agent active and not paused, no emergency stop.
- An agent cannot be started here — a run needs a task; the `agent` element is for that.
- Requires Morfira Core with the agent metrics (Core ADR-113). Without Core the element stays empty and says so.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Title above the tiles. (Group: Content, core field) |
| Scope | `config.scope` | Selection | – | `app` | Which agents appear as tiles. Each person only sees what they are responsible for or manage — the scope narrows, it widens nothing. Options: `app`, `all` (Group: Data, core field) |
| Period in days | `config.days` | Number | – | `30` | Over how many days runs and interventions are counted (at most 366). (Group: Data) |

## Examples

### Example 1: The agents of this app, next to them the runs of the selected one

```jsonc
{ "element_type": "agent-overview", "ref_name": "agenten", "config": { "scope": "app", "days": 30 } }
{ "element_type": "table",
  "data_source": { "type": "agent-runs", "agent": "${page.elements.agenten.value.agent}", "days": 14 } }
```

## Related elements

- agent-workspace – build and test agents
- agent – run an agent on a page
