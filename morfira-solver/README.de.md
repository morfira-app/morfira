[English](README.md) · **Deutsch**

# Morfira Solver

Exakte Optimierungsverfahren als eigener Dienst — **MILP** (HiGHS) und **CP-SAT** (OR-Tools).
Entscheidung und Begründung: ADR 0151.

## Was er ist — und was nicht

Der Dienst ist **bewusst dumm**. Er bekommt eine bereits kompilierte Instanz (Variablen, lineare
Gruppen, Zielvektor), rechnet und meldet die Belegung zurück. Von Modellen, Parametern,
Restriktionsformen oder Indexmengen weiß er nichts — die Modellsprache hat genau **eine**
Auslegung, und die lebt in Morfira (`services/solver/compile.ts`).

Das ist keine Sparsamkeit, sondern der Punkt: Zwei Auslegungen derselben Sprache driften
auseinander, und der Vergleich zweier Verfahren auf derselben Aufgabe — der Grund, mehrere
anzubieten — wäre wertlos.

## Der Ablauf

```
Apps                                  Solver
 │  POST /solve                         │
 │  { jobId, callbackUrl, callbackToken │
 │    engine, seed, timeBudgetMs,       │
 │    instance }                        │
 ├─────────────────────────────────────►│  202 Accepted (sofort)
 │                                      │  … rechnet …
 │  POST <callbackUrl>                  │
 │  Authorization: Bearer <token>       │
 │◄─────────────────────────────────────┤  { status, result: { assignment, status, durationMs } }
 │                                      │
 └─ baut Zeilen, Kennzahlen, Erklärung  │
```

Der Aufruf ist ein **Anstoß**, keine Antwort: Kein Workflow-Slot blockiert, während gerechnet wird.
Das Einmal-Token gehört zu genau einem Auftrag, gilt einmal und läuft ab.

## Betrieb

Der Dienst hat **keine Port-Freigabe** — er ist nur aus `apps-net` erreichbar. Wer ihn nicht
braucht, lässt ihn weg; der `solve`-Schritt fällt dann auf die In-Prozess-Verfahren zurück und
sagt das auch.

| Variable | Vorgabe | Bedeutung |
|---|---|---|
| `SOLVER_SERVICE_TOKEN` | leer | Gesetzt ⇒ jeder Auftrag muss sich ausweisen. Im internen Netz optional. |
| `SOLVER_MAX_VARS` | `200000` | Obergrenze der Instanzgröße — eine Eingabe von außen wird gedeckelt. |
| `LOG_LEVEL` | `INFO` | |

In Morfira sind zwei Instanz-Einstellungen zu setzen:

- `solver.service_url` — z. B. `http://solver:8100`
- `solver.callback_base` — Vorgabe `http://backend:3001` (der Netz-Alias im `apps-net`)

Optional `solver.service_token_ref` (Verweis in den Geheimnis-Store, nie Klartext).

## Der Status ist eine Zusage

`optimal` wird nur gemeldet, wenn der Löser Optimalität **beweist**. Wer nach Ablauf der Zeit die
beste bekannte Lösung liefert, meldet `timeout` — nicht `feasible`. Ein Anwender trifft auf dieses
Wort hin eine Entscheidung.

CP-SAT läuft **einfädig** (`num_search_workers = 1`): Ein fester Seed allein genügt nicht für
Wiederholbarkeit, wenn mehrere Suchfäden um die Zeit konkurrieren.

## Entwicklung

```bash
uv sync
uv run uvicorn app.main:app --reload --port 8100
uv run ruff check app && uv run mypy app && uv run pytest
```
