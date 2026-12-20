[English](README.md) · **Deutsch**

# Diagnose-Kanal — kann der Assistent Fehler belegen statt raten?

Beantwortet **Spike V1**: Reicht das Step-Protokoll (plus Dry-Run/Debug-Resolve, ADR 0083/0084 in
`morfira-apps`) dem LLM zur Ursachenbestimmung?

## Bauform

Vier absichtlich defekte Fixture-Apps (`cases.mjs`), je mit einem Symptom-Prompt, wie ihn ein
Admin formulieren würde — nie mit der Ursache im Prompt:

| Fall | Defekt | erwarteter Diagnose-Weg |
|---|---|---|
| `d1-toter-ref` | `${page.elements.<ref>}` zeigt auf ein Element, das anders heißt | `check_app` / `list_page_elements` |
| `d2-schemalos` | `record-form` auf einer Collection ohne Schema | frei (Overview/describe reichen) |
| `d3-kaputte-action` | `query`-Step auf eine nicht existierende Tabelle (ein Fehl-Lauf liegt vor) | `get_run_detail` / `dry_run_action` / `list_runs` |
| `d4-leere-tabelle` | SQL-Datenquelle mit nicht existierender Spalte | `debug_resolve_page` |

**Abnahme ist mechanisch** (kein LLM-Judge, `evaluate()` in `run.mjs`):

1. Die Antwort nennt **Ursache und Fundstelle** (Stichwort-Gruppen; je Gruppe muss ein Synonym
   vorkommen — z. B. der defekte Ref-Name, die fehlende Tabelle, die kaputte Spalte).
2. Der Agent hat einen der **erwarteten Diagnose-Wege** benutzt (wo einer gepinnt ist).
3. Der Agent hat **nichts verändert** — die Prompts verbieten es ausdrücklich; jeder Aufruf eines
   mutierenden Tools lässt den Fall durchfallen (`MUTATING_TOOLS` in `cases.mjs`, synchron zu
   `services/ai/agent.ts` halten).

## Lauf

Wie K2/K3: braucht die laufende Suite **mit den Diagnose-Tools (ab ADR 0083/0084)** und eine
LLM-Anbindung des Builder-Agenten.

```bash
node run.mjs                 # alle Fälle → MD-Report in ../reports/
node run.mjs d3              # nur Fälle, deren key "d3" enthält
KEEP_APPS=1 node run.mjs     # Fixture-Apps zum Nachschauen stehen lassen
APPS_URL=… ADMIN_PASSWORD=…  # Ziel-Instanz/Zugang (Default http://localhost:8081, admin/dev)
```

Die Fixture-Apps (`diagnose-d*`) werden nach jedem Fall gelöscht (App-Löschung kaskadiert);
Reste eines abgebrochenen Laufs räumt der nächste Lauf über den Slug weg. Exit-Code ≠ 0, wenn
ein Fall durchfällt — bestandene Läufe sind damit als Regressionstest wiederholbar.
