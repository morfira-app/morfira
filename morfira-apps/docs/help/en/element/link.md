# Link (`link`)

> A link to an internal or external page.

## Overview

A pure link without action logic. `url` supports tokens; `target: "_blank"` opens in a new tab; `variant: "button"` renders the link as a button.

## Requirements & limits

- Navigation only — if something is to be executed (action, event, reload), `button` is the right element.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | (Group: Content) |
| Style | `config.variant` | Selection | – | `link` | Options: `link`, `button` (Group: Appearance) |
| Target URL | `config.url` | Text/token | – | – | e.g. /seite or https://… (Group: Behavior) |
| Target | `config.target` | Selection | – | `_self` | Options: `_self`, `_blank` (Group: Behavior) |

## Examples

### Example 1: External documentation

```json
{ "type": "link", "config": { "label": "Manual", "url": "https://docs.example", "target": "_blank" } }
```

### Example 2: Internal detail page as a button

```json
{ "type": "link", "config": { "label": "Go to customer", "url": "/${app.APP_SLUG}/kunde?id=${params.id}", "variant": "button" } }
```

## Related elements

- button – button with action
