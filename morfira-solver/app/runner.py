"""One run, one process (ADR 0151).

**Why a subprocess and not a thread:** `ortools` and `highspy` each ship their own,
incompatible HiGHS library. Whichever is loaded first in the same process wins — the other
no longer finds its symbols (``undefined symbol: _ZN5Highs13releaseMemoryEv`` or
``…HighsLogOptions…``). The conflict is mutual and no question of order.

A process of its own per run solves this, because it imports **only** the library of its engine. It
brings two further things that a thread cannot: a time limit that can be enforced hard
(the process is terminated), and crash resilience — a solver that blows the memory
does not take the service down with it. The platform already uses the same pattern for its sandboxes
(ADR 0068: "Worker-Thread — Pflicht, nicht Komfort").

Input arrives as JSON on stdin, output goes as JSON to stdout — nothing else is
printed, so that the output stays readable.
"""

import json
import sys
from typing import Any


def main() -> int:
    if len(sys.argv) < 2:
        json.dump({"error": "usage: python -m app.runner <engine>"}, sys.stdout)
        return 2

    engine = sys.argv[1]
    auftrag: dict[str, Any] = json.load(sys.stdin)

    # The import is **here**, not at the top: only the library of the chosen engine is loaded.
    if engine == "milp":
        from app.engines import solve_milp as loese
    elif engine == "cp_sat":
        from app.engines import solve_cp_sat as loese
    else:
        json.dump({"error": f"unknown engine '{engine}'"}, sys.stdout)
        return 2

    try:
        ergebnis = loese(auftrag["instance"], int(auftrag["timeBudgetMs"]), int(auftrag["seed"]))
    except Exception as exc:  # noqa: BLE001 — the error is the result of this process
        json.dump({"error": f"{type(exc).__name__}: {exc}"}, sys.stdout)
        return 1

    json.dump(
        {
            "assignment": ergebnis.assignment,
            "status": ergebnis.status,
            "durationMs": ergebnis.duration_ms,
        },
        sys.stdout,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
