# Swimlane (`swimlane`)

> Ein Kanban-Board mit zusätzlicher Zeilenachse (Lane je Kategorie).

## Überblick

Erweitert das Kanban um eine zweite Dimension: `stageColumn` (Standard `stage`) bildet die Spalten, `laneColumn` (Standard `lane`) die Zeilen — z. B. Status × Team. `stages` fixiert die Spalten-Reihenfolge.

## Voraussetzungen & Grenzen

- Die Achsen heißen `laneColumn`/`stageColumn` (nicht `laneField`/`groupField`).
- Wie `kanban` eine reine Ansicht — kein Drag & Drop.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Lane-Spalte | `config.laneColumn` | Text | – | `lane` | z. B. lane (Fach: Daten) |
| Stufen-Spalte | `config.stageColumn` | Text | – | `stage` | z. B. stage (Fach: Daten) |
| Titelspalte | `config.titleColumn` | Text | – | `title` | z. B. title (Fach: Daten) |
| Farbspalte | `config.colorColumn` | Text | – | – | (Fach: Daten, fortgeschritten) |
| Reihenfolge der Stufen | `config.stages` | JSON | – | – | Array von Stage-Werten. Leer = aus Daten. (Fach: Ordnung, fortgeschritten) |

## Beispiele

### Beispiel 1: Board je Team

```json
{ "type": "swimlane", "config": { "laneColumn": "team", "stageColumn": "status", "titleColumn": "titel", "stages": ["Offen", "In Arbeit", "Fertig"] } }
```

## Verwandte Elemente

- kanban – ohne Lanes
- pivot-table – Matrix
