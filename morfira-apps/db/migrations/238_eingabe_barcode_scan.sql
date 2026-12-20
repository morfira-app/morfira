-- 238_eingabe_barcode_scan.sql
-- Input field: scan a barcode by camera (demo finding U19, ADR 0400).
--
-- Goods receipt, transcription, inventory and tool issue so far worked only with a hand scanner that
-- types like a keyboard. `scan: "barcode"` puts a camera button next to the field; a recognized
-- code appears in the field and then triggers Enter (`submitRef`) — like with the hand scanner.
--
-- Placement per rule 15l: Verhalten (Behavior) 5050, after “Enter löst aus” (Enter triggers, 5040, mig. 161), because the scan
-- triggers exactly this button.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.input', 'scan',
 '{"type":"select","label":"Scannen","group":"Verhalten","rank":"normal","sortOrder":5050,"defaultValue":"","options":[{"label":"Nein","value":""},{"label":"Barcode mit der Kamera","value":"barcode"}],"helpText":"Ein Kamera-Knopf neben dem Feld liest Barcodes (EAN, Code 128, QR). Der Code steht danach im Feld und löst „Enter löst aus“ aus — wie ein Hand-Scanner. Geht in Chrome und Edge auf Android, ChromeOS und macOS; auf dem iPad und in Firefox erscheint kein Knopf, ein Hand-Scanner geht dort weiter."}', 5050)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
