# KI-Zusammenfassung (`ai-summary`)

> Fasst angebundene Daten automatisch als Text zusammen — der Dashboard-Kommentar.

## Überblick

Verdichtet die `contextSources` (read-only SQL, identisch zum KI-Chat) zu einer kurzen Zusammenfassung. `prompt` ist der konkrete Auftrag, `systemPrompt` die Rolle; `autoGenerate` (Standard) erzeugt beim Laden, `refreshOnDataChange` zusätzlich bei Filter-Änderungen.

## Voraussetzungen & Grenzen

- Der Auftrag heißt `prompt` (nicht `promptTemplate`); die Daten kommen aus `contextSources`, nicht aus dem Reiter „Daten".
- `refreshOnDataChange` löst je Filter-Änderung einen LLM-Aufruf aus — mit Bedacht aktivieren (Kosten/Latenz).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Überschrift über der Zusammenfassung. (Fach: Inhalt, Kernfeld) |
| System-Prompt | `config.systemPrompt` | Text/Token | – | – | Rolle/Anweisungen für die Zusammenfassung. (Fach: Daten) |
| Auftrag | `config.prompt` | Text/Token | – | – | Konkreter Auftrag an die KI (z. B. "Fasse die heutige Performance zusammen"). (Fach: Daten, Kernfeld) |
| Kontext-Quellen | `config.contextSources` | JSON | – | – | Identisch zum KI-Chat: Array (max. 10) aus sql/external_sql-Quellen. Read-only. (Fach: Daten) |
| Modell | `config.model` | core-model | – | – | Modell/Setup in Morfira Core wählen (leer = Standardmodell). (Fach: Daten, Kernfeld) |
| Bei Datenänderung neu | `config.refreshOnDataChange` | Ja/Nein | – | `false` | Neu generieren, wenn sich Seiten-Werte (Filter) ändern. (Fach: Daten) |
| Max. Tokens | `config.maxTokens` | Zahl | – | `500` | (Fach: Daten, fortgeschritten) |
| Automatisch generieren | `config.autoGenerate` | Ja/Nein | – | `true` | (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Datenkommentar

```json
{ "type": "ai-summary", "config": { "prompt": "Fasse die heutige Performance in 3 Sätzen zusammen.", "contextSources": [ { "type": "sql", "query": "SELECT region, sum(umsatz) AS umsatz FROM verkaeufe GROUP BY region", "label": "Umsatz je Region" } ] } }
```

## Verwandte Elemente

- ai-chat – Dialog
- knowledge – Wissensbasis
- kpi – nackte Zahlen
