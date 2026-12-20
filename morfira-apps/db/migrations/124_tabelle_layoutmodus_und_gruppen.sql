-- 124_tabelle_layoutmodus_und_gruppen.sql
-- ADR 0081: column widths stay constant — and the settings of the table element
-- get an order in which one can find something.
--
-- Part 1: the layout mode.
--
-- The table renders `<table class="w-full">` without `table-layout: fixed`; the browser therefore derives
-- the column widths continuously from the content. If someone types into a header filter, the content changes
-- with every character — and all columns jump. You lose the spot you are
-- aiming at. `fitData` is therefore the default and not `auto`: the jumping was never
-- intended, it was a side effect.
--
-- Part 2: the groups.
--
-- 30 fields across six groups, and “Verhalten” (behavior) carried eleven of them — including the five export fields,
-- scattered between selection, remember layout and virtualization. Whoever looked for the export file name
-- found it between “Zeilen umsortieren” (reorder rows) and “Layout merken” (remember layout). On top of that two fields with
-- the same `sort_order` (155), whose order was thus left to the whim of the query.
--
-- The new grouping follows the question the builder asks — not the technology behind it:
--   Daten · Anzeige · Sortieren & Blättern · Spalten · Auswahl & Aktionen · Bearbeiten · Export
--   (Data · Display · Sort & page · Columns · Selection & actions · Edit · Export)
-- No field is dropped, none is renamed: it is a reordering, not a change in behavior.

BEGIN;

-- ── Part 1: options.layoutMode ────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.layoutMode',
 '{"type":"select","label":"Spaltenbreiten","group":"Spalten","sortOrder":300,
   "options":[
     {"value":"fitData","label":"Aus dem Inhalt (konstant)"},
     {"value":"fitColumns","label":"Volle Breite füllen"},
     {"value":"auto","label":"Browser entscheidet (springt beim Filtern)"}
   ],
   "helpText":"Bestimmt, wie breit die Spalten werden. »Aus dem Inhalt« misst einmal an den Daten und hält die Breiten danach fest — dadurch springt die Tabelle beim Filtern nicht mehr (Vorgabe). »Volle Breite füllen« streckt die Spalten proportional auf die Elementbreite. »Browser entscheidet« ist das alte Verhalten: Die Breiten werden fortlaufend aus dem sichtbaren Inhalt abgeleitet und ändern sich mit jedem gesetzten Filter. Eine ausdrücklich gesetzte Spaltenbreite und eine vom Nutzer gezogene gelten immer vorrangig."}',
 300)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── Part 2: groups and order ──────────────────────────────────────────────────
-- One pass per field: set the group, bring `sortOrder` in the definition and the column `sort_order`
-- into line (the editor reads the column, the help generator the definition — they had
-- drifted apart).
CREATE TEMP TABLE tabelle_gruppen (field_key TEXT, grp TEXT, ord INTEGER) ON COMMIT DROP;
INSERT INTO tabelle_gruppen (field_key, grp, ord) VALUES
  -- Data: where the rows come from, and what must be present for anything to be loaded at all
  ('columns',                      'Daten',              10),
  ('options.serverMode',           'Daten',              20),
  ('options.pendingParams',        'Daten',              30),
  ('options.pendingParamsMessage', 'Daten',              40),
  -- Display: what a row looks like
  ('options.striped',              'Anzeige',           100),
  ('options.compact',              'Anzeige',           110),
  ('options.rowFormat',            'Anzeige',           120),
  ('options.responsive',           'Anzeige',           130),
  ('options.detailFields',         'Anzeige',           140),
  ('options.virtualized',          'Anzeige',           150),
  -- Sort & page: in which order and in which chunks
  ('options.initialSort',          'Sortieren & Blättern', 200),
  ('options.groupBy',              'Sortieren & Blättern', 210),
  ('options.groupStartOpen',       'Sortieren & Blättern', 220),
  ('options.pagination',           'Sortieren & Blättern', 230),
  ('options.pageSize',             'Sortieren & Blättern', 240),
  -- Columns: everything to do with the column as an object
  ('options.layoutMode',           'Spalten',           300),
  ('options.resizableColumns',     'Spalten',           310),
  ('options.reorderableColumns',   'Spalten',           320),
  ('options.layoutPersist',        'Spalten',           330),
  -- Selection & actions: what the user can do with rows
  ('options.selectable',           'Auswahl & Aktionen', 400),
  ('options.onRowClick',           'Auswahl & Aktionen', 410),
  ('options.rowActions',           'Auswahl & Aktionen', 420),
  ('options.headerActions',        'Auswahl & Aktionen', 430),
  ('options.frozenActions',        'Auswahl & Aktionen', 440),
  -- Edit: writing paths
  ('options.editing',              'Bearbeiten',        500),
  ('options.rowReorder',           'Bearbeiten',        510),
  -- Export: the five belong together, they were scattered across three groups
  ('options.exportCsv',            'Export',            600),
  ('options.exportJson',           'Export',            610),
  ('options.exportXlsx',           'Export',            620),
  ('options.exportFormatted',      'Export',            630),
  ('options.exportFileName',       'Export',            640);

UPDATE app.config_schema c
   SET definition = jsonb_set(jsonb_set(c.definition, '{group}', to_jsonb(g.grp)),
                              '{sortOrder}', to_jsonb(g.ord)),
       sort_order = g.ord
  FROM tabelle_gruppen g
 WHERE c.scope = 'element.table' AND c.field_key = g.field_key;

COMMIT;
