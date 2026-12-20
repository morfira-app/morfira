# KI-Chat (`ai-chat`)

> Ein Chat-Fenster mit dem konfigurierten LLM — optional mit App-Daten als Kontext.

## Überblick

Eingebetteter Chat (tool-loser Streaming-Pfad). `systemPrompt` gibt Rolle/Anweisungen (token-fähig); `contextSources` reicht bis zu 10 read-only SQL-Ergebnisse als Gesprächskontext mit (`[{ type: "sql" | "external_sql", query, label?, connectorId? }]`); `model` wählt Modell/Setup aus Morfira Core (leer = Standardmodell).

## Voraussetzungen & Grenzen

- Setzt eine konfigurierte KI der Instanz voraus (LLM-Provider/Modell bzw. Core-Setup).
- `contextSources`-Queries sind read-only und laufen bei jedem Gespräch — klein halten (Aggregatwerte statt Rohtabellen).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| KI-Anzeigename | `config.apiLabel` | Text | – | – | Name, unter dem der Assistent im Verlauf auftritt. (Fach: Inhalt, Kernfeld) |
| Platzhalter | `config.placeholder` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Leertext | `config.emptyText` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| System-Prompt | `config.systemPrompt` | Text/Token | – | – | Rolle/Anweisungen für die KI. Tokens ${…} werden aufgelöst. (Fach: Daten, Kernfeld) |
| Kontext-Quellen | `config.contextSources` | JSON | – | – | Array (max. 10): [{"type":"sql","query":"SELECT …","label":"KPIs"}]. type: sql \| external_sql (mit connectorId). Read-only. (Fach: Daten) |
| Modell | `config.model` | core-model | – | – | Modell/Setup in Morfira Core wählen (leer = Standardmodell). (Fach: Daten, Kernfeld) |
| Temperatur | `config.temperature` | Zahl | – | `0.7` | Kreativität 0–2. (Fach: Daten, fortgeschritten) |
| Max. Tokens | `config.maxTokens` | Zahl | – | – | (Fach: Daten, fortgeschritten) |
| Max. Höhe | `config.maxHeight` | Text | – | `500px` | (Fach: Darstellung, fortgeschritten) |
| Ernten über Aktion | `config.harvestActionId` | Zahl | – | – | Aktion, die aus der letzten Antwort einen Notiz-Entwurf macht (Cores /api/v1/notes/harvest). Leer = kein Knopf. (Fach: Verhalten, fortgeschritten) |
| Fundstelle verlinken auf | `config.sourceLinkPrefix` | Text | – | – | Adresse, an die die Notiz-Kennung angehängt wird. Tokens erlaubt — ${app.APP_SLUG} ist das Kürzel dieser App. Leer = Fundstellen werden genannt, aber nicht verlinkt. (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Assistent mit Datenkontext

```json
{ "type": "ai-chat", "config": { "systemPrompt": "Du hilfst bei Rechnungsfragen.", "contextSources": [ { "type": "sql", "query": "SELECT status, count(*) AS anzahl FROM rechnungen GROUP BY status", "label": "Rechnungsstatus" } ] } }
```

## Verwandte Elemente

- ai-summary – Zusammenfassung
- knowledge – Wissens-Frage
