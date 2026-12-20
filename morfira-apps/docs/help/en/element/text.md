# Text (`text`)

> Shows a token-resolved text — as plain text, Markdown, or HTML.

## Overview

The simplest display element. `content` accepts tokens (`${page.params.x}`, `${user.NAME}` …); `renderMode` switches between text, Markdown, and HTML.

## Requirements & limits

- The `html` mode is for **hand-written** HTML: inserted token values are escaped (they appear as text, never as markup), and the result is sanitized with DOMPurify. To render HTML **from data**, use the `html` element.
- Alignment, font size, and color go through `style.*` (`style.align`, `style.fontSize`, `style.color`), not through separate top-level fields.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Content | `config.content` | Text/token | – | – | e.g. Text or ${token}… (Group: Content) |
| Format | `config.renderMode` | Selection | – | `text` | Options: `text`, `markdown`, `html` (Group: Content) |
| Alignment | `config.style.align` | Selection | – | – | Options: `left`, `center`, `right` (Group: Appearance) |
| Font size | `config.style.fontSize` | Text | – | – | e.g. 14px (Group: Appearance, advanced) |
| Text color | `config.style.color` | Color | – | – | (Group: Appearance, advanced) |
| Custom CSS | `config.style.customCss` | Text | – | – | Additional CSS rules for this text block (e.g. line-height: 1.8). Affects only this element. (Group: Appearance, advanced) |
| Padding | `config.style.padding` | Text | – | – | CSS spacing inside the text block, e.g. 12px or 8px 16px. (Group: Appearance, advanced) |

## Examples

### Example 1: Greeting

```json
{ "type": "text", "config": { "content": "Welcome, ${user.NAME}!" } }
```

### Example 2: Centered notice in Markdown

```json
{ "type": "text", "config": { "content": "**Maintenance** on ${sys.TODAY}", "renderMode": "markdown", "style": { "align": "center" } } }
```

## Tips & pitfalls

- For pure Markdown documents, use the dedicated `markdown` element.

## Related elements

- markdown – dedicated Markdown block
- html – sanitized HTML block
- computed – computed value
