# Kanban (`kanban`)

> Ein Spalten-Board, das Datensätze nach einem Status-Feld in Spalten gruppiert (Ansicht).

## Überblick

Stellt Zeilen als Karten in Status-Spalten dar: `groupColumn` (Standard `status`) bestimmt die Spalte, `titleColumn` den Kartentitel; `columns` fixiert die Spalten-Reihenfolge (leer = aus den Daten).

## Voraussetzungen & Grenzen

- **Reine Ansicht:** Karten lassen sich nicht per Drag & Drop verschieben — Statuswechsel laufen über Aktionen (z. B. Buttons/Tabelle), das Board zeigt das Ergebnis.
- Das Gruppierungsfeld heißt `groupColumn` (nicht `groupField`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Gruppierungs-Spalte | `config.groupColumn` | Text | – | `status` | z. B. status (Fach: Daten) |
| Titelspalte | `config.titleColumn` | Text | – | `title` | z. B. title (Fach: Daten) |
| Beschreibungsspalte | `config.descriptionColumn` | Text | – | – | (Fach: Daten, fortgeschritten) |
| Farbspalte | `config.colorColumn` | Text | – | – | (Fach: Daten, fortgeschritten) |
| Spalten-Reihenfolge | `config.columns` | JSON | – | – | Array von Spaltenwerten, z.B. ["Offen","In Arbeit","Fertig"]. Leer = aus Daten. (Fach: Ordnung, fortgeschritten) |

## Beispiele

### Beispiel 1: Aufgabenboard

```json
{ "type": "kanban", "config": { "groupColumn": "status", "titleColumn": "titel", "columns": ["Offen", "In Arbeit", "Fertig"] } }
```

## Verwandte Elemente

- swimlane – zusätzliche Zeilenachse
- table – Liste
- tree – Hierarchie
