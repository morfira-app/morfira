"""Admin API for the eval loop: datasets, cases and runs (run a setup, score the outputs)."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import EvalCase, EvalDataset, EvalResult, EvalRun
from app.eval.runner import run_eval

_admin_deps = [
    Depends(require_admin_key),
    Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
]
router = APIRouter(prefix="/eval", tags=["admin"], dependencies=_admin_deps)


class DatasetIn(BaseModel):
    name: str
    description: str = ""


class CaseIn(BaseModel):
    input: str
    expected: str | None = None


class RunIn(BaseModel):
    dataset: str  # dataset name
    setup: str  # setup slug
    evaluator: str = "contains"  # contains | llm_judge


def _dataset_out(row: EvalDataset) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "description": row.description,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _case_out(row: EvalCase) -> dict[str, Any]:
    return {"id": str(row.id), "input": row.input, "expected": row.expected}


def _run_out(row: EvalRun) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "dataset_id": str(row.dataset_id),
        "setup_slug": row.setup_slug,
        "evaluator": row.evaluator,
        "status": row.status,
        "score": row.score,
        "total": row.total,
        "passed_count": row.passed_count,
        "error": row.error,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "finished_at": row.finished_at.isoformat() if row.finished_at else None,
    }


def _result_out(row: EvalResult) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "case_id": str(row.case_id) if row.case_id else None,
        "input": row.input,
        "output": row.output,
        "expected": row.expected,
        "passed": row.passed,
        "score": row.score,
        "rationale": row.rationale,
    }


@router.post("/datasets", status_code=201)
async def create_dataset(body: DatasetIn) -> dict[str, Any]:
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(EvalDataset).where(EvalDataset.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "DATASET_EXISTS", f"Dataset '{body.name}' already exists")
        row = EvalDataset(name=body.name, description=body.description)
        session.add(row)
        await session.commit()
        return _dataset_out(row)


@router.get("/datasets")
async def list_datasets() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(EvalDataset).order_by(EvalDataset.name))).scalars()
        return [_dataset_out(row) for row in rows]


async def _require_dataset(session, dataset_id: uuid.UUID) -> EvalDataset:
    dataset = await session.get(EvalDataset, dataset_id)
    if dataset is None:
        raise ApiError(404, "DATASET_NOT_FOUND", f"Dataset {dataset_id} not found")
    return dataset


@router.post("/datasets/{dataset_id}/cases", status_code=201)
async def add_case(dataset_id: uuid.UUID, body: CaseIn) -> dict[str, Any]:
    async with get_session_factory()() as session:
        await _require_dataset(session, dataset_id)
        row = EvalCase(dataset_id=dataset_id, input=body.input, expected=body.expected)
        session.add(row)
        await session.commit()
        return _case_out(row)


@router.get("/datasets/{dataset_id}/cases")
async def list_cases(dataset_id: uuid.UUID) -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        await _require_dataset(session, dataset_id)
        rows = (
            await session.execute(
                select(EvalCase)
                .where(EvalCase.dataset_id == dataset_id)
                .order_by(EvalCase.created_at)
            )
        ).scalars()
        return [_case_out(row) for row in rows]


async def _run_with_results(run_id: uuid.UUID) -> dict[str, Any]:
    async with get_session_factory()() as session:
        run = await session.get(EvalRun, run_id)
        if run is None:
            raise ApiError(404, "RUN_NOT_FOUND", f"Eval run {run_id} not found")
        results = (
            (
                await session.execute(
                    select(EvalResult)
                    .where(EvalResult.run_id == run_id)
                    .order_by(EvalResult.created_at)
                )
            )
            .scalars()
            .all()
        )
        return {**_run_out(run), "results": [_result_out(r) for r in results]}


@router.post("/runs", status_code=201)
async def create_run(body: RunIn) -> dict[str, Any]:
    async with get_session_factory()() as session:
        dataset = (
            await session.execute(select(EvalDataset).where(EvalDataset.name == body.dataset))
        ).scalar_one_or_none()
        if dataset is None:
            raise ApiError(404, "DATASET_NOT_FOUND", f"Dataset '{body.dataset}' not found")
        dataset_id = dataset.id
    run_id = await run_eval(dataset_id, body.setup, body.evaluator)
    return await _run_with_results(run_id)


@router.get("/runs")
async def list_runs() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (
            await session.execute(select(EvalRun).order_by(EvalRun.created_at.desc()))
        ).scalars()
        return [_run_out(row) for row in rows]


@router.get("/runs/{run_id}")
async def get_run(run_id: uuid.UUID) -> dict[str, Any]:
    return await _run_with_results(run_id)


class OptimizeIn(BaseModel):
    setup: str  # an agent-setup slug — its root agent's playbook is optimized
    dataset: str
    evaluator: str = "contains"
    num_candidates: int = 3


@router.post("/optimize-instructions")
async def optimize_instructions(body: OptimizeIn) -> dict[str, Any]:
    """Eval-driven instruction optimization: generate + score candidate playbooks, return them
    ranked (best first). Suggest-only — the operator applies the winner via the agent API."""
    from app.agents.optimizer import optimize_instructions as run_optimization

    return await run_optimization(body.setup, body.dataset, body.evaluator, body.num_candidates)
