# Graph (`graph`)

> Draws a node/edge graph (force-directed) as SVG.

## Overview

Visualizes a network of nodes and edges with a pure force-directed layout (no external package). The data comes as **one** data row `{ nodes, edges }` from the data source — e.g., Core's `/notes/graph` (notes = nodes, resolved `[[Wikilinks]]` = edges). Field names (`nodesField`/`edgesField`/`idField`/`labelField`/`fromField`/`toField`) are configurable. Read-only.

## Requirements & limits

- The data source delivers **one** object (first row) with the node/edge arrays — not a row array.
- Edges to unknown nodes are discarded; the layout is deterministic (circle seed + cooling).
- Large networks: from 250 nodes on, the layout approximates the repulsion (Barnes-Hut), from 300 it computes in a web worker — the page stays usable until the picture is ready (“Arranging … points”). Measured: 2,500 nodes in the network in about 3.5 s.
- What has room gets a label — preferably the nodes with the most connections; zooming in shows more names, hovering shows the neighbors with names, search hits always carry their name.
- Organizing: `groupField` colors by a field of the node (for paths only the top level counts, more via `groupDepth`); the buttons above the network hide a group. `tagsField` provides a tag selection, and the search highlights matching titles. `missingField` draws nodes hollow that do not exist yet (they open nothing), `directed` draws arrows. The header shows what share of the nodes is connected.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Header above the graph (token allowed). (Group: Content, core field) |
| Nodes field | `config.nodesField` | Text | – | `nodes` | Field of the first data row that holds the node array (default nodes). (Group: Data, core field) |
| Edges field | `config.edgesField` | Text | – | `edges` | Field of the first data row with the edges array (default edges). (Group: Data, core field) |
| Node ID field | `config.idField` | Text | – | `id` | Field name of the node ID (default id). (Group: Data, advanced) |
| Node label field | `config.labelField` | Text | – | `title` | Field name of the node label (default title). (Group: Data, advanced) |
| Edge from field | `config.fromField` | Text | – | `from` | Field name of the edge's start node (default from). (Group: Data, advanced) |
| Edge target field | `config.toField` | Text | – | `to` | Field name of the edge's target node (default to). (Group: Data, advanced) |
| Group field | `config.groupField` | Text | – | – | Field of the node by which to color (e.g. folder). Above the network there is one button per group that hides and shows it. Empty = one color for all. (Group: Data) |
| Tags field | `config.tagsField` | Text | – | – | Field of the node that holds a list of tags. If set, a selector appears that shows only nodes with that tag. (Group: Data) |
| Field "not yet there" | `config.missingField` | Text | – | – | Field that marks a node as missing (true) — for example a reference to a note that does not exist yet. It is drawn hollow and opens nothing. (Group: Data, advanced) |
| Entries without a connection | `config.isolatedMode` | Selection | – | `list` | A dot without a line says nothing in the network — as a list it stays findable, and the network shows only what is connected. Options: `list`, `inline` (Group: Appearance) |
| Group levels | `config.groupDepth` | Number | – | `1` | If the group value is a path (Kunden/Meier/2026), this many levels form the group. 1 = only the topmost (Kunden). (Group: Appearance, advanced) |
| Arrows | `config.directed` | Yes/No | – | `false` | Lines with an arrow from the start node to the target node — for references it shows who refers to whom. (Group: Appearance) |
| Open on click | `config.itemUrl` | Text/token | – | – | Target when clicking a dot. ${row.<feld>} comes from the node; an address starting with ? stays on the page. Empty = the network is a pure display. (Group: Behavior, core field) |

## Examples

### Example 1: Note graph (default fields)

```json
{ "type": "graph", "config": { "title": "Note graph" } }
```

### Example 2: Custom field names

```json
{ "type": "graph", "config": { "nodesField": "items", "labelField": "name", "fromField": "src", "toField": "dst" } }
```

### Example 3: Knowledge network for organizing (sections, tags, missing pages, arrows)

With the source `/api/v1/notes/graph?collection=${app.COLLECTION}&unresolved=true`:

```json
{ "type": "graph", "config": { "title": "Knowledge network", "groupField": "folder", "tagsField": "tags", "missingField": "missing", "directed": true, "itemUrl": "/${app.APP_SLUG}/notizen?note_id=${row.id}" } }
```

## Related elements

- table – tabular
- json – view raw data
