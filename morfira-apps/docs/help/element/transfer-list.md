# Übertragungsliste (`transfer-list`)

> Zwei Listen zum Hin- und Herschieben von Elementen (Auswahl großer Mengen).

## Überblick

Für umfangreiche Mehrfachauswahlen: links die verfügbaren, rechts die gewählten Einträge. Die gewählten Werte werden als Liste unter dem **Referenznamen** publiziert (`${page.elements.<ref>.value}`). Optionen statisch (`staticData`) oder aus der Datenquelle (Spalten `value`/`label`).

## Voraussetzungen & Grenzen

- `defaultSelected` ist ein Array von Werten und muss zu den Options-`value`s passen.
- Eine nicht leere Vorauswahl wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihr.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Überschrift über beiden Listen. (Fach: Inhalt, Kernfeld) |
| Vorausgewählt | `config.defaultSelected` | JSON | – | – | Array von Werten, z.B. ["a","b"]. (Fach: Inhalt, fortgeschritten) |
| Titel 'Verfügbar' | `config.availableTitle` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Titel 'Ausgewählt' | `config.selectedTitle` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Hilfetext | `config.helpText` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Statische Optionen | `config.staticData` | JSON | – | – | Array: [{"value":"a","label":"A"}]. Leer = aus SQL-Datenquelle (value/label). (Fach: Daten, Kernfeld) |

## Beispiele

### Beispiel 1: Empfänger wählen

```json
{ "type": "transfer-list", "config": { "label": "Empfänger", "staticData": [ { "value": "a@b.c", "label": "Anna" }, { "value": "b@b.c", "label": "Ben" } ], "defaultSelected": ["a@b.c"] } }
```

## Verwandte Elemente

- multiselect – kompakte Mehrfachauswahl
