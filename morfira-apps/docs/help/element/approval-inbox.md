# Freigabe-Inbox (`approval-inbox`)

> Zeigt offene Genehmigungen (approval-Steps) und erlaubt Zustimmen/Ablehnen.

## Überblick

Die Inbox für den Workflow-`approval`-Step: Berechtigte sehen ihre offenen Entscheidungen und geben frei oder lehnen ab — der Lauf setzt entsprechend fort. `confirm` (Standard an) fragt vor der Entscheidung zurück.

## Voraussetzungen & Grenzen

- Zeigt die wartenden Genehmigungen der App: sichtbar ab RBAC-Rolle `viewer`, die Entscheidung selbst erfordert `editor`.
- Nur `approval`-Wartepunkte, und davon nur die, über die der Betrachter entscheiden darf: ohne `assignTo` alle, sonst nur die ihm, einer seiner Gruppen oder einer Fachrolle der App zugewiesenen. Interaktionen (`user_interaction`) erscheinen hier nicht — sie brauchen ihre Seite mit dem Element `workflow-interaction`.
- Je Freigabe ein Feld für die Begründung; verlangt der Schritt sie (`requireComment`), erzwingt der Server sie.
- Ohne eigene Datenquelle/Konfiguration einsatzbereit — das Element zieht seine Einträge selbst.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | (Fach: Inhalt) |
| Leertext | `config.emptyText` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Max. Einträge | `config.maxEntries` | Zahl | – | `10` | (Fach: Ordnung) |
| Vor der Entscheidung bestätigen | `config.confirm` | Ja/Nein | – | `true` | (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Meine Freigaben

```json
{ "type": "approval-inbox", "config": { "title": "Meine Freigaben", "maxEntries": 10 } }
```

## Verwandte Elemente

- workflow-status – Lauf-Stand
- workflow-interaction – Datenerfassung
