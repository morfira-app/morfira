# Mehrfachauswahl (`multiselect`)

> Eine Mehrfachauswahl; die gewählten Werte filtern Datenquellen (IN-Liste).

## Überblick

Wie `dropdown`, aber mehrere Werte: Die Auswahl-Liste wird unter dem **Referenznamen** publiziert (`${page.elements.<ref>.value}`) und eignet sich in SQL-Datenquellen für `IN (…)`-Filter (Werte werden als Parameter gebunden).

## Voraussetzungen & Grenzen

- Ohne gesetzten Referenznamen ist die Auswahl für andere Elemente unerreichbar.
- Optionen wie beim `dropdown`: statisch (`value`/`label`-Paare) oder dynamisch aus der Datenquelle (Spalten `value`/`label`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text | – | – | (Fach: Inhalt) |
| Hilfetext | `config.helpText` | Text | – | – | (Fach: Inhalt, fortgeschritten) |
| Statische Optionen | `config.staticData` | JSON | – | – | Array: [{"value":"x","label":"X"}] (Fach: Daten) |
| Sichtbare Einträge | `config.size` | Zahl | – | `5` | (Fach: Darstellung) |
| Automatisch anwenden | `config.autoApply` | Ja/Nein | – | `true` | (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Mehrere Regionen

```json
{ "type": "multiselect", "config": { "label": "Regionen" } }
```

Konsum in einer SQL-Datenquelle: `WHERE region IN (${page.elements.regionen.value})`.

## Verwandte Elemente

- dropdown – Einfachauswahl
- transfer-list – große Auswahlmengen
