# Zeitleiste (`timeline`)

> Stellt Ereignisse chronologisch auf einer Zeitachse dar.

## Überblick

Zeigt datierte Einträge als Verlauf: `dateColumn` (Pflichtangabe für sinnvolle Anzeige), `titleColumn` (Standard `title`), optional `descriptionColumn` und `colorColumn` (je Eintrag ein Ton-Name wie `kritisch` oder eine CSS-Farbe) — gut für Historien/Aktivitäten. **In der aktuellen Optik (Optik-Generation 2)** steht der Verlauf auf einer Abschnittskarte („Als Karte zeigen“), Punkte ohne Farbe tragen die Akzentfarbe der App (in der bisherigen Optik blau), Ton-Namen die Farbe des Tons.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Datumsspalte | `config.dateColumn` | Text | – | – | z. B. created_at (Fach: Daten) |
| Titelspalte | `config.titleColumn` | Text | – | `title` | z. B. title (Fach: Daten) |
| Beschreibungsspalte | `config.descriptionColumn` | Text | – | – | (Fach: Daten, fortgeschritten) |
| Farbspalte | `config.colorColumn` | Text | – | – | Spalte mit einer Farbe je Eintrag: ein Ton-Name (kritisch, warnung, gut, info, neutral) oder eine CSS-Farbe. Ohne Angabe ist der Punkt in der aktuellen Optik (Optik-Generation 2) in der Akzentfarbe der App, in der bisherigen blau. (Fach: Daten, fortgeschritten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Vorgangshistorie

```json
{ "type": "timeline", "config": { "dateColumn": "datum", "titleColumn": "ereignis", "descriptionColumn": "notiz" } }
```

## Verwandte Elemente

- record-history – Datensatz-Verlauf
- calendar – Kalenderansicht
