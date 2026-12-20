-- Migration 081: formula engine of the 'spreadsheet' element (ADR 0049, extension stage A).
-- Cells with an `=` prefix are evaluated (=SUM(A1:B5), IF/ROUND/…, arithmetic, comparisons,
-- ranges) — a pure parser/evaluator without eval, without a GPL off-the-shelf part (license rule). The display shows
-- the result, F2/double-click the formula; computed cells are available to other elements as
-- ${page.elements.<ref>.cells.B7} (dependency graph, ADR 0009). Only a new
-- switch in config_schema — no editor code (coding rule 15 / ADR 0002).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.spreadsheet', 'enableFormulas', '{"type":"boolean","label":"Formeln auswerten","group":"Bearbeiten","defaultValue":true,"helpText":"Zellen mit führendem = werden berechnet (=SUM(A1:B5), IF, ROUND, MIN/MAX, AVERAGE, COUNT/COUNTA, ABS, CONCAT; Arithmetik, Vergleiche, &-Verkettung). Fehlerwerte: #REF!, #DIV/0!, #NAME?, #VALUE!, #CYCLE!."}', 95)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
