# Knowledge question (`knowledge`)

> Answers questions based on stored knowledge (RAG in Morfira Core).

## Overview

Asks questions against a RAG setup from Morfira Core (`knowledgeBase`; empty = instance-wide default model) and shows the answer. `uploadActionId` optionally allows submitting new documents to the knowledge base via an action.

## Requirements & limits

- The knowledge base lives in Morfira Core — filled through its ingestion (or the `uploadActionId` action), not through the element's data source.
- The answer appears as Markdown. If it cites a citation as `[1]`, this becomes a link — with **Link citation to** to the note **and** the section (`section=`) that the note editor jumps to. A file source stays without a link; a number that does not exist stays text.
- With **Rate via action** (`feedbackActionId`), 👍/👎 appear under every answer. 👎 asks “What is wrong?” and, if there is a source note, “What would be correct?” — only with this information does Core create a **suggestion on the note**, inserted at the end of the cited section. The action calls Core's `/api/v1/notes/answer-feedback` through a connector with `forwardEndUser`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Heading above the Knowledge view. (Group: Content, core field) |
| Placeholder | `config.placeholder` | Text/token | – | – | (Group: Content, advanced) |
| Empty text | `config.emptyText` | Text/token | – | – | (Group: Content, advanced) |
| Knowledge base (Core setup) | `config.knowledgeBase` | core-model | – | – | Choose a RAG setup in Morfira Core (empty = instance-wide default model). (Group: Data, core field) |
| Temperature | `config.temperature` | Number | – | – | 0–1; lower = more faithful to facts. (Group: Data, advanced) |
| Maximum height | `config.maxHeight` | Text | – | `400px` | e.g. 400px (Group: Appearance, advanced) |
| Upload via action | `config.uploadActionId` | Number | – | – | Action that adds an uploaded file to the knowledge base (e.g. load_resource + http_request to Core's ingestion). Empty = no upload. (Group: Behavior, advanced) |
| Harvest via action | `config.harvestActionId` | Number | – | – | Action that turns the last answer into a note draft (Core's /api/v1/notes/harvest). Empty = no button. (Group: Behavior, advanced) |
| Link citation to | `config.sourceLinkPrefix` | Text | – | – | Address to which the note ID is appended, plus section=<section> — the note editor jumps to the heading. Tokens allowed — ${app.APP_SLUG} is the short name of this app. Empty = citations are named but not linked. (Group: Behavior, advanced) |
| Rate via action | `config.feedbackActionId` | Number | – | – | Action that sends 👍/👎 to Core (/api/v1/notes/answer-feedback). It receives rating, session_id, message_no, setup, question, comment, correction, document_id and heading. A 👎 with the correct information becomes a suggestion on the source note. Empty = no rating. (Group: Behavior, advanced) |

## Examples

### Example 1: Manual question

```json
{ "type": "knowledge", "config": { "title": "Question about the manual", "temperature": 0.2 } }
```

## Related elements

- ai-chat – free chat
- ai-summary – summary
