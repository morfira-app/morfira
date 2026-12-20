"""Morfira Solver — exact optimization methods as a service of their own (ADR 0151).

**The service is deliberately dumb.** It accepts a compiled instance (variables, linear
groups, target vector), computes and reports the assignment back. It knows nothing of models,
parameters or constraint forms — the model language has exactly one interpretation, and it lives in
Morfira.

**The call is a trigger, not an answer.** ``POST /solve`` confirms acceptance immediately; the
result goes later to the callback address that was passed along, with the one-time token that was
passed along. This way no workflow slot is blocked while computing.

**Why a service of its own and not a Core plugin:** The Core runs tool plugins exclusively in the
agent executor — a solver would be reachable there only through a language model. On top of that,
a MILP run would share CPU with the AI layer and an update would require a Core restart.
"""

import asyncio
import json
import logging
import os
import sys
from typing import Any

import httpx
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from app.engines import ENGINE_NAMES

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))
logger = logging.getLogger("morfira-solver")

app = FastAPI(title="Morfira Solver", version="0.1.0")

# Optional service token: whoever sets it requires it for every job. Without a token set, the
# service is open in the internal network — that is the default, because it is reachable there only
# from Apps; an operator who exposes it sets it.
SERVICE_TOKEN = os.environ.get("SOLVER_SERVICE_TOKEN", "")

# Upper limit of the instance size. Input from outside is capped — the same rule as in Apps.
MAX_VARS = int(os.environ.get("SOLVER_MAX_VARS", "200000"))


class WireVar(BaseModel):
    kind: str = "continuous"
    min: float = 0.0
    max: float = 1.0
    cost: float = 0.0


class WireEntry(BaseModel):
    v: int
    w: float


class WireGroup(BaseModel):
    entries: list[WireEntry] = Field(default_factory=list)
    op: str
    rhs: float


class WireConstraint(BaseModel):
    name: str = ""
    groups: list[WireGroup] = Field(default_factory=list)


class WireInstance(BaseModel):
    direction: str
    vars: list[WireVar]
    constraints: list[WireConstraint] = Field(default_factory=list)


class SolveRequest(BaseModel):
    jobId: int
    callbackUrl: str
    callbackToken: str
    engine: str
    seed: int = 42
    timeBudgetMs: int = 10_000
    instance: WireInstance


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "engines": sorted(ENGINE_NAMES)}


@app.post("/solve", status_code=202)
async def solve(req: SolveRequest, authorization: str = Header(default="")) -> dict[str, Any]:
    if SERVICE_TOKEN:
        erwartet = f"Bearer {SERVICE_TOKEN}"
        if authorization != erwartet:
            raise HTTPException(status_code=401, detail="invalid service token")

    if req.engine not in ENGINE_NAMES:
        raise HTTPException(status_code=400, detail=f"unknown engine '{req.engine}'")
    if len(req.instance.vars) > MAX_VARS:
        raise HTTPException(status_code=413, detail=f"instance exceeds {MAX_VARS} variables")

    # Accept first, then compute: the caller should not wait, and an error while computing
    # reaches it through the callback — not through a response it no longer reads.
    asyncio.create_task(_run_and_report(req))
    return {"accepted": True, "jobId": req.jobId}


async def _run_and_report(req: SolveRequest) -> None:
    """Computes in a **process of its own** and reports the result back.

    The subprocess is not caution but necessity: `ortools` and `highspy` ship
    incompatible HiGHS libraries and do not get along in the same process (details in
    `runner.py`). It also brings the hard time limit and crash resilience.
    """
    eingabe = json.dumps(
        {
            "instance": req.instance.model_dump(),
            "timeBudgetMs": req.timeBudgetMs,
            "seed": req.seed,
        }
    ).encode()

    # Margin on top of the budget: the solver should be allowed to stop on its own (and then report
    # its best solution). The hard abort here is the second ripcord in case it does not.
    frist = req.timeBudgetMs / 1000.0 + 15.0

    payload: dict[str, Any]
    try:
        prozess = await asyncio.create_subprocess_exec(
            sys.executable,
            "-m",
            "app.runner",
            req.engine,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            aus, fehler = await asyncio.wait_for(prozess.communicate(eingabe), timeout=frist)
        except TimeoutError:
            prozess.kill()
            await prozess.wait()
            raise RuntimeError("solver process exceeded its time budget") from None

        if prozess.returncode != 0 and not aus:
            raise RuntimeError(fehler.decode(errors="replace")[:500] or "solver process failed")

        antwort = json.loads(aus.decode() or "{}")
        if "error" in antwort:
            raise RuntimeError(str(antwort["error"]))

        payload = {
            "status": "done",
            "result": {
                "assignment": antwort.get("assignment", []),
                "status": antwort.get("status", "feasible"),
                "durationMs": antwort.get("durationMs", 0),
            },
        }
    except Exception as exc:  # noqa: BLE001 — every error is a result, not a crash
        logger.exception("job %s failed", req.jobId)
        payload = {"status": "failed", "error": f"{type(exc).__name__}: {exc}"}

    await _callback(req, payload)


async def _callback(req: SolveRequest, payload: dict[str, Any]) -> None:
    """Reports the result back — with the one-time token of the job.

    A failure is logged and **not** retried: the token is single-use, and the
    remote system has a deadline after which it continues the run anyway. A retry
    would risk colliding with exactly that continuation.
    """
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            res = await client.post(
                req.callbackUrl,
                json=payload,
                headers={"authorization": f"Bearer {req.callbackToken}"},
            )
            if res.status_code >= 400:
                logger.warning("callback for job %s returned %s", req.jobId, res.status_code)
    except Exception:  # noqa: BLE001
        logger.exception("callback for job %s failed", req.jobId)
