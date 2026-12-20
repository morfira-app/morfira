# Property-Grid (`property-grid`)

> Typisierter Key/Wert-Editor — je Zeile das zum value_type passende Feld.

## Überblick

Rendert die Zeilen der Datenquelle als Editor: pro Zeile das zum Typ passende Feld — `bool`→Checkbox, `int`/`float`→Zahl, `json`→JSON-Editor (mit Validierung), sonst Text. „Speichern" fährt je Zeile die `saveActionId` mit `{ key, value }` — der Wert als **String** (die string-basierte Settings-API parst nach `value_type`). Feldnamen (`keyField`/`valueField`/`typeField`/`labelField`/`descField`) sind konfigurierbar.

## Voraussetzungen & Grenzen

- Die `saveActionId` läuft je Zeile mit `${params.key}` + `${params.value}` (z. B. `PUT /settings/{key}` mit `{value}`).
- Der Wert wird immer als String gesendet; das Ziel parst nach Typ. `json`-Zeilen werden vor dem Speichern validiert.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Kopfzeile über dem Editor (Token erlaubt). (Fach: Inhalt, Kernfeld) |
| Schlüssel-Feld | `config.keyField` | Text | – | `key` | Feldname des Keys (Standard key). (Fach: Daten, Kernfeld) |
| Wert-Feld | `config.valueField` | Text | – | `value` | Feldname des Werts (Standard value). (Fach: Daten, Kernfeld) |
| Typ-Feld | `config.typeField` | Text | – | `value_type` | Feldname des Werttyps: bool/int/float/json/str (Standard value_type). (Fach: Daten, fortgeschritten) |
| Beschriftungs-Feld | `config.labelField` | Text | – | `key` | Feldname der Zeilen-Beschriftung (Standard key). (Fach: Daten, fortgeschritten) |
| Beschreibungs-Feld | `config.descField` | Text | – | `description` | Feldname der Zeilen-Beschreibung (Standard description). (Fach: Daten, fortgeschritten) |
| Feld mit dem Standardwert | `config.defaultField` | Text | – | – | Spalte der Datenquelle, die den vorgesehenen Wert trägt (z. B. default_value). Jede Zeile zeigt ihn dann an — und bietet „Zurücksetzen", sobald der aktuelle Wert abweicht. (Fach: Daten) |
| Feld mit der Einheit | `config.unitField` | Text | – | – | Spalte der Datenquelle, die die Einheit trägt (z. B. unit). Sie erscheint neben dem Eingabefeld — eine Zahl ohne Einheit ist eine Zumutung. (Fach: Daten) |
| Feld zum Gruppieren | `config.groupField` | Text | – | – | Spalte, nach der Überschriften gebildet werden (z. B. category). Ohne Angabe steht alles in einer Liste. (Fach: Daten) |
| Speichern über Aktion | `config.saveActionId` | Zahl | – | – | ID einer Action, die je Zeile mit {key, value} läuft (z. B. PUT /settings/{key}). (Fach: Ausgabe) |
| Danach neu laden | `config.reloadRefs` | Text | – | – | Kommagetrennte Element-Referenzen, die nach dem Speichern neu geladen werden. (Fach: Ausgabe) |

## Beispiele

### Beispiel 1: Einstellungen typisiert bearbeiten

```json
{ "type": "property-grid", "config": { "title": "Einstellungen", "saveActionId": 42, "reloadRefs": "settings_grid" } }
```

## Verwandte Elemente

- table – tabellarisch (Inline-Edit)
- json-field – editierbares JSON-Feld
