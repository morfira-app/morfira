# Umschalter (`toggle`)

> Ein Ja/Nein-Schalter, dessen Wert andere Elemente über den Referenznamen filtert.

## Überblick

Publiziert je nach Zustand `onValue` bzw. `offValue` unter dem **Referenznamen** des Elements — Datenquellen anderer Elemente konsumieren den Wert als `${page.elements.<ref>.value}` und laden bei Änderung sofort neu (Dependency-Graph). Mit leerem `offValue` (Standard) bedeutet „aus" **kein Filter**.

## Voraussetzungen & Grenzen

- Ohne gesetzten Referenznamen ist der Wert für andere Elemente unerreichbar.
- `onValue`/`offValue` reisen als Text — z. B. `"true"`/`""` oder `"active"`/`"all"`, passend zur Ziel-API/Query.
- Innerhalb eines `form`-Elements wirkt die Änderung erst beim „Anwenden".
- Der Anfangszustand wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit `onValue` bzw. `offValue` — außer der Wert ist leer, dann warten sie bis zum ersten Umschalten.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Steht neben dem Schalter und benennt, was er umlegt. (Fach: Inhalt, Kernfeld) |
| Standardmäßig an | `config.defaultOn` | Ja/Nein | – | `false` | (Fach: Inhalt) |
| Hilfetext | `config.helpText` | Text | – | – | (Fach: Inhalt, fortgeschritten) |
| Wert (an) | `config.onValue` | Text | – | `true` | Publizierter Wert, wenn eingeschaltet. (Fach: Daten, Kernfeld) |
| Wert (aus) | `config.offValue` | Text | – | – | Publizierter Wert, wenn ausgeschaltet — leer = kein Filter. (Fach: Daten, Kernfeld) |
| Automatisch anwenden | `config.autoApply` | Ja/Nein | – | `true` | (Fach: Verhalten) |

## Beispiele

### Beispiel 1: „Nur aktive" (Referenzname `nur_aktiv`)

```json
{ "type": "toggle", "config": { "label": "Nur aktive", "onValue": "true", "offValue": "" } }
```

Eine API-Datenquelle hängt den Wert an: `?active=${page.elements.nur_aktiv.value}` — leer lässt den Filter weg.

## Verwandte Elemente

- dropdown – Auswahlfilter
- input – Textfilter
- status – Zustandsanzeige
