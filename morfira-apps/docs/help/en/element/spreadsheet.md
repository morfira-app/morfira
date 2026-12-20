# Spreadsheet (`spreadsheet`)

> An editable spreadsheet grid with range selection, Excel copy/paste, fill handle, keyboard navigation, and multiple sheets.

## Overview

Like a mini Excel in the page builder: every cell is editable (double-click or type), ranges are selected by click and drag or Shift+arrow, copy/paste is Excel-compatible via the clipboard (TSV), and the corner handle of a selection fills values onward (fill handle). Cells with a leading `=` calculate (`=SUM(A1:B5)`, see below). Rows/columns can be added/deleted, and multiple named sheets are managed through the tab bar at the bottom. The initial data comes from the data source (“Data” tab) or, without a source, as an empty grid (`rows` × `cols`). The current state of the active sheet is available to other elements/actions as the element value (`${page.elements.<ref>.value}`); optionally, a configured action saves the data on the server.

## Requirements & limits

- Without a data source, an empty grid of `rows` × `cols` is created; with a data source, the columns are derived from the data (or `columns`).
- **Formulas:** Cells with a leading `=` are evaluated (can be turned off via `enableFormulas`) — arithmetic, comparisons, `&` concatenation, cell references (`B7`), and ranges (`A1:B5`); functions: `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `ROUND`, `ABS`, `CONCAT`, `IF` (argument separator `,` or `;`). The cell shows the result, the formula appears in the tooltip; F2/double-click edits the formula. Error values as in Excel: `#REF!`, `#DIV/0!`, `#NAME?`, `#VALUE!`, `#CYCLE!`. Cross-sheet references are not supported.
- Calculated cells are available to other elements as tokens: `${page.elements.<ref>.cells.B7}` (e.g., for a KPI element that shows the sheet total). The element value and the save action always deliver **calculated values**, never `=…` formula text.
- **Formats & styles:** Column formats (number, currency €, percent, date — language-aware via the UI language) and cell styles (bold/italic, alignment, cell color from four tones) via the format toolbar (`showFormatToolbar`); formatting is display only, raw values are what gets saved. **Conditional formatting** via `conditionalFormats` rules (the first matching rule colors). **Validation:** `columns[].type` (`number`/`date`/`select`+`options`) marks mismatching values with a red wavy underline — it never blocks input.
- **Convenience:** Ctrl+Z / Ctrl+Y undoes or redoes changes (per sheet, up to 50 steps); Ctrl+F opens Find & replace (case-insensitive, “Replace all” counts the matches); drag the column width at the header edge; `freezeFirstColumn` keeps the first column visible while scrolling. Practical sheet size: a few thousand cells (no virtualization).
- **Import/export** (`allowImportExport`): “Import…” reads CSV, JSON, or Excel (XLSX; first sheet, first row = column names) and **replaces the active sheet**; it requires edit permission and the `fileUploads` module. “Export CSV” downloads the active sheet (formula cells as their result). For **XLSX export**, configure the save action with an `excel_export` step; for **table sync**, use an action with `import_file`/`upsert_record` (CRUD recipes: ADR 0030).
- **Comments & AI:** The comment button attaches a note to the current cell (amber corner indicator, content in the tooltip; empty text removes it). With `enableAiFill` (off by default), “Fill column with AI…” fills the current column with ONE AI call (max. 200 rows, undoable; requires a configured AI). Deliberately no `=AI()` formula — formulas stay deterministic.
- Saving happens only through a configured action (`saveActionId`); it receives the sheet data as a JSON array under `${params.<saveDataParam>}` (default `spreadsheet_data`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | (Group: Content) |
| Data parameter | `config.saveDataParam` | Text | – | `spreadsheet_data` | Key under which the serialized sheet data (JSON array) is passed to the save action (${params.<schlüssel>}). (Group: Data, advanced) |
| Rows (empty grid) | `config.rows` | Number | – | `20` | Number of rows if no data source/columns are configured. (Group: Appearance, core field) |
| Columns (empty grid) | `config.cols` | Number | – | `8` | Number of columns if no data source/columns are configured. (Group: Appearance, core field) |
| Column headers | `config.columnHeaders` | Selection | – | `fields` | Options: `fields`, `letters` (Group: Appearance) |
| Row numbers | `config.showRowNumbers` | Yes/No | – | `true` | (Group: Appearance) |
| Column definition | `config.columns` | JSON | – | – | Array: [{"key":"name","title":"Name","width":120,"format":"currency","type":"number"}] — format: number\|currency\|percent\|date (display); type: text\|number\|date\|select (+options: [..]) flags mismatching values. Alternative to deriving them from the data source. (Group: Appearance, advanced) |
| Predefined sheets | `config.sheets` | JSON | – | – | Array: [{"name":"Sheet 1","columns":[…],"rows":[…]}] — overrides the single sheet from the data source. (Group: Appearance, advanced) |
| Conditional formatting | `config.conditionalFormats` | JSON | – | – | Rules: [{"column":"betrag","op":"gt","value":100,"tone":"red"}] — op: gt\|lt\|eq\|contains\|empty\|notEmpty; tone: red\|green\|amber\|blue; without column the rule applies to all columns. The first matching rule colors the cell. (Group: Appearance, advanced) |
| Freeze first column | `config.freezeFirstColumn` | Yes/No | – | `false` | Keeps the first data column visible when scrolling horizontally (in addition to the header row and row numbers, which are always frozen). (Group: Order) |
| Editable | `config.editable` | Yes/No | – | `true` | Allows typing in cells. Off: the sheet is read-only. (Group: Behavior, core field) |
| Add/delete rows | `config.allowAddRows` | Yes/No | – | `true` | (Group: Behavior) |
| Add/delete columns | `config.allowAddCols` | Yes/No | – | `true` | (Group: Behavior) |
| Create/rename sheets | `config.allowAddSheets` | Yes/No | – | `true` | (Group: Behavior) |
| Evaluate formulas | `config.enableFormulas` | Yes/No | – | `true` | Cells with a leading = are calculated (=SUM(A1:B5), IF, ROUND, MIN/MAX, AVERAGE, COUNT/COUNTA, ABS, CONCAT; arithmetic, comparisons, &-concatenation). Error values: #REF!, #DIV/0!, #NAME?, #VALUE!, #CYCLE!. (Group: Behavior) |
| Format tools | `config.showFormatToolbar` | Yes/No | – | `true` | Bold/italic, alignment, cell color and column format in the toolbar (only when editable). (Group: Behavior) |
| Import/export buttons | `config.allowImportExport` | Yes/No | – | `true` | Import (CSV, JSON, Excel/XLSX — replaces the active sheet; first row = column names) and CSV export in the toolbar. Import requires edit permission and the fileUploads module. (Group: Behavior) |
| AI column fill | `config.enableAiFill` | Yes/No | – | `false` | Offers "Fill column with AI…": ONE AI call receives all rows and an instruction and writes one value per row into the current column (undoable, max. 200 rows). Requires a configured AI (features.ai). (Group: Behavior) |
| Save via action | `config.saveActionId` | Number | – | – | Optional action that runs when "Save" is clicked. Receives the sheet data as a param (see param key). (Group: Output, core field) |

## Examples

### Example 1: Empty entry grid

```json
{ "type": "spreadsheet", "config": { "rows": 30, "cols": 6, "columnHeaders": "letters" } }
```

### Example 2: Filled from a data source + save

```json
{ "type": "spreadsheet", "config": { "saveActionId": 42, "saveDataParam": "spreadsheet_data" } }
```

### Example 3: Calculation sheet with formulas

```json
{
  "type": "spreadsheet",
  "config": {
    "columnHeaders": "letters",
    "sheets": [
      {
        "name": "Kalkulation",
        "rows": [
          { "col1": "Netto", "col2": 100, "col3": "=B1*0.19", "col4": "=B1+C1" },
          { "col1": "Summe", "col2": "=SUM(B1:B1)", "col3": "=SUM(C1:C1)", "col4": "=SUM(D1:D1)" }
        ]
      }
    ]
  }
}
```

## Tips & pitfalls

- Copy/paste is Excel-compatible (TSV) — ranges can be transferred directly to and from spreadsheet applications.
- `IF` evaluates only the chosen branch: `=IF(B1=0;"-";1/B1)` is safe against `#DIV/0!`.
- A circular reference (A1 refers to B1, B1 to A1) yields `#CYCLE!` in all cells involved.

## Related elements

- table – formatted data table with inline edit
- pivot-table – cross-tab
- record-form – edit a single record
