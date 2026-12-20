# Agent (`agent`)

> A Core agent works on the page: the person gives it a task, sees its steps, can cancel it, and is told when something is waiting for approval.

## Overview

Starts an **agent from Morfira Core** — created under *AI & knowledge › Agents* or in the app's agent workspace — with tools, subagents, knowledge, and approvals. While it works, the element shows **which** agent is currently active and **which** tool it is using (never the data in it); a button cancels the run immediately. If the agent wants to do something outward-facing, that waits as an approval in *Oversight* for the person responsible for the agent — the element says so. Two modes: **Chat** — the person describes the task themselves; **Job** — a button starts the fixed job from the configuration, and the person's input is appended. Below, the latest runs expand (your own; app managers see all). After a run the element asks “Was this helpful?”: thumbs up or down gives the result feedback, the same thumb takes it back. It counts for the agent, never for the person.

## Requirements & limits

- Requires Morfira Core with the agent bridge (Core ADR-086). Without Core, the element reports this instead of silently doing nothing.
- **Agent, job, and variables** are read by the server exclusively from the configuration — only the input travels from the browser. It sets variables only as far as the agent permits.
- The run happens **on behalf of** the signed-in person: it appears in Core's audit trail as “started by” and counts against their AI quota (type “Core agent”). If they close the page, the run ends with it.
- A paused agent and the emergency stop lock the button; the element says why.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Title above the agent. (Group: Content, core field) |
| Task | `config.instruction` | Text/token | – | – | What the agent should do — fixed in advance; the server resolves tokens ${…}. In "Task" mode a button starts exactly that; the person's input is appended. In "Chat" mode the task comes before every input. (Group: Content, core field) |
| Placeholder | `config.placeholder` | Text/token | – | – | Gray hint in the empty input field. (Group: Content) |
| Agent | `config.agent` | Text | – | – | Name of the agent in Core (AI & Knowledge › Agents or Agent workspace). It brings its tools, sub-agents and approvals with it. (Group: Data, core field) |
| Variables | `config.variables` | JSON | – | – | Variables of the agent as JSON, e.g. {"ton": "${app.TON}"} — only what the agent allows; otherwise Core rejects the run. (Group: Data) |
| Button label | `config.buttonLabel` | Text/token | – | – | e.g. Start (Group: Appearance) |
| Show steps | `config.showSteps` | Yes/No | – | `true` | Which agents and tools are working right now — never their data. (Group: Appearance) |
| Show recent runs | `config.showHistory` | Yes/No | – | `true` | This agent's own runs; app managers see all. (Group: Appearance) |
| Mode | `config.mode` | Selection | – | `chat` | Chat: The person describes what the agent should do. Task: A button starts the task from the configuration; the person's input is appended. Options: `chat`, `auftrag` (Group: Behavior, core field) |

## Examples

### Example 1: Weekly report at the click of a button

```json
{ "type": "agent", "config": { "label": "Weekly report", "agent": "berichte", "mode": "auftrag", "instruction": "Erstelle den Wochenbericht für ${app.FIRMA} aus den Aufträgen dieser Woche.", "buttonLabel": "Create report" } }
```

## Related elements

- ai-chat – a model without tools in conversation
- council – several roles deliberate, without tools
- agent-workspace – build and test agents
