# Status (`status`)

> Bildet einen Wert über `mappings` auf eine farbige Statusanzeige (Ampel/Badge) ab.

## Überblick

Übersetzt den Rohwert aus `valueColumn` (erste Datenzeile) per `mappings` (`[{ value, label, tone }]`) in einen Zustand mit Punkt; ohne Treffer greifen `defaultLabel` und `defaultTone` (bzw. `defaultColor`). **In der aktuellen Optik (Optik-Generation 2)** steht der Zustand auf einer Abschnittskarte („Als Karte zeigen“), und `tone` (`neutral`, `gut`, `warnung`, `kritisch`, `info`) gibt dem Punkt die Farbe des Tons — ein bunter Ton trägt dazu sein Zeichen und einen Vorlese-Text, die Bedeutung hängt nie allein an der Farbe. `color` (Hexwert) ist die ältere Form: Sie wirkt in jeder Optik und gewinnt, wenn kein Ton gesetzt ist.

## Voraussetzungen & Grenzen

- Der Vergleich läuft über den exakten Rohwert — Groß-/Kleinschreibung zählt.
- Bevorzugt `tone` statt `color` — der Ton folgt hell und dunkel der App; eine Farbe nur als Hexwert (z. B. `#22c55e`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | (Fach: Inhalt) |
| Wertespalte | `config.valueColumn` | Text | – | `value` | z. B. value (Fach: Daten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Zuordnungen | `config.mappings` | JSON | – | – | Array: [{"value":"ok","label":"Läuft","tone":"gut"},{"value":"fehler","label":"Gestört","tone":"kritisch"}]. Je Zuordnung »tone« (neutral, gut, warnung, kritisch, info) — in der aktuellen Optik (Optik-Generation 2) Punkt in der Tonfarbe, Zeichen und Vorlese-Text; »color« (Hexwert) ist die ältere Form und gewinnt, wenn kein Ton gesetzt ist. (Fach: Darstellung) |
| Standard-Text | `config.defaultLabel` | Text | – | – | (Fach: Darstellung, fortgeschritten) |
| Standard-Farbe | `config.defaultColor` | Farbe | – | – | (Fach: Darstellung, fortgeschritten) |
| Standard-Ton | `config.defaultTone` | Auswahl | – | – | Ton, wenn keine Zuordnung greift. Ohne Angabe neutral (oder die Standard-Farbe, wenn sie gesetzt ist). Sichtbar in der aktuellen Optik (Optik-Generation 2). Optionen: `neutral`, `gut`, `warnung`, `kritisch`, `info` (Fach: Darstellung, fortgeschritten) |

## Beispiele

### Beispiel 1: Zahlungsstatus

```json
{ "type": "status", "config": { "valueColumn": "status", "mappings": [ { "value": "offen", "label": "Offen", "tone": "warnung" }, { "value": "bezahlt", "label": "Bezahlt", "tone": "gut" } ], "defaultLabel": "Unbekannt" } }
```

## Verwandte Elemente

- gauge – Skala
- table – Statusspalte (badge-Formatter)
