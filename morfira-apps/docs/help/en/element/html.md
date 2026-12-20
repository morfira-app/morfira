# HTML (`html`)

> Renders an HTML block — sanitized with DOMPurify (XSS-safe).

## Overview

Renders token-resolved HTML that is **sanitized with DOMPurify** before display — scripts/event handlers are removed. This makes it suitable for content with data parts as well; unlike the `html` mode of the `text` element, it inserts token values **as HTML**.

## Requirements & limits

- DOMPurify removes `<script>`, `on*` handlers, and the like — interactive markup deliberately does not work here; use `iframe` (sandboxed) for that.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| HTML content | `config.content` | Text/token | – | – | Sanitized with DOMPurify (XSS-safe). Tokens ${…} are resolved. (Group: Content) |

## Examples

### Example 1: Custom markup

```json
{ "type": "html", "config": { "content": "<b>Note:</b> ${vars.text}" } }
```

## Related elements

- text – text/Markdown (html mode there is unsanitized)
- markdown – Markdown
- iframe – external embed
