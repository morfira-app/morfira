"""Evaluation runner: run a dataset against a setup and score each output.

The eval loop is the improvement half of LLMOps: define cases (input + an expected substring), run
them through a setup via the execution-mode registry (no mode branching, ADR-011), check each
output and aggregate a score. The check is deliberately a transparent, case-insensitive substring
match for now — an LLM-as-a-judge evaluator (a scored rationale instead of a boolean) is the natural
additive next step; the run/result tables already model an arbitrary pass/score outcome."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select

from app.autonomy.budgets import block_reason_global
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import EvalCase, EvalDataset, EvalResult, EvalRun
from app.eval.evaluators import EvalContext, get_evaluator
from app.gateway.execution import get_execution_mode
from app.gateway.executor import SetupInvocation
from app.gateway.history import book_usage
from app.gateway.resolver import get_setup_resolver
from app.pluginkernel.contracts import ChatMessage


async def _fail_run(run_id: uuid.UUID, message: str) -> None:
    async with get_session_factory()() as session:
        run = await session.get(EvalRun, run_id)
        if run is not None:
            run.status = "failed"
            run.error = message
            run.finished_at = datetime.now(UTC)
            await session.commit()


async def run_eval(
    dataset_id: uuid.UUID, setup_slug: str, evaluator_name: str = "contains"
) -> uuid.UUID:
    """Run every case of a dataset through a setup, score each output, return the run id."""
    evaluator = get_evaluator(evaluator_name)
    if evaluator is None:
        raise ApiError(400, "UNKNOWN_EVALUATOR", f"Unknown evaluator '{evaluator_name}'")

    async with get_session_factory()() as session:
        dataset = await session.get(EvalDataset, dataset_id)
        if dataset is None:
            raise ApiError(404, "DATASET_NOT_FOUND", f"Eval dataset {dataset_id} not found")
        cases = (
            (
                await session.execute(
                    select(EvalCase)
                    .where(EvalCase.dataset_id == dataset_id)
                    .order_by(EvalCase.created_at)
                )
            )
            .scalars()
            .all()
        )
        # Snapshot case data so we can use it after the session closes.
        case_data = [(c.id, c.input, c.expected) for c in cases]
        run = EvalRun(
            dataset_id=dataset_id,
            setup_slug=setup_slug,
            evaluator=evaluator_name,
            status="pending",
            total=len(case_data),
        )
        session.add(run)
        await session.commit()
        run_id = run.id

    setup = await get_setup_resolver().get(setup_slug)
    mode = get_execution_mode(setup.mode) if setup is not None else None
    if setup is None or mode is None:
        await _fail_run(run_id, f"Setup '{setup_slug}' is not available")
        raise ApiError(404, "SETUP_NOT_AVAILABLE", f"Setup '{setup_slug}' is not available")
    # An enforcing global budget also applies to eval runs — as for every gateway call.
    blocked = await block_reason_global()
    if blocked:
        await _fail_run(run_id, blocked)
        raise ApiError(429, "BUDGET_EXCEEDED", blocked)

    passed = 0
    score_sum = 0.0
    async with get_session_factory()() as session:
        for case_id, case_input, expected in case_data:
            tools_used: tuple[str, ...] = ()
            agent_path: tuple[str, ...] = ()
            try:
                result = await mode.run(
                    setup, SetupInvocation(messages=[ChatMessage(role="user", content=case_input)])
                )
                # Booked like a gateway call, under the setup slug (price via the setup's model,
                # ADR-039) — agents and council book themselves (ADR-070). Before, every
                # eval case of a rag/passthrough/tool_calling setup bypassed every budget.
                if result.usage_logged_in is None:
                    await book_usage("eval", setup.slug, result.tokens_in, result.tokens_out)
                output, errored = result.content, False
                tools_used = tuple(
                    str(event.get("tool"))
                    for event in (result.tool_events or [])
                    if event.get("tool")
                )
                agent_path = tuple(result.agent_path or ())
            except Exception as exc:  # a failing case is a result, not a failed run
                output, errored = f"[error] {exc}", True
            if errored:
                outcome_score, outcome_passed, rationale = 0.0, False, output
            else:
                outcome = await evaluator(
                    output,
                    expected,
                    EvalContext(
                        input=case_input,
                        model_name=setup.model_name,
                        tools_used=tools_used,
                        agent_path=agent_path,
                    ),
                )
                outcome_score, outcome_passed, rationale = (
                    outcome.score,
                    outcome.passed,
                    outcome.rationale,
                )
            session.add(
                EvalResult(
                    run_id=run_id,
                    case_id=case_id,
                    input=case_input,
                    output=output,
                    expected=expected,
                    passed=outcome_passed,
                    score=outcome_score,
                    rationale=rationale,
                )
            )
            score_sum += outcome_score
            if outcome_passed:
                passed += 1

        final_run = await session.get(EvalRun, run_id)
        if final_run is not None:
            final_run.status = "done"
            final_run.passed_count = passed
            final_run.score = (score_sum / len(case_data)) if case_data else None
            final_run.finished_at = datetime.now(UTC)
        await session.commit()
    return run_id
