"""The exact methods (ADR 0151).

The service knows **no model language**. It receives variables, linear groups and a target
vector — numbers — and returns an assignment. The translation of parameters,
constraint forms and index sets is done exclusively by Morfira (``compile.ts``).

This is deliberate: two interpretations of the same model language would drift apart, and the
comparison of two methods on the same task — the reason to offer several — would be worthless.

**The status is a promise** (as in ADR 0148): ``optimal`` only if the solver proves optimality.
Whoever delivers the best known solution after the time has run out reports ``timeout``.
"""

from dataclasses import dataclass
from typing import Any, Literal

Status = Literal["optimal", "feasible", "infeasible", "timeout"]


@dataclass(frozen=True)
class SolveOutcome:
    assignment: list[float]
    status: Status
    duration_ms: int


def _entries(group: dict[str, Any]) -> list[tuple[int, float]]:
    return [(int(e["v"]), float(e["w"])) for e in group.get("entries", [])]


def solve_milp(instance: dict[str, Any], time_budget_ms: int, seed: int) -> SolveOutcome:
    """LP/MILP via HiGHS."""
    import time

    import highspy

    start = time.monotonic()
    h = highspy.Highs()
    h.setOptionValue("output_flag", False)
    h.setOptionValue("time_limit", max(0.1, time_budget_ms / 1000.0))
    h.setOptionValue("random_seed", seed)

    variables = instance["vars"]
    inf = highspy.kHighsInf
    for v in variables:
        lo = float(v.get("min", 0.0))
        hi = float(v.get("max", inf))
        h.addVar(lo, min(hi, inf))

    # Objective direction: HiGHS minimizes; for `max` the costs are negated.
    vorzeichen = -1.0 if instance["direction"] == "max" else 1.0
    for i, v in enumerate(variables):
        h.changeColCost(i, vorzeichen * float(v.get("cost", 0.0)))

    for constraint in instance.get("constraints", []):
        for group in constraint.get("groups", []):
            entries = _entries(group)
            if not entries:
                continue
            idx = [e[0] for e in entries]
            coef = [e[1] for e in entries]
            rhs = float(group["rhs"])
            op = group["op"]
            lower = rhs if op in ("ge", "eq") else -inf
            upper = rhs if op in ("le", "eq") else inf
            h.addRow(lower, upper, len(idx), idx, coef)

    ganzzahlig = [i for i, v in enumerate(variables) if v.get("kind") != "continuous"]
    if ganzzahlig:
        # HiGHS expects arrays here, not lists — it does compute with a list, but the type is
        # a different one, and mypy is right: what is tolerated today is a crash tomorrow.
        import numpy as np

        h.changeColsIntegrality(
            len(ganzzahlig),
            np.array(ganzzahlig, dtype=np.int32),
            np.array([highspy.HighsVarType.kInteger] * len(ganzzahlig), dtype=np.uint8),
        )

    h.run()
    dauer = int((time.monotonic() - start) * 1000)
    modell_status = h.getModelStatus()
    name = h.modelStatusToString(modell_status)

    belegung = list(h.getSolution().col_value) if variables else []
    if name == "Optimal":
        return SolveOutcome(belegung, "optimal", dauer)
    if name in ("Infeasible", "Primal infeasible"):
        return SolveOutcome([0.0] * len(variables), "infeasible", dauer)
    if "Time limit" in name or name == "Interrupt":
        # Best known solution — honestly reported as `timeout`, not glossed over as `feasible`.
        return SolveOutcome(belegung, "timeout", dauer)
    return SolveOutcome(belegung, "feasible", dauer)


def solve_cp_sat(instance: dict[str, Any], time_budget_ms: int, seed: int) -> SolveOutcome:
    """Combinatorial tasks via CP-SAT.

    Requires integer variables and integer coefficients — CP-SAT computes exactly over the
    integers. Fractional values are **scaled**, not rounded: a rounded
    cost rate silently solves a different task.
    """
    import time

    from ortools.sat.python import cp_model

    start = time.monotonic()
    variables = instance["vars"]
    if any(v.get("kind") == "continuous" for v in variables):
        raise ValueError("cp_sat needs integer variables; use milp for continuous ones")

    SKALA = 1000
    modell = cp_model.CpModel()
    spalten = [
        modell.new_int_var(int(v.get("min", 0)), int(v.get("max", 1)), f"x{i}")
        for i, v in enumerate(variables)
    ]

    for constraint in instance.get("constraints", []):
        for group in constraint.get("groups", []):
            entries = _entries(group)
            if not entries:
                continue
            ausdruck = sum(round(w * SKALA) * spalten[v] for v, w in entries)
            grenze = round(float(group["rhs"]) * SKALA)
            op = group["op"]
            if op == "le":
                modell.add(ausdruck <= grenze)
            elif op == "ge":
                modell.add(ausdruck >= grenze)
            else:
                modell.add(ausdruck == grenze)

    ziel = sum(
        round(float(v.get("cost", 0.0)) * SKALA) * spalten[i] for i, v in enumerate(variables)
    )
    if instance["direction"] == "max":
        modell.maximize(ziel)
    else:
        modell.minimize(ziel)

    loeser = cp_model.CpSolver()
    loeser.parameters.max_time_in_seconds = max(0.1, time_budget_ms / 1000.0)
    loeser.parameters.random_seed = seed
    # A fixed seed alone is not enough: several search threads deliver a different result depending
    # on timing. For repeatability CP-SAT runs single-threaded here.
    loeser.parameters.num_search_workers = 1
    ergebnis = loeser.solve(modell)
    dauer = int((time.monotonic() - start) * 1000)

    if ergebnis == cp_model.OPTIMAL:
        return SolveOutcome([float(loeser.value(c)) for c in spalten], "optimal", dauer)
    if ergebnis == cp_model.FEASIBLE:
        return SolveOutcome([float(loeser.value(c)) for c in spalten], "timeout", dauer)
    return SolveOutcome([0.0] * len(variables), "infeasible", dauer)


# Only the NAMES, no function table: a table would force the service process to import both modules
# — and that is exactly what does not work (see `runner.py`). The runner loads one deliberately.
ENGINE_NAMES = ("milp", "cp_sat")
