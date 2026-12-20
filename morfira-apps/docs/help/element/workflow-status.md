# Workflow-Status (`workflow-status`)

> Eine Run×Step-Matrix eines Workflows mit Absprung auf die Interaktionsseite.

## Überblick

Zeigt je Zeile einen Workflow-Lauf, je Spalte einen (gewählten) Step mit farbigem Status. `workflowSource` bündelt Workflow, Step-Auswahl und Interaktionsseite: `{ workflowId, steps?, interactionPageSlug? }`. Wartet ein Lauf an einem Step, der dem aktuellen Nutzer zugewiesen ist, wird die Zelle zum Absprung (`?runId=…`). Ein entschiedener Wartepunkt zeigt die **Entscheidung** statt „Erledigt“ — „Freigegeben“, „Zurückgegeben“ (Aufgabe), „Abgelehnt“ (Freigabe) oder „Frist abgelaufen“ —, und ein erfolgreich beendeter Lauf trägt seine jüngste Entscheidung als Ergebnis.

## Voraussetzungen & Grenzen

- Konfiguration über `workflowSource` (ein Top-Level-`workflowId` wird nur noch als Alt-Fallback gelesen).
- `autoRefresh` lädt alle 15 s neu — nur für Seiten mit laufenden/wartenden Runs aktivieren.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | (Fach: Inhalt) |
| Workflow & Steps | `config.workflowSource` | workflow-source | – | – | Workflow wählen, anzuzeigende Steps und die Interaktionsseite festlegen. (Fach: Daten) |
| Nur Läufe zu Datensatz: Tabelle | `config.subjectCollection` | Text | – | – | Zeigt nur Läufe, die an einen Datensatz dieser Tabelle gebunden sind — zusammen mit dem Schlüssel. (Fach: Daten, fortgeschritten) |
| Nur Läufe zu Datensatz: Schlüssel | `config.subjectKey` | Text/Token | – | – | Schlüssel, z. B. ${params.id} — auf einer Datensatz-Seite die Läufe dieses Datensatzes. (Fach: Daten, fortgeschritten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Max. Läufe | `config.maxEntries` | Zahl | – | `10` | (Fach: Ordnung) |
| Automatisch aktualisieren | `config.autoRefresh` | Ja/Nein | – | `false` | Alle 15 s neu laden (für wartende/laufende Runs). (Fach: Verhalten) |
| Protokoll je Lauf | `config.showProtocol` | Ja/Nein | – | `true` | Je Lauf aufklappbar: die Protokollzeilen der Schritte, Entscheidungen mit Begründung und die geänderten Datensätze. (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Laufübersicht mit Absprung

```json
{ "type": "workflow-status", "config": { "workflowSource": { "workflowId": 5, "steps": ["Prüfung", "Freigabe"], "interactionPageSlug": "freigabe" }, "autoRefresh": true } }
```

## Verwandte Elemente

- workflow-trigger – starten
- approval-inbox – Freigaben
- workflow-interaction – Interaktion
