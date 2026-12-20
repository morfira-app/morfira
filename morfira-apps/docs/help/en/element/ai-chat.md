# AI chat (`ai-chat`)

> A chat window with the configured LLM — optionally with app data as context.

## Overview

Embedded chat (tool-less streaming path). `systemPrompt` gives role/instructions (token-capable); `contextSources` passes up to 10 read-only SQL results as conversation context (`[{ type: "sql" | "external_sql", query, label?, connectorId? }]`); `model` selects model/setup from Morfira Core (empty = default model).

## Requirements & limits

- Requires a configured AI on the instance (LLM provider/model or Core setup).
- `contextSources` queries are read-only and run on every conversation — keep them small (aggregate values instead of raw tables).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| AI display name | `config.apiLabel` | Text | – | – | Name under which the assistant appears in the history. (Group: Content, core field) |
| Placeholder | `config.placeholder` | Text/token | – | – | (Group: Content, advanced) |
| Empty text | `config.emptyText` | Text/token | – | – | (Group: Content, advanced) |
| System prompt | `config.systemPrompt` | Text/token | – | – | Role/instructions for the AI. Tokens ${…} are resolved. (Group: Data, core field) |
| Context sources | `config.contextSources` | JSON | – | – | Array (max. 10): [{"type":"sql","query":"SELECT …","label":"KPIs"}]. type: sql \| external_sql (with connectorId). Read-only. (Group: Data) |
| Model | `config.model` | core-model | – | – | Choose the model/setup in Morfira Core (empty = default model). (Group: Data, core field) |
| Temperature | `config.temperature` | Number | – | `0.7` | Creativity 0–2. (Group: Data, advanced) |
| Max. tokens | `config.maxTokens` | Number | – | – | (Group: Data, advanced) |
| Max. height | `config.maxHeight` | Text | – | `500px` | (Group: Appearance, advanced) |
| Harvest via action | `config.harvestActionId` | Number | – | – | Action that turns the last answer into a note draft (Core's /api/v1/notes/harvest). Empty = no button. (Group: Behavior, advanced) |
| Link citations to | `config.sourceLinkPrefix` | Text | – | – | Address to which the note ID is appended. Tokens allowed — ${app.APP_SLUG} is the short name of this app. Empty = citations are named but not linked. (Group: Behavior, advanced) |

## Examples

### Example 1: Assistant with data context

```json
{ "type": "ai-chat", "config": { "systemPrompt": "Du hilfst bei Rechnungsfragen.", "contextSources": [ { "type": "sql", "query": "SELECT status, count(*) AS anzahl FROM rechnungen GROUP BY status", "label": "Invoice status" } ] } }
```

## Related elements

- ai-summary – summary
- knowledge – knowledge question
