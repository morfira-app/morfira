# Tabellenblatt (`spreadsheet`)

> Ein editierbares Tabellenkalkulations-Raster mit Bereichsauswahl, Excel-Copy/Paste, Fill-Handle, Tastatur-Navigation und mehreren Blättern.

## Überblick

Wie ein Mini-Excel im Page-Builder: jede Zelle ist editierbar (Doppelklick oder Tippen), Bereiche werden per Klick+Ziehen oder Umschalt+Pfeil markiert, kopiert/eingefügt wird Excel-kompatibel über die Zwischenablage (TSV), und der Eck-Griff einer Auswahl füllt Werte fort (Fill-Handle). Zellen mit führendem `=` rechnen (`=SUM(A1:B5)`, siehe unten). Zeilen/Spalten lassen sich hinzufügen/löschen, mehrere benannte Tabellenblätter über die Tab-Leiste unten verwalten. Die Startdaten kommen aus der Datenquelle (Reiter „Daten") oder — ohne Quelle — als leeres Raster (`rows` × `cols`). Der aktuelle Stand des aktiven Blatts steht anderen Elementen/Aktionen als Element-Wert zur Verfügung (`${page.elements.<ref>.value}`); optional speichert eine konfigurierte Aktion die Daten serverseitig.

## Voraussetzungen & Grenzen

- Ohne Datenquelle entsteht ein leeres Raster nach `rows` × `cols`; mit Datenquelle werden die Spalten aus den Daten (oder `columns`) abgeleitet.
- **Formeln:** Zellen mit führendem `=` werden ausgewertet (abschaltbar über `enableFormulas`) — Arithmetik, Vergleiche, `&`-Verkettung, Zellbezüge (`B7`) und Bereiche (`A1:B5`); Funktionen: `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `ROUND`, `ABS`, `CONCAT`, `IF` (Argument-Trenner `,` oder `;`). Die Zelle zeigt das Ergebnis, die Formel steht im Tooltip; F2/Doppelklick bearbeitet die Formel. Fehlerwerte wie in Excel: `#REF!`, `#DIV/0!`, `#NAME?`, `#VALUE!`, `#CYCLE!`. Blattübergreifende Bezüge gibt es nicht.
- Berechnete Zellen stehen anderen Elementen als Token zur Verfügung: `${page.elements.<ref>.cells.B7}` (z. B. für ein KPI-Element, das die Blattsumme zeigt). Element-Wert und Speicher-Aktion liefern immer **berechnete Werte**, nie `=…`-Formeltexte.
- **Formate & Stile:** Spaltenformate (Zahl, Währung €, Prozent, Datum — sprachbewusst über die UI-Sprache) und Zell-Stile (fett/kursiv, Ausrichtung, Zellfarbe aus vier Tönen) über die Format-Toolbar (`showFormatToolbar`); Formatierung ist reine Anzeige, gespeichert werden Rohwerte. **Bedingte Formatierung** über `conditionalFormats`-Regeln (erste zutreffende Regel färbt). **Validierung:** `columns[].type` (`number`/`date`/`select`+`options`) markiert unpassende Werte mit roter Wellenlinie — blockiert die Eingabe nie.
- **Komfort:** Strg+Z / Strg+Y nimmt Änderungen zurück bzw. wiederholt sie (je Blatt, bis 50 Schritte); Strg+F öffnet Suchen & Ersetzen (case-insensitiv, „Alle ersetzen“ zählt die Treffer); Spaltenbreite am Kopfzeilen-Rand ziehen; `freezeFirstColumn` hält die erste Spalte beim Scrollen sichtbar. Praktische Blattgröße: ein paar tausend Zellen (keine Virtualisierung).
- **Import/Export** (`allowImportExport`): „Importieren…" liest CSV, JSON oder Excel (XLSX; erstes Blatt, erste Zeile = Spaltennamen) und **ersetzt das aktive Blatt**; erfordert Bearbeiten-Rechte und das `fileUploads`-Modul. „CSV exportieren" lädt das aktive Blatt herunter (Formelzellen als Ergebnis). Für **XLSX-Export** die Speicher-Aktion mit einem `excel_export`-Step konfigurieren; für **Tabellen-Sync** eine Aktion mit `import_file`/`upsert_record` (CRUD-Rezepte: ADR 0030).
- **Kommentare & KI:** Der Kommentar-Knopf hängt eine Anmerkung an die aktuelle Zelle (amber Eck-Indikator, Inhalt im Tooltip; leerer Text entfernt). Mit `enableAiFill` (Standard aus) füllt „Spalte mit KI füllen…“ die aktuelle Spalte über EINEN KI-Aufruf (max. 200 Zeilen, undo-fähig; erfordert konfigurierte KI). Bewusst keine `=AI()`-Formel — Formeln bleiben deterministisch.
- Gespeichert wird nur über eine konfigurierte Aktion (`saveActionId`); sie bekommt die Blattdaten als JSON-Array unter `${params.<saveDataParam>}` (Standard `spreadsheet_data`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | (Fach: Inhalt) |
| Übergabewert der Daten | `config.saveDataParam` | Text | – | `spreadsheet_data` | Schlüssel, unter dem die serialisierten Blattdaten (JSON-Array) an die Speicher-Aktion übergeben werden (${params.<schlüssel>}). (Fach: Daten, fortgeschritten) |
| Zeilen (leeres Raster) | `config.rows` | Zahl | – | `20` | Anzahl Zeilen, wenn keine Datenquelle/Spalten konfiguriert sind. (Fach: Darstellung, Kernfeld) |
| Spalten (leeres Raster) | `config.cols` | Zahl | – | `8` | Anzahl Spalten, wenn keine Datenquelle/Spalten konfiguriert sind. (Fach: Darstellung, Kernfeld) |
| Spaltenköpfe | `config.columnHeaders` | Auswahl | – | `fields` | Optionen: `fields`, `letters` (Fach: Darstellung) |
| Zeilennummern | `config.showRowNumbers` | Ja/Nein | – | `true` | (Fach: Darstellung) |
| Spaltendefinition | `config.columns` | JSON | – | – | Array: [{"key":"name","title":"Name","width":120,"format":"currency","type":"number"}] — format: number\|currency\|percent\|date (Anzeige); type: text\|number\|date\|select (+options: [..]) markiert unpassende Werte. Alternativ zur Ableitung aus der Datenquelle. (Fach: Darstellung, fortgeschritten) |
| Vordefinierte Blätter | `config.sheets` | JSON | – | – | Array: [{"name":"Blatt 1","columns":[…],"rows":[…]}] — überschreibt das Einzelblatt aus der Datenquelle. (Fach: Darstellung, fortgeschritten) |
| Bedingte Formatierung | `config.conditionalFormats` | JSON | – | – | Regeln: [{"column":"betrag","op":"gt","value":100,"tone":"red"}] — op: gt\|lt\|eq\|contains\|empty\|notEmpty; tone: red\|green\|amber\|blue; ohne column gilt die Regel für alle Spalten. Die erste zutreffende Regel färbt die Zelle. (Fach: Darstellung, fortgeschritten) |
| Erste Spalte fixieren | `config.freezeFirstColumn` | Ja/Nein | – | `false` | Hält die erste Datenspalte beim horizontalen Scrollen sichtbar (zusätzlich zu Kopfzeile und Zeilennummern, die immer fixiert sind). (Fach: Ordnung) |
| Editierbar | `config.editable` | Ja/Nein | – | `true` | Erlaubt das Tippen in Zellen. Aus: das Blatt ist nur zum Lesen. (Fach: Verhalten, Kernfeld) |
| Zeilen hinzufügen/löschen | `config.allowAddRows` | Ja/Nein | – | `true` | (Fach: Verhalten) |
| Spalten hinzufügen/löschen | `config.allowAddCols` | Ja/Nein | – | `true` | (Fach: Verhalten) |
| Tabellenblätter anlegen/umbenennen | `config.allowAddSheets` | Ja/Nein | – | `true` | (Fach: Verhalten) |
| Formeln auswerten | `config.enableFormulas` | Ja/Nein | – | `true` | Zellen mit führendem = werden berechnet (=SUM(A1:B5), IF, ROUND, MIN/MAX, AVERAGE, COUNT/COUNTA, ABS, CONCAT; Arithmetik, Vergleiche, &-Verkettung). Fehlerwerte: #REF!, #DIV/0!, #NAME?, #VALUE!, #CYCLE!. (Fach: Verhalten) |
| Format-Werkzeuge | `config.showFormatToolbar` | Ja/Nein | – | `true` | Fett/Kursiv, Ausrichtung, Zellfarbe und Spaltenformat in der Toolbar (nur wenn editierbar). (Fach: Verhalten) |
| Import/Export-Knöpfe | `config.allowImportExport` | Ja/Nein | – | `true` | Importieren (CSV, JSON, Excel/XLSX — ersetzt das aktive Blatt; erste Zeile = Spaltennamen) und CSV-Export in der Toolbar. Import erfordert Bearbeiten-Rechte und das fileUploads-Modul. (Fach: Verhalten) |
| KI-Spalten-Füllung | `config.enableAiFill` | Ja/Nein | – | `false` | Bietet „Spalte mit KI füllen…“ an: EIN KI-Aufruf bekommt alle Zeilen und eine Anweisung und schreibt je Zeile einen Wert in die aktuelle Spalte (undo-fähig, max. 200 Zeilen). Erfordert konfigurierte KI (features.ai). (Fach: Verhalten) |
| Speichern über Aktion | `config.saveActionId` | Zahl | – | – | Optionale Aktion, die beim Klick auf „Speichern“ läuft. Bekommt die Blattdaten als Param (siehe Param-Schlüssel). (Fach: Ausgabe, Kernfeld) |

## Beispiele

### Beispiel 1: Leeres Erfassungsraster

```json
{ "type": "spreadsheet", "config": { "rows": 30, "cols": 6, "columnHeaders": "letters" } }
```

### Beispiel 2: Aus Datenquelle befüllt + speichern

```json
{ "type": "spreadsheet", "config": { "saveActionId": 42, "saveDataParam": "spreadsheet_data" } }
```

### Beispiel 3: Kalkulationsblatt mit Formeln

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

## Tipps & Stolperfallen

- Copy/Paste ist Excel-kompatibel (TSV) — Bereiche lassen sich direkt nach/aus Tabellenkalkulationen übertragen.
- `IF` wertet nur den gewählten Zweig aus: `=IF(B1=0;"-";1/B1)` ist sicher gegen `#DIV/0!`.
- Ein Zirkelbezug (A1 verweist auf B1, B1 auf A1) ergibt `#CYCLE!` in allen beteiligten Zellen.

## Verwandte Elemente

- table – formatierte Datentabelle mit Inline-Edit
- pivot-table – Kreuztabelle
- record-form – einzelnen Datensatz bearbeiten
