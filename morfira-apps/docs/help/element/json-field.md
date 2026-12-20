# JSON-Feld (`json-field`)

> Ein editierbares JSON-/Code-Feld (CodeMirror) mit Syntax-Highlight und Fehleranzeige.

## Überblick

Ein CodeMirror-Editor für JSON: publiziert den eingegebenen **Text** unter dem Referenznamen des Elements — eine Aktion (z. B. ein Konfigurations-`PUT` gegen eine externe API) konsumiert ihn als `${page.elements.<ref>.value}`. Ungültiges JSON wird unter dem Editor angezeigt (der Rohtext wird dennoch publiziert — die Prüfung ist beratend). Für **Formulare** gibt es den passenden `record-form`-Feldtyp `json`, der den Wert beim Absenden in ein Objekt parst.

## Voraussetzungen & Grenzen

- Ohne gesetzten Referenznamen ist der Wert für Aktionen/andere Elemente unerreichbar.
- Der publizierte Wert ist **Text** — die konsumierende Aktion sendet ihn als JSON-String (bzw. bettet ihn in einen `body` ein).
- `autoApply` ist standardmäßig **aus** (JSON-Editoren sind selten Live-Filter); eingeschaltet lädt nur **gültiges** JSON abhängige Elemente neu.
- Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Steht über dem Feld und benennt den erwarteten Inhalt. (Fach: Inhalt, Kernfeld) |
| Standardwert | `config.defaultValue` | JSON | – | – | Anfangsinhalt des Editors; Token erlaubt. (Fach: Inhalt, Kernfeld) |
| Platzhalter | `config.placeholder` | Text | – | – | (Fach: Inhalt) |
| Hilfetext | `config.helpText` | Text | – | – | (Fach: Inhalt, fortgeschritten) |
| Höhe | `config.height` | Text | – | `160px` | z. B. 160px (Fach: Darstellung) |
| Automatisch anwenden | `config.autoApply` | Ja/Nein | – | `false` | Bei gültigem JSON abhängige Elemente neu laden (Standard: aus — der Wert wird meist von einer Aktion gelesen). (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Plugin-Konfiguration (Referenzname `plugin_config`)

```json
{ "type": "json-field", "config": { "label": "Konfiguration (JSON)", "height": "220px" } }
```

Eine Aktion sendet den Wert dann im Body: `{"config": ${page.elements.plugin_config.value}}` an die Ziel-API.

## Verwandte Elemente

- json – schreibgeschützte JSON-Baumansicht
- record-form – Feldtyp `json` zum Bearbeiten eines JSON-Felds im Formular
- sql-editor – Code-Editor für SQL
