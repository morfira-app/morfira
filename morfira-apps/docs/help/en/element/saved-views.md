# Saved views (`saved-views`)

> Saves the current page parameters as a named, reloadable view.

## Overview

Saves the current `params` state of the page (URL query) under a name; loading navigates the same page with the saved parameters. `viewKey` groups the views per use case; `allowShared` permits sharing with all app users.

## Requirements & limits

- What is saved are **page parameters** (`${params.…}`, URL query) — pure element values (reference names) are not part of the view. Filters that should be saveable as a view must therefore run via params (e.g. `navigate` buttons with a query).
- `viewKey` is required — without it, views cannot be assigned.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | (Group: Content) |
| View key | `config.viewKey` | Text | – | – | Saves the current state of the page as a named view — page parameters **and** the column layout of each table on it (sorting, hidden columns, widths, order, applied filters). A shared view is seen by all users of the app; loading it resets the layout to the saved state. Without sharing, the view stays private. (Group: Data) |
| Allow sharing | `config.allowShared` | Yes/No | – | `true` | Allows saving a view so that it is visible to all app users. (Group: Behavior) |

## Examples

### Example 1: Views bar

```json
{ "type": "saved-views", "config": { "viewKey": "rechnungen", "title": "My views" } }
```

## Related elements

- table – data
- form – filter
