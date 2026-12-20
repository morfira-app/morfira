# Datensatz zuordnen (`set_subject`)

> Bindet den Lauf an einen Datensatz — „Angebot A-17“.

## Überblick

Danach zeigen „Meine Aufgaben“, das Protokoll und eine Status-Matrix mit Datensatz-Filter, zu welchem Datensatz der Lauf gehört. Für Läufe, die ein Ereignis oder ein Zeitplan startet; ein Knopf (`workflow-trigger` mit `subjectCollection`/`subjectKey`) setzt den Bezug beim Start selbst.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | Zahl | ja | – | App, der die Tabelle gehört. |
| `collection` | `collection` | string | ja | – | Tabelle des Datensatzes. |
| `recordKey` | `recordKey` | string | ja | – | Schlüssel des Datensatzes (token-aufgelöst). Leer nach dem Auflösen ⇒ der Schritt scheitert. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Eingegangenes Angebot zuordnen

```json
{ "type": "set_subject", "targetAppId": 3, "collection": "angebote", "recordKey": "${vars.record_key}" }
```

## Verwandte Elemente

- user_interaction – Aufgabe
- approval – Freigabe
