# Wizard (`wizard`)

> Geführtes Mehrschritt-Layout (Stepper) — Schritte aus Kind-Elementen mit Weiter/Zurück.

## Überblick

Ein Stepper-Container: jeder Schritt hält eine Liste von Kind-Element-IDs (wie `tabs`/`container`); gezeigt wird nur der aktive Schritt, oben ein nummerierter Fortschritt. Reiner **Navigations**-Container — die Eingabe-Elemente publizieren wie üblich nach `page.elements`, der letzte Schritt enthält das Submit-Element (Button/`record-form`), das sie liest. Für geführtes Anlegen komplexer Ressourcen (z. B. Setup-Rezepte).

## Voraussetzungen & Grenzen

- Nebeneinander: `slotSpan` (1–12, Zwölftel der Fachbreite) **am Kind** setzen, z. B. ISBN 8 + Knopf 4, Autor 6 + Verlag 4 + Jahr 2. Ohne `slotSpan` steht jedes Kind voll breit in seiner Zeile; in einem schmalen Fach rücken die Kinder von selbst untereinander (ADR 0370).
- Kein eigener Submit — das Absende-Element (Button/record-form) liegt im letzten Schritt.
- `children` sind Element-IDs (wie beim `tabs`/`container`); nur der aktive Schritt mountet.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Optionale Kopfzeile (Token erlaubt). (Fach: Inhalt) |
| Schritte | `config.steps` | JSON | – | – | Schritte mit ihren Elementen. Im Editor über die Karten pflegen oder Elemente auf der Leinwand in einen Schritt ziehen. Gespeichert als [{"label":"Identität","children":[3,4]}] — children sind Element-IDs, in Anzeigereihenfolge. (Fach: Inhalt) |

## Beispiele

### Beispiel 1: Zwei-Schritt-Wizard

```json
{ "type": "wizard", "config": { "title": "Anlegen", "steps": [ { "label": "Identität", "children": [3, 4] }, { "label": "Abschluss", "children": [5] } ] } }
```

## Verwandte Elemente

- tabs – Reiter-Layout
- container – Element-Gruppe
- record-form – Formular
