# Auswahl (`dropdown`)

> Eine Einfachauswahl, deren Wert andere Elemente über den Referenznamen filtert.

## Überblick

Die Optionen kommen statisch aus `staticData` oder dynamisch aus der Datenquelle (Reiter „Daten"). Der gewählte Wert wird unter dem **Referenznamen** publiziert — Konsum als `${page.elements.<ref>.value}` (das Options-Label als `${page.elements.<ref>.label}`); abhängige Elemente laden bei Änderung automatisch neu.

## Voraussetzungen & Grenzen

- Ohne gesetzten Referenznamen ist der Wert für andere Elemente unerreichbar.
- Dynamische Optionen erwarten die Spalten `value` und `label` (Fallback: `id`/`name`).
- `staticData` hat Vorrang: ist es gesetzt, wird die Datenquelle für Optionen ignoriert.
- Ohne `required` gibt es eine Leer-Option (`placeholder`, Standard „— Alle —"); der Wert ist dann `""`.
- Ein Standardwert mit `${params.<name>}` folgt dem URL-Parameter: Fehlt er, bleibt das Feld leer (statt den Platzhalter zu zeigen); setzt ein Knopf ihn ohne Neuladen neu (z. B. `?vid=${row.id}`), übernimmt das Feld den Wert und lädt Abhängige nach. Andere unaufgelöste Tokens bleiben sichtbar — sie deuten eher auf einen Tippfehler.
- Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm (die Beschriftung `.label` nur bei `staticData`). Ohne Standardwert warten sie, bis etwas gewählt ist.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text | – | – | Steht über der Auswahl und benennt sie. (Fach: Inhalt, Kernfeld) |
| Platzhalter | `config.placeholder` | Text | – | `— Alle —` | (Fach: Inhalt) |
| Standardwert | `config.defaultValue` | Text/Token | – | – | (Fach: Inhalt) |
| Hilfetext | `config.helpText` | Text | – | – | (Fach: Inhalt, fortgeschritten) |
| Statische Optionen | `config.staticData` | JSON | – | – | Array: [{"value":"x","label":"X"}] (Fach: Daten, Kernfeld) |
| Feld mit dem Wert | `config.valueField` | Text | – | – | Spalte der Datenquelle, die den Wert liefert, der beim Absenden reist (z. B. slug). Ohne Angabe wird geraten: value, sonst id — was zur falschen Kennung führt, wenn die Gegenstelle etwas anderes erwartet. (Fach: Daten) |
| Feld mit der Beschriftung | `config.labelField` | Text | – | – | Spalte, die im Feld erscheint (z. B. name). Ohne Angabe: label, name, value, id — in dieser Reihenfolge. (Fach: Daten) |
| Pflichtfeld | `config.required` | Ja/Nein | – | `false` | Ohne Auswahl lässt sich das Formular nicht absenden. (Fach: Verhalten, Kernfeld) |
| Automatisch anwenden | `config.autoApply` | Ja/Nein | – | `true` | (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Statische Optionen

```json
{ "type": "dropdown", "config": { "label": "Status", "staticData": [ { "value": "open", "label": "Offen" }, { "value": "done", "label": "Erledigt" } ] } }
```

### Beispiel 2: Dynamische Optionen (Datenquelle im Reiter „Daten")

Die Datenquelle liefert `value`/`label`-Spalten:

```json
{ "type": "sql", "query": "SELECT id AS value, name AS label FROM kunden ORDER BY name" }
```

## Tipps & Stolperfallen

- Der Reiter „Daten" gehört zum Element selbst — nicht in `config` konfigurieren.

## Verwandte Elemente

- multiselect – Mehrfachauswahl
- datepicker – Datumsfilter
- form – Filtergruppe
