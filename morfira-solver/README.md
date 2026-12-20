<!-- translated from README.de.md, sha256:20e3fb0a7bc3 -->
**English** · [Deutsch](README.de.md)

# Morfira Solver

Exact optimization methods as a separate service: **MILP** (HiGHS) and **CP-SAT** (OR-Tools).
Decision and rationale: ADR 0151.

## What it is, and what it is not

The service is **deliberately dumb**. It receives an already compiled instance (variables, linear
groups, objective vector), computes, and reports the assignment back. It knows nothing about models, parameters,
constraint shapes or index sets. The modeling language has exactly **one**
interpretation, and it lives in Morfira (`services/solver/compile.ts`).

This is not frugality but the point: two interpretations of the same language drift
apart, and comparing two methods on the same problem, the reason for offering several,
would be worthless.

## The flow

```
Apps                                  Solver
 │  POST /solve                         │
 │  { jobId, callbackUrl, callbackToken │
 │    engine, seed, timeBudgetMs,       │
 │    instance }                        │
 ├─────────────────────────────────────►│  202 Accepted (immediately)
 │                                      │  … computes …
 │  POST <callbackUrl>                  │
 │  Authorization: Bearer <token>       │
 │◄─────────────────────────────────────┤  { status, result: { assignment, status, durationMs } }
 │                                      │
 └─ builds rows, metrics, explanation   │
```

The call is a **trigger**, not an answer: no workflow slot is blocked while the computation runs.
The one-time token belongs to exactly one job, is valid once and expires.

## Operations

The service has **no port mapping**; it is reachable only from `apps-net`. Anyone who does not
need it leaves it out; the `solve` step then falls back to the in-process methods and
says so.

| Variable | Default | Meaning |
|---|---|---|
| `SOLVER_SERVICE_TOKEN` | empty | If set, every job must identify itself. Optional in the internal network. |
| `SOLVER_MAX_VARS` | `200000` | Upper limit on instance size; input from outside is capped. |
| `LOG_LEVEL` | `INFO` | |

Two instance settings have to be set in Morfira:

- `solver.service_url`, for example `http://solver:8100`
- `solver.callback_base`, default `http://backend:3001` (the network alias in `apps-net`)

Optionally `solver.service_token_ref` (a reference into the secret store, never plain text).

## The status is a promise

`optimal` is reported only if the solver **proves** optimality. A solver that returns the best known solution when
time runs out reports `timeout`, not `feasible`. A user makes a decision based on that
word.

CP-SAT runs **single-threaded** (`num_search_workers = 1`): a fixed seed alone is not enough for
repeatability when several search threads compete for the time.

## Development

```bash
uv sync
uv run uvicorn app.main:app --reload --port 8100
uv run ruff check app && uv run mypy app && uv run pytest
```
