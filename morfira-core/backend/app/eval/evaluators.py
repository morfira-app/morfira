"""Evaluator seam for the eval loop: turn a setup's output into a scored outcome.

Two built-ins register themselves here (registry, not a switch — a new evaluator is additive):
- ``contains``: transparent, deterministic case-insensitive substring match (score 1.0 / 0.0).
- ``llm_judge``: an LLM-as-a-judge rates the output (optionally against an expected answer) and
  returns a 0–1 score plus a one-line rationale.

The judge model is the ``eval_judge_model`` setting, falling back to the evaluated setup's own
model; the reply is parsed from a strict ``SCORE: <0-10>`` / ``REASON: …`` format."""

import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from app.db.settings_service import get_settings_service
from app.llm.booking import complete_booked
from app.pluginkernel.contracts import ChatMessage


@dataclass(frozen=True)
class EvalContext:
    input: str
    model_name: str | None  # the evaluated setup's model (judge fallback)
    tools_used: tuple[str, ...] = ()  # tool names the agent called (step-level evals)
    agent_path: tuple[str, ...] = ()  # agents/sub-agents that handled the run


@dataclass(frozen=True)
class EvalOutcome:
    score: float  # 0..1
    passed: bool
    rationale: str = ""


Evaluator = Callable[[str, str | None, EvalContext], Awaitable[EvalOutcome]]

_evaluators: dict[str, Evaluator] = {}


def register_evaluator(name: str, fn: Evaluator) -> None:
    _evaluators[name] = fn


def get_evaluator(name: str) -> Evaluator | None:
    return _evaluators.get(name)


def evaluator_names() -> list[str]:
    return sorted(_evaluators)


# --- contains (deterministic) ---


async def _contains(output: str, expected: str | None, ctx: EvalContext) -> EvalOutcome:
    if expected is None or not expected.strip():
        return EvalOutcome(score=1.0, passed=True, rationale="no expectation")
    hit = expected.strip().lower() in output.lower()
    return EvalOutcome(
        score=1.0 if hit else 0.0,
        passed=hit,
        rationale="expected text found" if hit else "expected text missing",
    )


# --- llm_judge ---

_SCORE_RE = re.compile(r"score\s*[:=]\s*([0-9]+(?:\.[0-9]+)?)", re.IGNORECASE)
_REASON_RE = re.compile(r"reason\s*[:=]\s*(.+)", re.IGNORECASE | re.DOTALL)

_JUDGE_TEMPLATE = (
    "You are a strict evaluation judge. Rate how well the ASSISTANT OUTPUT answers the USER "
    "INPUT{ref}, on a 0-10 scale. Reply in EXACTLY this format and nothing else:\n"
    "SCORE: <integer 0-10>\n"
    "REASON: <one short sentence>\n\n"
    "USER INPUT:\n{input}\n\n"
    "ASSISTANT OUTPUT:\n{output}\n"
)


def parse_judge_response(text: str) -> tuple[float, str]:
    """Extract a normalized 0–1 score and a rationale from a judge reply.

    Accepts ``SCORE: <0-10>`` (the asked format); a value > 1 is read as a fraction of 10. A
    missing/unparseable score yields 0.0."""
    match = _SCORE_RE.search(text)
    raw = float(match.group(1)) if match else 0.0
    score = raw / 10.0 if raw > 1.0 else raw
    score = max(0.0, min(score, 1.0))
    reason_match = _REASON_RE.search(text)
    rationale = reason_match.group(1).strip() if reason_match else text.strip()[:300]
    return score, rationale


async def _complete(model: str, prompt: str) -> str:
    result = await complete_booked(
        "eval-judge", model, [ChatMessage(role="user", content=prompt)], temperature=0.0
    )
    return result.content


async def _llm_judge(output: str, expected: str | None, ctx: EvalContext) -> EvalOutcome:
    model = get_settings_service().get_str("eval_judge_model", "") or (ctx.model_name or "")
    if not model:
        return EvalOutcome(score=0.0, passed=False, rationale="no judge model configured")
    ref = f" (the expected answer is: {expected.strip()})" if expected and expected.strip() else ""
    prompt = _JUDGE_TEMPLATE.format(ref=ref, input=ctx.input, output=output)
    try:
        text = await _complete(model, prompt)
    except Exception as exc:  # a judge failure is a zero-score result, not a failed run
        return EvalOutcome(score=0.0, passed=False, rationale=f"judge failed: {exc}")
    score, rationale = parse_judge_response(text)
    threshold = get_settings_service().get_float("eval_judge_threshold", 0.6)
    return EvalOutcome(score=score, passed=score >= threshold, rationale=rationale)


# --- step-level evaluators for agents (use the run's tool/handoff trace) ---


async def _tool_used(output: str, expected: str | None, ctx: EvalContext) -> EvalOutcome:
    """Pass iff the agent called the expected tool (``expected`` = a tool name)."""
    if expected is None or not expected.strip():
        return EvalOutcome(score=1.0, passed=True, rationale="no expected tool")
    wanted = expected.strip()
    hit = wanted in ctx.tools_used
    return EvalOutcome(
        score=1.0 if hit else 0.0,
        passed=hit,
        rationale=f"tool '{wanted}' {'used' if hit else 'NOT used'}; used={list(ctx.tools_used)}",
    )


async def _agent_reached(output: str, expected: str | None, ctx: EvalContext) -> EvalOutcome:
    """Pass iff the expected agent/sub-agent handled the run (``expected`` = an agent name)."""
    if expected is None or not expected.strip():
        return EvalOutcome(score=1.0, passed=True, rationale="no expected agent")
    wanted = expected.strip()
    hit = wanted in ctx.agent_path
    status = "reached" if hit else "NOT reached"
    return EvalOutcome(
        score=1.0 if hit else 0.0,
        passed=hit,
        rationale=f"agent '{wanted}' {status}; path={list(ctx.agent_path)}",
    )


register_evaluator("contains", _contains)
register_evaluator("llm_judge", _llm_judge)
register_evaluator("tool_used", _tool_used)
register_evaluator("agent_reached", _agent_reached)
