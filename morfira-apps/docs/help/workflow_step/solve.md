# Optimierung (`solve`)

> Löst ein gespeichertes Optimierungsmodell und liefert die beste gefundene Zuteilung als Zeilen (ADR 0147/0148).

## Überblick

Der Schritt rechnet, **was das Beste ist** — zwischen `aggregate` („was war?") und `ai_generate` („was meint ein Modell?"). Die Struktur des Modells (Variablen, Restriktionen, Ziel) steht in `Bausteine → Optimierungsmodelle`; hier kommen nur die **Werte** dazu. Deshalb kann eine KI die Werte liefern, ohne zu bestimmen, was gerechnet wird. `${vars.resultKey}` erhält `{ rows, metrics, explanation }` — die Zeilen zuerst, damit `transform`, `upsert_record` oder eine Tabelle direkt anschließen.

## Voraussetzungen & Grenzen

- Das Modell muss in der Ziel-App vorhanden **und aktiv** sein; sonst scheitert der Schritt deterministisch.
- Nur `greedy`, `assignment` und `local_search` rechnen heute. `milp`, `cp_sat` und `min_cost_flow` sind geplant — der Schritt sagt beim Lauf, was zur Verfügung steht.
- `assignment` ist **exakt**, aber nur für die reine 1:1-Zuordnung. Sobald eine Summenrestriktion (etwa eine Kapazität) dabei ist, lehnt das Verfahren ab, statt ein falsches Ergebnis zu liefern.
- `greedy` und `local_search` melden nie `optimal`, sondern `feasible` — sie finden eine gute Lösung, nicht beweisbar die beste.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App, der das Modell gehört. |
| `model` | `model` | string | ja | – | Name des gespeicherten Modells. |
| `engine` | `engine` | string | – | – | Verfahren; leer ⇒ das im Modell hinterlegte. Optionen: `greedy`, `assignment`, `local_search` (verfügbar), `min_cost_flow`, `milp`, `cp_sat` (geplant). |
| `values` | `values` | string | – | – | Token-Template, das ein JSON-Objekt mit allen Werten liefert — der Weg für eine KI-Antwort. |
| `valueFields` | `valueFields` | Objekt | – | – | Einzelwerte als Paare; jeder Wert ist ein Token-Template. Gewinnt gegen `values`. |
| `timeBudgetMs` | `timeBudgetMs` | number | – | – | Überschreibt das Zeitbudget des Modells. |
| `seed` | `seed` | number | – | – | Überschreibt den Startwert. Gleicher Seed ⇒ gleiches Ergebnis. |
| `failOnInvalidValues` | `failOnInvalidValues` | boolean | – | `true` | `false`: Passen die Werte nicht zum Modell, wird das als `metrics.status: "invalid_values"` mit `issues` **gemeldet** statt geworfen — die Grundlage der Korrekturschleife. |
| `onInfeasible` | `onInfeasible` | string | – | `abort` | Wenn es keine Lösung gibt: `abort` (Schritt kippt) · `explain` (weiter, und `explanation.relaxation` sagt, **welche Bedingung um wie viel** nachgeben müsste) · `continue` (weiter, ohne zweiten Rechengang). |
| `inherit` | `inherit` | Objekt | – | – | Kette: `{ from, mode, tolerance? }`. `from` ist ein Token auf das Ergebnis einer Vorstufe; `mode` ist `warmstart` (Startpunkt), `lexicographic` (Zielwert der Vorstufe als Schranke, `tolerance` = Anteil) oder `fix` (Lösung festnageln). |
| `resultKey` | `resultKey` | string | ja | – | Variable für `{ rows, metrics, explanation }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Beispiel 1: Werte aus einer Variablen

```json
{ "type": "solve", "targetAppId": 3, "model": "auswahl", "values": "${vars.problem}", "resultKey": "plan" }
```

### Beispiel 2: Beispiel 2: Eine KI beschreibt die Aufgabe, der Solver rechnet

Ein `ai_generate`-Schritt erzeugt das Werte-Objekt, dieser Schritt nimmt es entgegen. Die Restriktionen bleiben dabei fest — das Modell steht in der Werkstatt.

```json
{ "type": "solve", "targetAppId": 3, "model": "auswahl", "engine": "local_search", "values": "${vars.ki_werte}", "seed": 42, "resultKey": "plan" }
```

## Tipps & Stolperfallen

- Erst `greedy` versuchen: Es ist auf jedes Modell anwendbar und zeigt in Sekunden, ob die Werte stimmen.
- `explanation.bottlenecks` nennt die ausgelasteten Grenzen — die Antwort auf „warum nicht mehr?".
- Bei `status: "infeasible"` steht in `explanation.violated`, welche Bedingung nicht erfüllbar war — mit `onInfeasible: "explain"` zusätzlich in `explanation.relaxation`, um wie viel sie nachgeben müsste („M2 bräuchte sechs Stunden mehr").
- Der Seed gehört ins Ergebnis: Gleicher Seed und gleiche Werte liefern dieselbe Lösung — sonst wäre „nachrechnen" nicht möglich.
- Auch die Verfahren, die als Auftrag laufen (`milp`, `cp_sat`), stehen zur Auswahl — im Workflow, der warten kann.

## Vertiefung

<details>
<summary>Ketten: mehrere Läufe, die aufeinander aufbauen</summary>

Ein zweiter `solve`-Schritt kann von einem ersten erben — der Ablauf bleibt der gewöhnliche Workflow, nur die **Vererbungsart** wird benannt.

**`lexicographic`** ist der häufigste Fall: „Maximiere den Deckungsbeitrag, dann minimiere die Wege — bei mindestens 98 % des Deckungsbeitrags." Stufe 1 maximiert, Stufe 2 minimiert etwas anderes und erbt den Zielwert als Schranke.

```jsonc
// Stufe 2 nach einem Schritt mit resultKey "stufe1":
{
  "model": "touren",
  "inherit": { "from": "${vars.stufe1}", "mode": "lexicographic", "tolerance": 0.98 },
  "resultKey": "final"
}
```

**`warmstart`** ist der billigste Gewinn: Die Lösung der Vorstufe wird zum Startpunkt, festgelegt ist nichts. **`fix`** nagelt sie fest — für Stufenpläne, in denen Stufe 1 den Rahmen setzt (die Schichten) und Stufe 2 darin verteilt (die Aufgaben).

Stammt das Vorergebnis aus einem **anderen** Modell, bricht der Schritt ab, statt Zahlen auf Variablen zu legen, zu denen sie nicht gehören.

</details>

<details>
<summary>Die Korrekturschleife: KI liefert Werte, der Schritt sagt was fehlt</summary>

Ein Sprachmodell trifft die Form eines JSON-Objekts nicht immer beim ersten Versuch. Mit `failOnInvalidValues: false` kippt der Schritt deshalb nicht, sondern liefert `metrics.status: "invalid_values"` und in `issues` je Befund einen Pfad (`items[3].cost`), einen Code und den betroffenen Namen. Ein `condition`-Schritt verzweigt darauf, ein zweiter `ai_generate` bekommt die Befunde in seinen Prompt, und der `solve` läuft erneut.

Den Prompt selbst muss niemand schreiben: Er steht unter dem Schritt und in der Modell-Werkstatt, **erzeugt** aus der gespeicherten Struktur. Damit kann er nicht veralten — und er beschreibt ausschließlich die Parameter, nie die Restriktionen.

</details>

## Verwandte Elemente

- js_transform – rechnen ohne Optimierung
- aggregate – auswerten, was war
