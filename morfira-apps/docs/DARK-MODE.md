<!-- translated from DARK-MODE.de.md, sha256:421fead6ae1e -->
**English** · [Deutsch](DARK-MODE.de.md)

# Dark mode — binding mapping & exceptions (rule 19b)

> Moved here from `CLAUDE.md` (coding rule 19b) on 2026-07-02. The short rule stays in
> `CLAUDE.md`; this page holds the full color mapping, the semantic tokens, and the exceptions.

19a. **Keep the builder shells UI-identical (binding).** The four editor pages, **Page builder** (`EditorShell`), **Actions** (`ActionBuilderShell`), **Reports** (`ReportBuilderShell`), and **Workflows** (`WorkflowBuilderShell`), give the user **the same** UI experience and must stay visually identical. Shared layout that must be kept: **toolbar on top across the full width** (title/controls on the left, dirty indicator + identical Save button on the right, history toggle styled the same) → below it `[object list on the left (`*ManagerBar`, `w-52`) | center (canvas + building block palette at the bottom) | properties panel on the right (`w-72`, white)]`. The **manager bars** share header, “New”, and list-item styling; the **building block palettes** (`EditorToolbox`/`BlockPalette`/FlowEditor palette) share tile size, font sizes/weights, `grid grid-cols-5`, header and footer style, and the `max-h-56` height limit. A change to the chrome/layout/tile style of one builder is carried over to the other three **in the same step**; no builder may diverge visually. **Enforced structurally:** the shared `features/builder-shell/BuilderShellLayout.tsx` provides the frame, toolbar chrome (title/controls slot · dirty indicator · identical Save button), error bar, the column wrappers (`BuilderManagerColumn`/`BuilderPropertiesColumn`/`BuilderFullBleedPanel`), and the toolbar building blocks `BuilderToolbarToggle`/`BuilderToolbarDivider`; all four shells compose **this** wrapper and supply only their builder-specific controls (`toolbarStart`) + editor body. Chrome changes to the layout therefore apply to all four automatically. A new builder-style editor uses `BuilderShellLayout` and does not build its own chrome.

## Documented exceptions (deliberately light in both color schemes)

Not every light surface is an oversight. These stay light because they are **not a UI element
but an image of paper**: the report editor shows what the generated PDF looks like, and
a PDF is white regardless of the chosen color scheme. A dark sheet here would not be an
adaptation but a false statement about the result.

| Location | Why light |
|---|---|
| `report-builder/ReportCanvas.tsx` — the sheet (`bg-white`) | Preview of the A4 page; the frame around it supports dark mode. |
| `report-builder/ReportBlockView.tsx` — block renderings on the sheet | They sit **on** the sheet: table rows, placeholder frames, image boxes. |
| `admin/WurzelAushang.tsx` — the “Trust this server” notice | A sheet for printing (ADR 0584): QR code and fingerprint black on white, on screen too, exactly as it comes out of the printer. |

Since ADR 0096 this also applies to the **appearance**: the report receives the app's accent, base tone, and
table style, but **always** resolves them in light (`reportPalette`). A dark sheet
would not be an adaptation to the color scheme but a false statement about the result — the same
reasoning that puts the preview here.

The guard `dark-mode-coverage.test.ts` keeps exactly these files as its exception list. Anyone who needs
another exception enters it **here with a reason** and only then there — an exception list without
reasons becomes a dumping ground for things forgotten.

## Token instead of hand-written pair (state of the migration)

The semantic tokens (`bg-surface*`, `text-content*`, `border-edge*` — defined in
`index.css`, cascade ADR 0091) are not just more convenient than `bg-white dark:bg-gray-800`: they are
the only way to make the mapping **the same every time**. By hand, the
administration pages ended up with three shades of gray for the same role (`text-gray-900`/`-800`/`-700` for the
primary text) and pairs that followed no step (`bg-gray-50 dark:bg-gray-700`).

**Migrated (ADR 0098, phase 6):** `features/admin/` without the four editors — that is, all
administration pages, their dialogs, and the console. There, a canonical light/dark pair written by hand
is now a test failure; the guard's message names the token that was meant.

**Still open (follow-up work):** the four builders (`flow-builder`, `report-builder`, the
`*BuilderShell`/`*ManagerBar`/`*StepFields` families) and the rest of the application outside
`features/admin/`. The guard is deliberately limited to the migrated area — a check that
reports three hundred hits on day one gets switched off instead of followed. Anyone who migrates another
area extends `MIGRIERT` in `dark-mode-coverage.test.ts` in the same step.

One place deliberately stays without a token because there is none for it: the solid dark
secondary button in the HTTP connector dialog (`bg-gray-700 text-white`, the same in both schemes).

## The shell (ADR 0537)

Menu column, app bar, administration menu, instance icon, the fixed Knowledge entry, and header
read their colors from a **separate** block in `index.css`: 19 `--shell-*` roles and 11
`--kopf-*` roles, as utilities `bg-shell-spalte`, `text-kopf-symbol`, and so on. They are not part of the canon
above, because the shell belongs to the instance and an app's appearance never sets it. The
assignment is called “Classic” and is the state before ADR 0537: the dark column `gray-800`/`gray-900`,
the bar `gray-900`/`black`, the header `white`/`gray-800`. The complete mapping of role →
step is in the guard `features/shell/__tests__/shell-tokens.test.ts`; it also forbids fixed
gray, white, and black steps in the shell files.

Since ADR 0538, the frame (`--shell-rahmen`), content surface (`--shell-flaeche-*`), and the active entry
(`--shell-marke`, `--shell-aktiv`) have been added. In the frame, the header's `--kopf-*` roles point to
those of the column — the header is then dark in both schemes, its popovers are not.

Since ADR 0540, a box can set the roles of its scheme itself with `data-shell-schema="light|dark"`,
independent of the page's scheme. The preview in the appearance editor (`ShellBild`) uses this,
showing light and dark side by side. The `--shell-leise` role sits dark at the midpoint of
`gray-400` and `gray-500` (5.6 : 1 on `gray-950`); `checkShellContrast` checks the contrast of all styles.

Textures (ADR 0541) have no dark variant in CSS: `resolveShell` supplies the pattern color per scheme
(`--shell-textur-tinte`, `--shell-koernung-tinte`) — light on a dark column, dark on a light one, or in the accent.

## The color of the instance level (ADR 0432)

Instead of the app accent color, the instance level of the administration carries its own token pair, defined
in `index.css` in a separate block next to the canon (it is not a tone of the neutral scale and is never set by
the appearance):

| Token / utility | Light | Dark | Contrast |
|---|---|---|---|
| `--instance-accent` / `bg-instance-accent` | blue-700 | blue-400 | as text on `--surface`: 6.8:1 light, 5.6:1 dark |
| `--instance-accent-contrast` / `text-instance-accent-contrast` | white | gray-900 | on the accent: 6.8:1 light, 6.7:1 dark |

`data-verwaltung-ebene="instanz"` on the menu and content columns of `AppShell` sets
`--app-accent`/`--accent-contrast` to these values there; everything that reads the accent color anyway
(active entries, toggles, tab bar) changes color with it.
