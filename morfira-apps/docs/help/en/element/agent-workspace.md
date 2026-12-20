# Agent workspace (`agent-workspace`)

> Build, test, and observe Core agents — the hierarchy on the left, the selected agent on the right with tabs instead of JSON.

## Overview

Shows the agents the signed-in person may see as a tree (subagents indented; ⏸ paused, ⏱ runs on a schedule, 💡 a suggestion for the instructions is waiting). An agent opens with the tabs **Profile**, **Instructions**, **Tools** (from Core's catalog; red = acts outward and always waits for an approval, for others an approval can additionally be required; whole MCP servers; *Connect this app's tools*), **Knowledge & team**, **Schedule & limits**, **Output** (field editor for the output schema), **Parameters** (which variables steps, elements, and personal derivations may set: fixed, selection, free), **Test run** (live, cancelable; as a **dry run** the agent thinks and reads as usual, and whatever it would change is listed with tool and arguments instead of done — no approval request, no proposal in an app, no memory entry), and **Runs** (with tool chain and the feedback on the result; “Repeat …” starts a run again with a changed task, and the new run refers to the old one — also for whoever is only responsible for the run or started it). A team agent with a responsible person can **ask** them instead of guessing: its run ends with the question, it appears in **Oversight** and in the bell, and the answer continues the work in a new run. The profile names how far the agent acts on its own and which tools act outward. **Guided setup** creates an agent in four steps: a goal from a recipe (dunning run, order proposal, weekly report), connecting the app's tools, choosing a schedule, watching a dry run — only then does the person switch on the schedule. **The server decides who may do what:** administrators everything; app managers the agents of their app; each person their personal agents — and, if the administrator allows it, deriving their own agent from a **template**. The same workspace is available without an element under **/agenten**.

## Requirements & limits

- Requires Morfira Core with the agent bridge (Core ADR-086).
- Only humans can enable a schedule — an agent with a schedule needs a responsible person.
- The category of a tool (approval yes/no) is set by Core; here an approval can only be required **additionally**.
- A dry run works with the real model and reads real data — it costs quota, but does not count toward the agent's metrics.
- An administrator assigns an agent's model; without a model an agent can be created and prepared, but not run.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Only agents of this app | `config.app` | Text | – | – | Short name of an app: the workspace then shows only its agents, and new ones belong to it. Empty: all agents the person may see. What someone may edit is decided by the server (administrators everything, app managers the agents of their app). (Group: Data, core field) |

## Examples

### Example 1: Agents of an app on its administration page

```json
{ "type": "agent-workspace", "config": { "app": "dach" } }
```

## Related elements

- agent – run an agent on a page
- agent-overview – what the agents do and what is coming up
