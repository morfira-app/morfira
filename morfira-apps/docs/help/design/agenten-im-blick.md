# Agenten im Blick (`agenten-im-blick`)

> Was die Agenten des Core getan haben, wie oft ein Mensch eingreifen musste und was es kostet: zwei Datenquellen liefern Läufe und Kennzahlen als Zeilen, die jedes Element zeigt — Kennzahl, Diagramm, Tabelle, Zeitachse.

## Überblick

Ein Agent, der allein arbeitet, braucht eine Stelle, an der sein Verantwortlicher sieht, was er tut. Dafür gibt es zwei Datenquellen. Beide lesen beim Core, beide liefern gewöhnliche Zeilen, und jedes Element kann sie zeigen.

**`agent-runs` — Läufe.** Eine Zeile je Lauf, die neuesten zuerst: `agent`, `started_at`, `status` (`ok`, `error`, `cancelled`), `trigger` (was ihn startete), `finish_reason`, `output_valid`, `tool_calls`, `approvals`, `approvals_pending`, `question`, `answer`, `tokens`, `duration_ms`, `cost`, `currency`, `responsible`, `started_by`, `path`. Eingrenzen mit `agent`, `days` (Vorgabe 30), `runStatus`, `limit` (Vorgabe 50, höchstens 200) und `offset`.

**`agent-metrics` — Kennzahlen.** `metricsView` bestimmt, was eine Zeile ist:

- `agents` (Vorgabe): eine Zeile je Agent — `runs`, `ok`, `errors`, `cancelled`, `error_rate`, `tokens`, `cost`, `cost_per_run`, `avg_duration_ms`, `without_tools_rate`, `output_valid_rate`, `approvals`, `approvals_pending`, `rule_share`, `avg_decision_seconds`, `intervention_rate`, `budget_used`, `state`, `last_run_at`, `last_run_status`, `next_run_at`.
- `totals`: **eine** Zeile mit den Summen — die Quelle für Kennzahl-Kacheln.
- `timeline`: eine Zeile je Tag (`day`, `runs`, `errors`, `cancelled`, `tokens`) — für ein Diagramm.
- `tools`: eine Zeile je Agent und Werkzeug (`calls`, `errors`, `error_rate`, `avg_duration_ms`).

**Umfang.** `agentScope: "app"` (Vorgabe) meint die Agenten der App, zu der die Seite gehört; `"all"` alle Agenten, die die Person sieht. `agent` nimmt einen Namen oder einen Token (`${page.elements.liste.value.agent}`) — so zeigt eine Tabelle der Agenten daneben die Läufe des gewählten.

**Wer was sieht, entscheidet der Server bei jedem Aufruf**, nicht die Quelle. Läufe sieht, wer sie gestartet hat, wer den Agenten verantwortet und wer seine App verwaltet. Kennzahlen sieht, wer verantwortet oder verwaltet. Frage und Antwort eines Laufs liest nur, wer ihn gestartet hat oder verantwortet; der Verwalter der App sieht, dass der Lauf stattfand. Einen persönlichen Agenten sieht nur seine Person. Dieselbe Seite zeigt darum jedem etwas anderes — und wer nichts sehen darf, bekommt keine Zeile, auch keine mit Nullen.

**Welche Zahl was sagt.** `status` sagt, ob ein Lauf abgestürzt ist, nicht ob er taugte. Die ehrlicheren Zahlen sind: `intervention_rate` (wie oft ein Mensch abbrechen oder ablehnen musste), `without_tools_rate` (Läufe, die geantwortet haben, ohne nachzusehen — bei einem Agenten mit Datenwerkzeugen ein Warnzeichen), `output_valid_rate` (traf die Antwort das Ausgabe-Schema), `avg_decision_seconds` (wie lange Freigaben auf einen Menschen warten) und `rule_share` (wie viel der Agent schon nach Regeln selbst darf).

## Voraussetzungen & Grenzen

- Kennzahlen gibt es je Agent, nie je Person: Keine Zeile von `agent-metrics` nennt, wer einen Lauf gestartet hat. `started_by` steht nur am einzelnen Lauf, als Nachweis.
- `cost` ist leer, wenn kein Preis bekannt ist (lokales Modell ohne Preis, persönlicher Agent) — leer heißt unbekannt, nicht kostenlos. Für eine Kachel darum `cost_unknown` der Summe dazuschreiben.
- Läufe von vor der Einführung der Kennzahlen kennen `tool_calls`, `finish_reason` und `output_valid` nicht; die Quoten rechnen nur über Läufe, bei denen der Wert bekannt ist.
- Ohne Verbindung zum Core sind beide Quellen leer, nicht fehlerhaft.
- Bauen und Ändern eines Agenten bleibt im Element `agent-workspace`, Entscheiden über Freigaben in der Aufsicht — diese Quellen zeigen nur.
- Für die Agenten als Kacheln mit Pausieren und Abbrechen gibt es das Element `agent-overview`; die fertige Seite legt „Agenten-Cockpit“ unter „Seiten verwalten“ an.

## Beispiele

### Beispiel 1: Rezept: eine Seite „Agenten“ für den Verantwortlichen

```jsonc
// Oben vier Kacheln aus EINER Zeile (metricsView "totals"):
{ "element_type": "kpi", "config": { "label": "Läufe (30 Tage)", "valueColumn": "runs",
    "subtitle": "${row.errors} fehlgeschlagen · ${row.cancelled} abgebrochen" },
  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }
{ "element_type": "kpi", "config": { "label": "Warten auf Freigabe", "valueColumn": "approvals_pending",
    "thresholds": [{ "value": 0, "tone": "gut" }, { "value": 1, "tone": "warnung" }] },
  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }
{ "element_type": "kpi", "config": { "label": "Eingriffe", "valueColumn": "intervention_rate",
    "formatter": { "type": "percent" }, "subtitle": "abgebrochen oder Freigabe abgelehnt" },
  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }
{ "element_type": "kpi", "config": { "label": "Kosten", "valueColumn": "cost",
    "formatter": { "type": "money" }, "subtitle": "${row.cost_unknown} Agenten ohne Preis" },
  "data_source": { "type": "agent-metrics", "metricsView": "totals" } }

// Darunter die Agenten (ref_name "liste") und ein Diagramm über die Tage:
{ "element_type": "table", "ref_name": "liste",
  "data_source": { "type": "agent-metrics" } }   // Spalten: agent, state, runs, error_rate, next_run_at …
{ "element_type": "chart",
  "data_source": { "type": "agent-metrics", "metricsView": "timeline" } }   // day → runs, errors

// Die Läufe des in der Tabelle gewählten Agenten:
{ "element_type": "table",
  "data_source": { "type": "agent-runs", "agent": "${page.elements.liste.value.agent}", "days": 14 } }
```

## Verwandte Elemente

- element/agent-overview
- element/agent
- element/agent-workspace
- element/kpi
- element/table
