# Toggle (`toggle`)

> A yes/no switch whose value filters other elements via the reference name.

## Overview

Depending on its state, publishes `onValue` or `offValue` under the element's **reference name** — other elements' data sources consume the value as `${page.elements.<ref>.value}` and reload immediately on change (dependency graph). With an empty `offValue` (default), “off” means **no filter**.

## Requirements & limits

- Without a reference name set, the value is unreachable for other elements.
- `onValue`/`offValue` travel as text — e.g. `"true"`/`""` or `"active"`/`"all"`, matching the target API/query.
- Inside a `form` element, the change takes effect only on “Apply”.
- The initial state takes effect on the first load: dependent sources calculate with `onValue` or `offValue` immediately — unless the value is empty, in which case they wait until the first toggle.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Appears next to the switch and names what it toggles. (Group: Content, core field) |
| On by default | `config.defaultOn` | Yes/No | – | `false` | (Group: Content) |
| Help text | `config.helpText` | Text | – | – | (Group: Content, advanced) |
| Value (on) | `config.onValue` | Text | – | `true` | Published value when on. (Group: Data, core field) |
| Value (off) | `config.offValue` | Text | – | – | Published value when off — empty = no filter. (Group: Data, core field) |
| Apply automatically | `config.autoApply` | Yes/No | – | `true` | (Group: Behavior) |

## Examples

### Example 1: “Active only” (reference name `nur_aktiv`)

```json
{ "type": "toggle", "config": { "label": "Active only", "onValue": "true", "offValue": "" } }
```

An API data source appends the value: `?active=${page.elements.nur_aktiv.value}` — empty leaves the filter out.

## Related elements

- dropdown – selection filter
- input – text filter
- status – status display
