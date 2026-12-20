# Zahlenfeld (`number-input`)

> Ein numerisches Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.

## Überblick

Wie das Textfeld, aber für Zahlen: publiziert den Wert unter dem **Referenznamen** (`${page.elements.<ref>.value}`), entprellt (`debounceMs`). `min`/`max`/`step` steuern das native Zahlenfeld.

## Voraussetzungen & Grenzen

- Ohne gesetzten Referenznamen ist der Wert für andere Elemente unerreichbar.
- Der Wert reist als Text-Repräsentation der Zahl — in SQL/Filtern ggf. casten.
- `min`/`max` begrenzen die Eingabe im Feld, erzwingen aber keine serverseitige Validierung.
- Ein Standardwert mit `${params.<name>}` folgt dem URL-Parameter: Fehlt er, bleibt das Feld leer (statt den Platzhalter zu zeigen); setzt ein Knopf ihn ohne Neuladen neu (z. B. `?vid=${row.id}`), übernimmt das Feld den Wert und lädt Abhängige nach. Andere unaufgelöste Tokens bleiben sichtbar — sie deuten eher auf einen Tippfehler.
- Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm. Ein leeres Feld lässt sie warten, bis etwas eingetragen ist.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Steht über dem Feld und benennt, was eingegeben wird. (Fach: Inhalt, Kernfeld) |
| Standardwert | `config.defaultValue` | Text | – | – | Vorbelegung beim Öffnen der Seite. Token erlaubt (z. B. ${params.MENGE}). (Fach: Inhalt, Kernfeld) |
| Platzhalter | `config.placeholder` | Text | – | – | (Fach: Inhalt) |
| Hilfetext | `config.helpText` | Text | – | – | (Fach: Inhalt, fortgeschritten) |
| Minimum | `config.min` | Zahl | – | – | (Fach: Verhalten) |
| Maximum | `config.max` | Zahl | – | – | (Fach: Verhalten) |
| Schrittweite | `config.step` | Zahl | – | – | (Fach: Verhalten) |
| Pflichtfeld | `config.required` | Ja/Nein | – | `false` | Ohne Wert lässt sich das Formular nicht absenden. (Fach: Verhalten, Kernfeld) |
| Automatisch anwenden | `config.autoApply` | Ja/Nein | – | `true` | (Fach: Verhalten) |
| Verzögerung (ms) | `config.debounceMs` | Zahl | – | `400` | (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Mindestbetrag (Referenzname `min_betrag`)

```json
{ "type": "number-input", "config": { "label": "Mindestbetrag", "min": 0, "step": 100 } }
```

Eine Datenquelle filtert dann mit `WHERE betrag >= ${page.elements.min_betrag.value}`.

## Verwandte Elemente

- input – Textfilter
- toggle – Ja/Nein-Filter
- date-range – Von/Bis
