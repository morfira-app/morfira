# AI council (`council`)

> Several AI roles deliberate on the same question; the page shows the synthesis, the level of agreement, and each voice individually.

## Overview

Calls a **council setup** from Morfira Core (configured there with `mode: council`, roles and procedure are set up there) and displays the result: the merged answer with an agreement score, the points of agreement and the disputed ones, then each role as its own card with its stance. Roles that dropped out stay visible — a council that lacked a voice should not look more complete than it was. The transcript (every round in full) expands below, by default only for administrators.

## Requirements & limits

- Requires a setup with `mode: council` in Morfira Core. An ordinary model delivers only one voice; the element reports this as an error instead of showing a comparison view with one column.
- The deliberation runs **on button click**, not when the page loads — every run costs n roles × m rounds of LLM calls.
- It takes time. A council of five roles over three rounds needs minutes, not seconds; the element shows a waiting state in the meantime.
- No streaming: the connection runs over the OpenAI chat interface, and Core's member events do not survive it. Intermediate states of individual roles are therefore not visible.
- The consensus value measures agreement, not correctness — five voices can agree and be wrong together. If it says “not determinable”, no stance could be assigned; this is **not** the same as disagreement.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Title above the council. (Group: Content, core field) |
| Question | `config.question` | Text/token | – | – | What is to be deliberated. Tokens ${…} are resolved. (Group: Content, core field) |
| System prompt | `config.systemPrompt` | Text/token | – | – | Additional instruction to all roles. The roles themselves are in the council setup in Morfira Core. (Group: Content) |
| Council setup | `config.model` | core-model | – | – | A setup with mode 'council' from Morfira Core. An ordinary model supplies only one voice — the element reports that as an error. (Group: Data, core field) |
| Button label | `config.buttonLabel` | Text/token | – | – | e.g. Ask the council (Group: Appearance) |
| Transcript visible to everyone | `config.protocolForEveryone` | Yes/No | – | `false` | Off shows the transcript only to administrators — it carries model names and token usage, i.e. operational data. (Group: Behavior, advanced) |

## Examples

### Example 1: Examine a decision from several sides

```json
{ "type": "council", "config": { "label": "Second opinion", "question": "Sollen wir ${page.vorhaben} umsetzen?", "model": "@core/produktentscheidung" } }
```

## Related elements

- ai-chat – one voice in a dialog
- ai-summary – condensing instead of deliberating
- workflow_step council – the same deliberation in a workflow, with branching
