"""Guards of the solver engines (ADR 0151).

A solver that computes wrongly is more dangerous than none: its result looks plausible, and
nobody recomputes. That is why it is checked against **known optima**, not against "runs through".

Both engines run here in the **test process** — unlike in operation, where every run gets a process
of its own. That is why every test imports its library only inside the function: `ortools` and
`highspy` do not get along in the same process (see `app/runner.py`), and a module import at the top
would inevitably turn the second test red.
"""

import json
import subprocess
import sys

# Knapsack: 3 items (cost 6/4/5, benefit 7/6/7), budget 10. Optimum by hand: 13 (b + c).
RUCKSACK = {
    "direction": "max",
    "vars": [
        {"kind": "integer", "min": 0, "max": 1, "cost": 7},
        {"kind": "integer", "min": 0, "max": 1, "cost": 6},
        {"kind": "integer", "min": 0, "max": 1, "cost": 7},
    ],
    "constraints": [
        {
            "name": "budget",
            "groups": [
                {
                    "entries": [{"v": 0, "w": 6}, {"v": 1, "w": 4}, {"v": 2, "w": 5}],
                    "op": "le",
                    "rhs": 10,
                }
            ],
        }
    ],
}

# Contradiction: choose at least two, at most one allowed.
UNLOESBAR = {
    "direction": "max",
    "vars": [
        {"kind": "integer", "min": 0, "max": 1, "cost": 1},
        {"kind": "integer", "min": 0, "max": 1, "cost": 1},
    ],
    "constraints": [
        {
            "name": "min2",
            "groups": [{"entries": [{"v": 0, "w": 1}, {"v": 1, "w": 1}], "op": "ge", "rhs": 2}],
        },
        {
            "name": "max1",
            "groups": [{"entries": [{"v": 0, "w": 1}, {"v": 1, "w": 1}], "op": "le", "rhs": 1}],
        },
    ],
}


def _run(engine: str, instance: dict, budget_ms: int = 5000, seed: int = 42) -> dict:
    """Calls the runner as a process of its own — exactly as the service does."""
    eingabe = json.dumps({"instance": instance, "timeBudgetMs": budget_ms, "seed": seed}).encode()
    fertig = subprocess.run(
        [sys.executable, "-m", "app.runner", engine],
        input=eingabe,
        capture_output=True,
        timeout=60,
    )
    return json.loads(fertig.stdout.decode() or "{}")


def _zielwert(instance: dict, assignment: list[float]) -> float:
    return sum(v["cost"] * a for v, a in zip(instance["vars"], assignment, strict=False))


def test_milp_findet_das_optimum() -> None:
    ergebnis = _run("milp", RUCKSACK)
    assert ergebnis["status"] == "optimal"
    assert _zielwert(RUCKSACK, ergebnis["assignment"]) == 13


def test_cp_sat_findet_dasselbe_optimum() -> None:
    ergebnis = _run("cp_sat", RUCKSACK)
    assert ergebnis["status"] == "optimal"
    assert _zielwert(RUCKSACK, ergebnis["assignment"]) == 13


def test_beide_erkennen_unloesbar() -> None:
    # A contradiction must not yield a pretty partial solution with `optimal` — the same mistake
    # the assignment engine in Apps once made.
    for engine in ("milp", "cp_sat"):
        assert _run(engine, UNLOESBAR)["status"] == "infeasible", engine


def test_gleicher_seed_gleiches_ergebnis() -> None:
    # Without this promise, "recomputing" is not possible. CP-SAT runs single-threaded for this.
    a = _run("cp_sat", RUCKSACK, seed=7)
    b = _run("cp_sat", RUCKSACK, seed=7)
    assert a["assignment"] == b["assignment"]


def test_unbekannte_engine_meldet_sich_statt_zu_stuerzen() -> None:
    assert "error" in _run("gibt_es_nicht", RUCKSACK)


def test_cp_sat_lehnt_stetige_variablen_ab() -> None:
    # CP-SAT computes over the integers. Silently rounding would mean solving a different task
    # than the one posed.
    stetig = {
        "direction": "max",
        "vars": [{"kind": "continuous", "min": 0, "max": 10, "cost": 1}],
        "constraints": [],
    }
    ergebnis = _run("cp_sat", stetig)
    assert "error" in ergebnis
    assert "integer" in ergebnis["error"]
