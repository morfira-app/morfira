# Datumsauswahl (`datepicker`)

> Ein Datums-Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.

## Überblick

Publiziert das gewählte Datum unter dem **Referenznamen** des Elements — Datenquellen anderer Elemente konsumieren es als `${page.elements.<ref>.value}` und laden bei Änderung automatisch neu (Dependency-Graph). `defaultValue` kann ein Token wie `${sys.TODAY}` sein, auch mit Tagen davor oder danach: `${sys.TODAY-7}`.

## Voraussetzungen & Grenzen

- Ohne gesetzten Referenznamen (Eigenschaften-Panel) ist der Wert für andere Elemente unerreichbar.
- Mit `autoApply` (Standard) lädt jede Änderung abhängige Elemente sofort neu; innerhalb eines `form`-Elements erst beim „Anwenden".
- Ein Standardwert mit `${params.<name>}` folgt dem URL-Parameter: Fehlt er, bleibt das Feld leer (statt den Platzhalter zu zeigen); setzt ein Knopf ihn ohne Neuladen neu (z. B. `?vid=${row.id}`), übernimmt das Feld den Wert und lädt Abhängige nach. Andere unaufgelöste Tokens bleiben sichtbar — sie deuten eher auf einen Tippfehler.
- Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm. Ohne Standardwert warten sie, bis ein Datum gewählt ist.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text | – | – | (Fach: Inhalt) |
| Standardwert | `config.defaultValue` | Text/Token | – | – | z. B. ${sys.today} (Fach: Inhalt) |
| Hilfetext | `config.helpText` | Text | – | – | (Fach: Inhalt, fortgeschritten) |
| Pflichtfeld | `config.required` | Ja/Nein | – | `false` | (Fach: Verhalten) |
| Automatisch anwenden | `config.autoApply` | Ja/Nein | – | `true` | (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Stichtag (Referenzname `stichtag`)

```json
{ "type": "datepicker", "config": { "label": "Stichtag", "defaultValue": "${sys.TODAY}" } }
```

Eine SQL-Datenquelle filtert dann mit `WHERE datum <= ${page.elements.stichtag.value}`.

## Verwandte Elemente

- date-range – Von/Bis
- form – Filtergruppe
- dropdown – Auswahlfilter
