# AI summary (`ai-summary`)

> Automatically summarizes connected data as text — the dashboard commentary.

## Overview

Condenses the `contextSources` (read-only SQL, identical to the AI chat) into a short summary. `prompt` is the concrete task, `systemPrompt` the role; `autoGenerate` (default) generates on load, `refreshOnDataChange` additionally on filter changes.

## Requirements & limits

- The task is called `prompt` (not `promptTemplate`); the data comes from `contextSources`, not from the “Data” tab.
- `refreshOnDataChange` triggers an LLM call on every filter change — enable it with care (cost/latency).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Heading above the summary. (Group: Content, core field) |
| System prompt | `config.systemPrompt` | Text/token | – | – | Role/instructions for the summary. (Group: Data) |
| Task | `config.prompt` | Text/token | – | – | Specific task for the AI (e.g. "Summarize today's performance"). (Group: Data, core field) |
| Context sources | `config.contextSources` | JSON | – | – | Same as AI Chat: array (max. 10) of sql/external_sql sources. Read-only. (Group: Data) |
| Model | `config.model` | core-model | – | – | Choose the model/setup in Morfira Core (empty = default model). (Group: Data, core field) |
| Regenerate on data change | `config.refreshOnDataChange` | Yes/No | – | `false` | Regenerate when page values (filters) change. (Group: Data) |
| Max. tokens | `config.maxTokens` | Number | – | `500` | (Group: Data, advanced) |
| Generate automatically | `config.autoGenerate` | Yes/No | – | `true` | (Group: Behavior) |

## Examples

### Example 1: Data commentary

```json
{ "type": "ai-summary", "config": { "prompt": "Fasse die heutige Performance in 3 Sätzen zusammen.", "contextSources": [ { "type": "sql", "query": "SELECT region, sum(umsatz) AS umsatz FROM verkaeufe GROUP BY region", "label": "Revenue by region" } ] } }
```

## Related elements

- ai-chat – dialog
- knowledge – knowledge base
- kpi – bare numbers
