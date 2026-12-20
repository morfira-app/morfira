# Theme & color (`theme-und-farbe`)

> Choose a preset by domain, use the accent color as a signal rather than decoration — and everything must stay readable in dark mode.

## Overview

Color is meaning, not ornament. The way to a coherent look:

- **Every app gets a theme right away** (`set_app_theme`), chosen from the curated presets by domain: business/finance → `corporate-blue`, data/reporting → `clear-teal`, operations/monitoring → `dark-technical`, health/sustainability → `fresh-green`, manufacturing/logistics → `warm-amber`, knowledge/AI → `calm-violet`.
- **Custom hex values only if the user names a brand color** — then as an accent on top of the nearest preset, not as a freely invented palette.
- **The accent color is a signal:** primary action, active state, highlight. If everything is accent-colored, nothing is important anymore.
- **Do not reinterpret semantic colors:** red stays error/danger, green stays success, yellow/amber stays warning — also in status elements and table badges.
- **Think dark mode along:** for this the presets bring a **second** accent (`accentDark`) — a color that carries on white can fail on the dark surface. Whoever sets custom values checks both modes in the Appearance editor: it shows them side by side and calculates the contrast. Avoid pure black/white as a surface.
- **The base tone determines more than the accent:** `neutral` (slate, gray, zinc, stone) sets surfaces, text and borders — that is the part that really makes an app look different. The accent only sets marks.
- **The table style belongs on the app, not on every table:** row height, zebra, dividers, header and aligned digits are set once and inherited; a single element may deviate.
- **Icons sparingly and consistently:** one icon style, icons only where they are faster than the word (actions, status) — not one in front of every label.
- **The look generation decides which platform defaults apply** (`generation` in the theme): an app without a value stays at 1 and looks the way it did the day it was built; a newly created app starts at the current generation. An existing app switches over in the Appearance editor (“Switch to the current look”) and back — the editor says what visibly changes. `set_app_theme` leaves it alone if the call does not name it.
- **From generation 2 on, the accent carries the whole app:** save buttons, links, selected rows, focus rings, active tabs and charts without colors of their own take the accent color instead of a fixed blue. As text (link, tab) the accent is graded so that it reaches 4.5:1. So do **not** set chart and button colors by hand — a color that is set always wins and stays put at the next theme change.
- **From generation 2 on, every page has a heading:** if it does not begin with a header (a page header `page-header` or a text with a heading at the top left), the platform puts the page title above it — can be turned off per page (“Show heading”). More in `design.seiten-anatomie`.
- **From generation 2 on, data surfaces sit on a card:** tables, charts, tabs, tiles, forms, calendars and task lists carry the same section card with a title row on the sunken page background. The app's table style (header, zebra) only becomes visible on this surface; the table look `card` is superfluous in it. Can be turned off per element (“Show as card”).
- **From generation 2 on there is a style** (`stil` in the theme, a control with two ready-made settings): **`sachlich`** (default — borders, tight rounding, calm background) for dense working applications: dispatch, accounting, warehouse, master data; **`weich`** (shadows instead of borders, round corners and badges, tinted page background, somewhat larger titles and spacing) for customer-facing, calm surfaces: appointments, consulting, portals. When in doubt `sachlich`. The style is independent of the preset — a preset never switches it. From generation 2 on, the header, lines and hover of tables follow the app's base tone.

## Requirements & limits

- Presets are curated and validated against appThemeSchema — guessed hex values bypass the curation and quickly end up with unreadable contrast.
- One theme per app, not per page: changing color worlds within one app read as a break.
- The cascade is instance → app → element. What an app does not set itself, it inherits — “not set” means inherit, not “off”.
- There is no free CSS: colors, type and table style come from validated values, never from raw text.
- The look generation belongs to the app and is not inherited from the instance; administration pages and the built-in parts (Core console, Knowledge) stay at 1. An app is only switched over if someone wants it — never in passing.
- Like the generation, the style belongs to the app (no instance default) and only takes effect from generation 2; in an app of generation 1 it has no effect. There are only two values — no individual values for rounding, shadow or font sizes.

## Examples

### Example 1: Table style for the whole app

All lists of this app tight, with lines and aligned numbers:

```jsonc
// theme.table applies to every table of the app; an element may deviate
{ "density": "compact", "table": { "grid": "both", "numberFont": "tabular" } }
```

### Example 2: Preset plus brand accent

The user says “our green is #1B7F4D”:

```jsonc
// set_app_theme: the preset carries the palette, the brand value only the accent
{ "preset": "fresh-green", "accent": "#1B7F4D" }
```

## Tips & pitfalls

- When in doubt `corporate-blue` — it is the most neutral choice and never looks wrong.
- Status colors come from the status/badge configurations of the elements, not from the app theme.
- After changing the theme, look at a data-dense page (table with badges): that is where it first shows whether contrasts hold.
- The Appearance editor shows light and dark side by side and checks readability against WCAG AA — one look there replaces guessing.
- `check_app` reports an accent that is too weak under `appearance`; in the page editor the same finding appears in the problem list.

## Related elements

- design/seiten-anatomie
- design/feinschliff
- element/status
- element/table
