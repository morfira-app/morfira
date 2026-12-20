# Wizard (`wizard`)

> Guided multi-step layout (stepper) — steps made of child elements with Next/Back.

## Overview

A stepper container: each step holds a list of child element IDs (like `tabs`/`container`); only the active step is shown, with a numbered progress indicator at the top. A pure **navigation** container — the input elements publish to `page.elements` as usual, and the last step contains the submit element (button/`record-form`) that reads them. For guided creation of complex resources (e.g., setup recipes).

## Requirements & limits

- Side by side: set `slotSpan` (1–12, twelfths of the slot width) **on the child**, e.g., ISBN 8 + button 4, author 6 + publisher 4 + year 2. Without `slotSpan`, each child takes the full width of its row; in a narrow slot, the children move below each other automatically (ADR 0370).
- No submit of its own — the submitting element (button/record-form) sits in the last step.
- `children` are element IDs (as with `tabs`/`container`); only the active step mounts.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Optional header line (token allowed). (Group: Content) |
| Steps | `config.steps` | JSON | – | – | Steps with their elements. Maintain them in the editor via the cards, or drag elements on the canvas into a step. Stored as [{"label":"Identity","children":[3,4]}] — children are element IDs, in display order. (Group: Content) |

## Examples

### Example 1: Two-step wizard

```json
{ "type": "wizard", "config": { "title": "Create", "steps": [ { "label": "Identity", "children": [3, 4] }, { "label": "Completion", "children": [5] } ] } }
```

## Related elements

- tabs – tab layout
- container – element group
- record-form – form
