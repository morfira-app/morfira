# JSON field (`json-field`)

> An editable JSON/code field (CodeMirror) with syntax highlighting and error display.

## Overview

A CodeMirror editor for JSON: publishes the entered **text** under the element's reference name — an action (e.g., a configuration `PUT` against an external API) consumes it as `${page.elements.<ref>.value}`. Invalid JSON is displayed below the editor (the raw text is published anyway — the check is advisory). For **forms**, there is the matching `record-form` field type `json`, which parses the value into an object on submit.

## Requirements & limits

- Without a reference name set, the value is unreachable for actions/other elements.
- The published value is **text** — the consuming action sends it as a JSON string (or embeds it in a `body`).
- `autoApply` is **off** by default (JSON editors are rarely live filters); when turned on, only **valid** JSON reloads dependent elements.
- A non-empty default value takes effect on the first load: dependent sources calculate with it immediately.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Appears above the field and names the expected content. (Group: Content, core field) |
| Default value | `config.defaultValue` | JSON | – | – | Initial content of the editor; token allowed. (Group: Content, core field) |
| Placeholder | `config.placeholder` | Text | – | – | (Group: Content) |
| Help text | `config.helpText` | Text | – | – | (Group: Content, advanced) |
| Height | `config.height` | Text | – | `160px` | e.g. 160px (Group: Appearance) |
| Apply automatically | `config.autoApply` | Yes/No | – | `false` | Reload dependent elements when the JSON is valid (default: off — the value is usually read by an action). (Group: Behavior, advanced) |

## Examples

### Example 1: Plugin configuration (reference name `plugin_config`)

```json
{ "type": "json-field", "config": { "label": "Configuration (JSON)", "height": "220px" } }
```

An action then sends the value in the body: `{"config": ${page.elements.plugin_config.value}}` to the target API.

## Related elements

- json – read-only JSON tree view
- record-form – field type `json` for editing a JSON field in the form
- sql-editor – code editor for SQL
