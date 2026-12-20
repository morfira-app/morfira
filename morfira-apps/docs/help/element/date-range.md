# Datumsbereich (`date-range`)

> Ein Von/Bis-Datumsfilter, der beide Grenzen über den Referenznamen publiziert.

## Überblick

Wählt einen Zeitraum und publiziert ihn unter dem **Referenznamen** — Konsum als `${page.elements.<ref>.from}` und `${page.elements.<ref>.to}`. `defaultFrom`/`defaultTo` sind token-fähig (`${sys.TODAY}`); mit `autoApply` (Standard) wirken Änderungen sofort.

## Voraussetzungen & Grenzen

- Konsumiert wird über `.from`/`.to` (nicht `.value`); ohne Referenznamen ist der Zeitraum unerreichbar.
- `defaultFrom`/`defaultTo` wirken schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihnen. Sind beide leer, warten sie, bis ein Zeitraum gewählt ist.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Steht über der Zeitraum-Auswahl. (Fach: Inhalt, Kernfeld) |
| Standard von | `config.defaultFrom` | Text/Token | – | – | z. B. ${sys.TODAY} (Fach: Inhalt, fortgeschritten) |
| Standard bis | `config.defaultTo` | Text/Token | – | – | z. B. ${sys.TODAY} (Fach: Inhalt, fortgeschritten) |
| Hilfetext | `config.helpText` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Pflichtfeld | `config.required` | Ja/Nein | – | `false` | Ohne gewählten Zeitraum lässt sich das Formular nicht absenden. (Fach: Verhalten, Kernfeld) |
| Automatisch anwenden | `config.autoApply` | Ja/Nein | – | `true` | Lädt abhängige Elemente sofort neu (außerhalb eines Formulars). (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Zeitraumfilter (Referenzname `zeitraum`)

```json
{ "type": "date-range", "config": { "label": "Zeitraum", "defaultFrom": "${sys.TODAY}", "defaultTo": "${sys.TODAY}" } }
```

SQL-Datenquelle: `WHERE datum BETWEEN ${page.elements.zeitraum.from} AND ${page.elements.zeitraum.to}`.

## Verwandte Elemente

- datepicker – Einzeldatum
- form – Filtergruppe
