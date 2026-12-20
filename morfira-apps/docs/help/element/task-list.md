# Meine Aufgaben (`task-list`)

> Die Freigaben und Aufgaben, die auf den Betrachter warten — über alle Workflows der App, mit Absprung auf die Seite des Schritts.

## Überblick

Listet wartende `approval`- und `user_interaction`-Schritte, die dem Betrachter zugewiesen sind: an ihn, an eine seiner Gruppen oder an eine Fachrolle der App gleichen Namens — dazu Schritte ohne Zuweisung. Ein Klick öffnet die Seite des Schritts (`pageSlug` am Schritt, sonst `pageSlug` bzw. `approvalPageSlug` des Elements) mit `?runId=`. Je Eintrag ist das Protokoll des Laufs aufklappbar: Protokollzeilen der Schritte, Entscheidungen mit Begründung, geänderte Datensätze.

## Voraussetzungen & Grenzen

- Ohne `workflowIds` zeigt die Liste alle Workflows, die die App einbindet (über `workflow-trigger`, `workflow-status` oder diese Liste). Mit `workflowIds` bindet sie diese Workflows selbst ein — auch solche, die ein Ereignis oder ein Zeitplan startet.
- Sichtbar ab RBAC-Rolle `viewer`; bearbeitet wird auf der Zielseite.
- Das Protokoll zeigt nie Rohausgaben oder Variablen eines Laufs — die sieht nur der Admin im Monitoring.
- Je Eintrag: Datensatz des Laufs (wenn gebunden), Frist (rot, wenn überfällig) und wer eine Gruppenaufgabe gerade bearbeitet.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Leer = „Meine Aufgaben“. (Fach: Inhalt) |
| Leertext | `config.emptyText` | Text/Token | – | – | Angezeigt, wenn nichts auf dich wartet. (Fach: Inhalt, fortgeschritten) |
| Workflows | `config.workflowIds` | JSON | – | – | Kennungen der Workflows, deren Aufgaben erscheinen — z. B. [12, 15]. Leer = alle Workflows, die diese App einbindet. (Fach: Daten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Max. Einträge | `config.maxEntries` | Zahl | – | `20` | (Fach: Ordnung) |
| Seite für Aufgaben | `config.pageSlug` | Text | – | – | Seite mit dem Element „User-Interaktion“, falls der Schritt selbst keine nennt. Geöffnet mit ?runId=. (Fach: Verhalten) |
| Seite für Freigaben | `config.approvalPageSlug` | Text | – | – | Seite mit der Freigabe-Inbox für Freigaben, deren Schritt keine Seite nennt. Leer = der Eintrag zeigt die Freigabe ohne Absprung. (Fach: Verhalten) |
| Protokoll je Aufgabe | `config.showProtocol` | Ja/Nein | – | `true` | Unter jeder Aufgabe aufklappbar, was der Lauf bisher getan hat. (Fach: Verhalten) |
| Automatisch aktualisieren | `config.autoRefresh` | Ja/Nein | – | `true` | Alle 30 s neu laden — neue Aufgaben erscheinen ohne Neuladen der Seite. (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Startseite eines Meisters

```json
{ "type": "task-list", "config": { "title": "Meine Aufgaben", "pageSlug": "aufgabe", "approvalPageSlug": "freigaben" } }
```

## Verwandte Elemente

- workflow-interaction – Seite einer Aufgabe
- approval-inbox – Freigaben entscheiden
- workflow-status – alle Läufe eines Workflows
