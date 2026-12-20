"""Council execution mode (ADR-020): several roles deliberate on the same question.

A council is **not a new subsystem** but the execution logic behind a
registry entry (ADR-011). It calls the same ``llm.factory`` as every other mode, only
several times — per member with its own role, its own model and its own temperature.

Three properties distinguish it from “asking the same model n times”:

* **Failure tolerance.** If a member fails, the council continues with the others and
  notes the failure. A council with four of five voices is a result; one that delivers
  nothing at all because of an overloaded gateway is not.
* **Verifiable consensus.** The synthesis assigns each member a stance; the
  consensus number is their tally — not a model's gut feeling. Whoever reads the transcript
  can recompute the number. If the assignment fails, the value stays ``None`` instead of guessing.
* **Hard budget.** Token and cost limits apply **during** the run between the rounds
  and fall back to the partial result, instead of losing the run.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from app.agents.guardrails import strip_code_fence
from app.autonomy import budgets
from app.autonomy.usage_context import note_booking, stamp
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import CouncilRun
from app.db.settings_service import get_settings_service
from app.gateway.executor import (
    SetupInvocation,
    build_system_parts,
    retrieve_for_setup,
    setup_template_context,
)
from app.gateway.resolver import ResolvedSetup
from app.llm import factory
from app.pluginkernel.contracts import ChatMessage
from app.prompts.language import answer_instruction, is_german
from app.prompts.service import render_prompt
from app.tracing import span

logger = logging.getLogger(__name__)

EventCallback = Callable[[dict[str, Any]], None]

#: Design limits. They lie **above** anything a governance approval can allow, and
#: are the last safety net against a configuration that cripples an instance: 12 members over
#: 10 rounds would be 120 model calls for a single question.
MAX_MEMBERS = 12
MAX_ROUNDS = 10
#: Sub-questions for ``hierarchical`` — they multiply the effort a second time.
MAX_SUB_QUESTIONS = 5

PROCESS_TYPES = ("parallel", "sequential_debate", "hierarchical", "moderated")
OUTPUT_FORMATS = ("raw", "synthesis", "structured_comparison", "ranking")
STOP_CONDITIONS = ("fixed", "convergence", "judge_decides")

#: Stances that the synthesis may assign per member. Deliberately coarse: finer gradations
#: could no longer be assigned reliably, and the consensus number tallies them.
STANCES = ("zustimmend", "ablehnend", "geteilt", "unklar")


# ── Konfiguration ────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class CouncilMember:
    id: str
    label: str
    model: str | None = None
    prompt_ref: str | None = None
    system_prompt: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    weight: float = 1.0
    #: ADR-087: instead of a model, an **agent** of the Core speaks — with its profile, its
    #: tools and approvals. Its run is in `agent_runs` (trigger `council`).
    agent: str | None = None


@dataclass(frozen=True)
class CouncilBudget:
    max_tokens: int | None = None
    max_cost_units: float | None = None


@dataclass(frozen=True)
class CouncilConfig:
    members: tuple[CouncilMember, ...]
    process_type: str = "parallel"
    max_rounds: int = 1
    stop_condition: str = "fixed"
    output_format: str = "synthesis"
    moderator_enabled: bool = False
    moderator_model: str | None = None
    moderator_prompt_ref: str | None = None
    budget: CouncilBudget = field(default_factory=CouncilBudget)


def _bad(message: str) -> ApiError:
    return ApiError(422, "COUNCIL_CONFIG_INVALID", message)


def _member_from(raw: Any, index: int) -> CouncilMember:
    if not isinstance(raw, dict):
        raise _bad(f"Member {index + 1} is not an object")
    member_id = str(raw.get("id") or "").strip()
    if not member_id:
        raise _bad(f"Member {index + 1} has no 'id'")
    temperature = raw.get("temperature")
    weight = raw.get("weight", 1.0)
    try:
        return CouncilMember(
            id=member_id,
            label=str(raw.get("label") or member_id),
            model=(str(raw["model"]) if raw.get("model") else None),
            prompt_ref=(str(raw["promptRef"]) if raw.get("promptRef") else None),
            system_prompt=(str(raw["systemPrompt"]) if raw.get("systemPrompt") else None),
            temperature=(float(temperature) if temperature is not None else None),
            max_tokens=(int(raw["maxTokens"]) if raw.get("maxTokens") is not None else None),
            weight=float(weight) if weight is not None else 1.0,
            agent=(str(raw["agent"]).strip() if raw.get("agent") else None),
        )
    except (TypeError, ValueError) as exc:
        raise _bad(f"Member '{member_id}': invalid number ({exc})") from None


def parse_council_config(raw: dict[str, Any] | None) -> CouncilConfig:
    """Reads the council configuration from ``setup.config`` and validates it.

    Deliberately here and not only at call time: a setup with a broken configuration should fail
    with an
    understandable 422, not with a ``KeyError`` in the middle of the run.
    """
    config = raw or {}
    members_raw = config.get("members")
    if not isinstance(members_raw, list) or not members_raw:
        raise _bad("A council needs at least one member ('members')")
    if len(members_raw) > MAX_MEMBERS:
        raise _bad(f"The council has {len(members_raw)} members, at most {MAX_MEMBERS} are allowed")

    members = tuple(_member_from(m, i) for i, m in enumerate(members_raw))
    seen: set[str] = set()
    for member in members:
        if member.id in seen:
            raise _bad(f"Member id '{member.id}' occurs more than once")
        seen.add(member.id)

    process_type = str(config.get("processType") or "parallel")
    if process_type not in PROCESS_TYPES:
        raise _bad(f"Unknown processType '{process_type}' (allowed: {', '.join(PROCESS_TYPES)})")

    output_format = str(config.get("outputFormat") or "synthesis")
    if output_format not in OUTPUT_FORMATS:
        raise _bad(f"Unknown outputFormat '{output_format}' (allowed: {', '.join(OUTPUT_FORMATS)})")

    iterations = config.get("iterations") or {}
    if not isinstance(iterations, dict):
        raise _bad("'iterations' is not an object")
    try:
        max_rounds = int(iterations.get("maxRounds", 1))
    except (TypeError, ValueError):
        raise _bad("'iterations.maxRounds' is not a number") from None
    if max_rounds < 1:
        raise _bad("'iterations.maxRounds' must be at least 1")
    if max_rounds > MAX_ROUNDS:
        raise _bad(f"'iterations.maxRounds' is {max_rounds}, at most {MAX_ROUNDS} are allowed")

    stop_condition = str(iterations.get("stopCondition") or "fixed")
    if stop_condition not in STOP_CONDITIONS:
        raise _bad(f"Unknown stopCondition '{stop_condition}'")

    moderator = config.get("moderator") or {}
    if not isinstance(moderator, dict):
        raise _bad("'moderator' is not an object")

    budget_raw = config.get("budget") or {}
    if not isinstance(budget_raw, dict):
        raise _bad("'budget' is not an object")
    try:
        budget = CouncilBudget(
            max_tokens=(
                int(budget_raw["maxTokens"]) if budget_raw.get("maxTokens") is not None else None
            ),
            max_cost_units=(
                float(budget_raw["maxCostUnits"])
                if budget_raw.get("maxCostUnits") is not None
                else None
            ),
        )
    except (TypeError, ValueError):
        raise _bad("'budget' contains an invalid number") from None

    moderator_enabled = bool(moderator.get("enabled"))
    if process_type == "moderated":
        # The type *is* the moderator. Enforce it here instead of rejecting a configuration
        # that sets `moderated` without `moderator.enabled`: both say the same, and whoever
        # chooses the type has made up their mind.
        moderator_enabled = True

    return CouncilConfig(
        members=members,
        process_type=process_type,
        max_rounds=max_rounds,
        stop_condition=stop_condition,
        output_format=output_format,
        moderator_enabled=moderator_enabled,
        moderator_model=(str(moderator["model"]) if moderator.get("model") else None),
        moderator_prompt_ref=(str(moderator["promptRef"]) if moderator.get("promptRef") else None),
        budget=budget,
    )


# ── Ergebnis ─────────────────────────────────────────────────────────────────


@dataclass
class MemberTurn:
    """What a member said in a round — even if it failed."""

    member_id: str
    label: str
    round: int
    model: str
    content: str = ""
    tokens_in: int = 0
    tokens_out: int = 0
    error: str | None = None

    def as_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "memberId": self.member_id,
            "label": self.label,
            "round": self.round,
            "model": self.model,
            "content": self.content,
            "tokensIn": self.tokens_in,
            "tokensOut": self.tokens_out,
        }
        if self.error is not None:
            out["error"] = self.error
        return out


@dataclass
class CouncilOutcome:
    """The complete result of a run — the raw data always, regardless of the output format."""

    content: str
    process_type: str = "parallel"
    output_format: str = "synthesis"
    turns: list[MemberTurn] = field(default_factory=list)
    synthesis: str | None = None
    agreements: list[str] = field(default_factory=list)
    disagreements: list[str] = field(default_factory=list)
    stances: dict[str, str] = field(default_factory=dict)
    consensus: float | None = None
    failed: list[str] = field(default_factory=list)
    sub_questions: list[str] = field(default_factory=list)
    sources: list[dict[str, Any]] = field(default_factory=list)
    tokens_in: int = 0
    tokens_out: int = 0
    cost: float = 0.0
    rounds_run: int = 0
    stopped_reason: str | None = None

    def as_dict(self) -> dict[str, Any]:
        """The shape that travels as ``ExecutionResult.council`` and lands in the transcript."""
        return {
            "processType": self.process_type,
            "outputFormat": self.output_format,
            "roundsRun": self.rounds_run,
            "turns": [t.as_dict() for t in self.turns],
            "synthesis": self.synthesis,
            "agreements": self.agreements,
            "disagreements": self.disagreements,
            "stances": self.stances,
            "consensus": self.consensus,
            "failed": self.failed,
            "subQuestions": self.sub_questions,
            "sources": self.sources,
            "budget": {
                "tokensIn": self.tokens_in,
                "tokensOut": self.tokens_out,
                "cost": round(self.cost, 6),
            },
            "stoppedReason": self.stopped_reason,
        }


# ── Execution ─────────────────────────────────────────────────────────────────


def _emit(emit: EventCallback | None, event: dict[str, Any]) -> None:
    if emit is None:
        return
    try:
        emit(event)
    except Exception:  # pragma: no cover - a broken callback must not fail the run
        logger.warning("council event callback failed", exc_info=True)


def _member_system_prompt(setup: ResolvedSetup, member: CouncilMember, base: list[str]) -> str:
    """The member's role via the prompt template registry (ADR-012, E3).

    ``promptRef`` includes a named template — the role text thus lives **once** and is used
    by every council, instead of being copied into every setup. ``systemPrompt`` remains possible as
    a
    direct statement; both together are allowed (template first).
    """
    ctx = setup_template_context(setup)
    parts = list(base)
    if member.prompt_ref:
        parts.append(render_prompt(f"{{{{> {member.prompt_ref} }}}}", ctx))
    if member.system_prompt:
        parts.append(render_prompt(member.system_prompt, ctx))
    if not member.prompt_ref and not member.system_prompt:
        parts.append(f"You are '{member.label}' on an advisory council.")
    parts.append(
        "Answer from your role, briefly and with reasons. Other roles answer independently of "
        "you — do not repeat what is obvious, but bring in your perspective."
    )
    parts.append(answer_instruction())
    return "\n\n".join(p for p in parts if p)


def _resolve_model(setup: ResolvedSetup, member: CouncilMember) -> str:
    model = member.model or setup.model_name
    if not model:
        raise ApiError(
            409,
            "SETUP_WITHOUT_MODEL",
            f"Council member '{member.id}' has no model and neither has the setup '{setup.slug}'",
        )
    return model


async def _run_member(
    setup: ResolvedSetup,
    member: CouncilMember,
    base_parts: list[str],
    messages: list[ChatMessage],
    round_no: int,
    emit: EventCallback | None,
) -> MemberTurn:
    """One member, one round. Errors are **returned**, not thrown (§4.4)."""
    if member.agent:
        return await _run_agent_member(member, messages, round_no, emit)
    model = _resolve_model(setup, member)
    turn = MemberTurn(member_id=member.id, label=member.label, round=round_no, model=model)
    _emit(
        emit,
        {
            "type": "council_member_start",
            "memberId": member.id,
            "label": member.label,
            "round": round_no,
            "model": model,
        },
    )
    system = _member_system_prompt(setup, member, base_parts)
    try:
        result = await factory.complete(
            model,
            [ChatMessage(role="system", content=system), *messages],
            member.temperature,
            member.max_tokens,
        )
    except ApiError as exc:
        turn.error = f"{exc.code}: {exc.message}"
    except Exception as exc:  # pragma: no cover - driver errors outside the ApiError chain
        logger.warning("council member %r failed", member.id, exc_info=True)
        turn.error = f"UNEXPECTED: {exc}"
    else:
        turn.content = result.content
        turn.tokens_in = result.tokens_in
        turn.tokens_out = result.tokens_out
    _emit(
        emit,
        {
            "type": "council_member_end",
            "memberId": member.id,
            "label": member.label,
            "round": round_no,
            "content": turn.content,
            "error": turn.error,
        },
    )
    return turn


async def _run_agent_member(
    member: CouncilMember,
    messages: list[ChatMessage],
    round_no: int,
    emit: EventCallback | None,
) -> MemberTurn:
    """An agent as a member (ADR-087): it gets the same messages as a model, but answers
    with its own profile and may use its tools. Its usage is in its
    run; the round counts the tokens for the council's budget along."""
    from app.agents.executor import execute_agent  # local: the executor imports the gateway
    from app.agents.registry import get_agent_registry

    turn = MemberTurn(
        member_id=member.id, label=member.label, round=round_no, model=f"agent:{member.agent}"
    )
    _emit(
        emit,
        {
            "type": "council_member_start",
            "memberId": member.id,
            "label": member.label,
            "round": round_no,
            "model": turn.model,
        },
    )
    agent = await get_agent_registry().get(member.agent or "")
    if agent is None:
        turn.error = f"AGENT_NOT_FOUND: Agent '{member.agent}' is missing or inactive"
    else:
        try:
            result = await execute_agent(agent, list(messages), trigger="council")
        except ApiError as exc:
            turn.error = f"{exc.code}: {exc.message}"
        except Exception as exc:  # pragma: no cover - driver errors outside the ApiError chain
            logger.warning("council agent member %r failed", member.id, exc_info=True)
            turn.error = f"UNEXPECTED: {exc}"
        else:
            turn.content = result.content
            turn.tokens_in = result.tokens_in
            turn.tokens_out = result.tokens_out
    _emit(
        emit,
        {
            "type": "council_member_end",
            "memberId": member.id,
            "label": member.label,
            "round": round_no,
            "content": turn.content,
            "error": turn.error,
        },
    )
    return turn


def _round_messages(
    question: list[ChatMessage], previous: list[MemberTurn], process_type: str
) -> list[ChatMessage]:
    """What a member sees in this round.

    ``parallel`` means: nothing from the others. Only the debate reveals the previous round —
    exactly
    that is the difference between the two procedures.
    """
    if process_type != "sequential_debate" or not previous:
        return question
    heard = "\n\n".join(
        f"### {t.label}\n{t.content}" for t in previous if t.content and t.error is None
    )
    if not heard:
        return question
    return [
        *question,
        ChatMessage(
            role="user",
            content=(
                "This is what the other members said in the previous round:\n\n"
                f"{heard}\n\n"
                "Respond to it: where do you agree, where do you disagree, and why? "
                "Change your position if an argument convinces you — that is not giving in, "
                "but the purpose of the deliberation."
            ),
        ),
    ]


DECOMPOSE_INSTRUCTION = """You split a complex question into sub-questions.

Answer EXCLUSIVELY with a JSON object of this form:
{"subQuestions": ["first sub-question", "second sub-question"]}

Each sub-question must be answerable on its own and cover an aspect of its own. Split only as far
as the question allows — two sound sub-questions are better than five artificial ones."""

#: The stance values are identifiers that Morfira counts and colors (`STANCES`) — they stay as they
#: are in every language; the prompt explains them.
SYNTHESIS_INSTRUCTION = """You summarize the deliberation of a council.

Answer EXCLUSIVELY with a JSON object of this form:
{
  "synthesis": "The merged answer to the original question, in prose.",
  "agreements": ["Point on which the members agree", "..."],
  "disagreements": ["Point on which they contradict each other", "..."],
  "stances": {"<member-id>": "zustimmend|ablehnend|geteilt|unklar"}
}

On "stances": assign EVERY member exactly one stance on the core question, using these fixed
values verbatim: "zustimmend" = agrees, "ablehnend" = disagrees, "geteilt" = partly/partly,
"unklar" only if the answer shows no recognizable stance. This assignment is counted — assign
carefully, not generously."""


def _parse_synthesis(
    text: str, member_ids: set[str]
) -> tuple[str | None, list[str], list[str], dict[str, str]]:
    """Reads the structured synthesis. On a format break: keep the text, discard the structure.

    The mode degrades deliberately here instead of failing — a deliberation whose result is
    available
    must not be lost because a model set the brackets wrong.
    """
    try:
        parsed = json.loads(strip_code_fence(text))
    except (json.JSONDecodeError, ValueError):
        return (text.strip() or None), [], [], {}
    if not isinstance(parsed, dict):
        return (text.strip() or None), [], [], {}

    synthesis = parsed.get("synthesis")
    agreements = parsed.get("agreements")
    disagreements = parsed.get("disagreements")
    stances_raw = parsed.get("stances")

    stances: dict[str, str] = {}
    if isinstance(stances_raw, dict):
        for key, value in stances_raw.items():
            member_id = str(key)
            stance = str(value).strip().lower()
            # Hallucinated members and invented stances drop out here — otherwise the
            # consensus number would count votes that nobody cast.
            if member_id in member_ids and stance in STANCES:
                stances[member_id] = stance

    return (
        str(synthesis).strip() if isinstance(synthesis, str) and synthesis.strip() else None,
        [str(a) for a in agreements if str(a).strip()] if isinstance(agreements, list) else [],
        [str(d) for d in disagreements if str(d).strip()]
        if isinstance(disagreements, list)
        else [],
        stances,
    )


def compute_consensus(stances: dict[str, str], members: tuple[CouncilMember, ...]) -> float | None:
    """Share of the votes that fall on the most frequent stance — weighted.

    Verifiable from the transcript: the stances are there, the weights in the configuration.
    ``unklar`` (unclear) deliberately does **not** count: a vote without a recognizable stance is no
    agreement, and counting it as such would flatter the consensus.

    ``None`` if no stance could be assigned — then there is no number, instead of an
    invented one. Whoever branches on it must handle this case.
    """
    weights = {m.id: (m.weight if m.weight > 0 else 0.0) for m in members}
    counted = {mid: s for mid, s in stances.items() if s != "unklar"}
    total = sum(weights.get(mid, 1.0) for mid in counted)
    if total <= 0:
        return None
    tally: dict[str, float] = {}
    for member_id, stance in counted.items():
        tally[stance] = tally.get(stance, 0.0) + weights.get(member_id, 1.0)
    return round(max(tally.values()) / total, 4)


#: The few words the council itself writes into an answer — a person reads them, so they follow
#: the answer language (AP9); everything else in the answer comes from the models.
_LABELS: dict[str, dict[str, str]] = {
    "round": {"de": "Runde", "en": "round"},
    "failed": {"de": "Ausgefallen", "en": "Failed"},
    "agreement": {"de": "Einigkeit", "en": "Agreement"},
    "dissent": {"de": "Dissens", "en": "Disagreement"},
    "weight": {"de": "Gewicht", "en": "weight"},
}


def _label(key: str) -> str:
    return _LABELS[key]["de" if is_german() else "en"]


def _format_raw(turns: list[MemberTurn]) -> str:
    blocks = []
    for turn in turns:
        if turn.error is not None:
            blocks.append(
                f"### {turn.label} ({_label('round')} {turn.round})\n"
                f"_{_label('failed')}: {turn.error}_"
            )
        else:
            blocks.append(f"### {turn.label} ({_label('round')} {turn.round})\n{turn.content}")
    return "\n\n".join(blocks)


def _format_comparison(outcome: CouncilOutcome) -> str:
    parts = []
    if outcome.synthesis:
        parts.append(outcome.synthesis)
    if outcome.agreements:
        parts.append(
            f"**{_label('agreement')}:**\n" + "\n".join(f"- {a}" for a in outcome.agreements)
        )
    if outcome.disagreements:
        parts.append(
            f"**{_label('dissent')}:**\n" + "\n".join(f"- {d}" for d in outcome.disagreements)
        )
    return "\n\n".join(parts) if parts else _format_raw(outcome.turns)


def _format_ranking(outcome: CouncilOutcome, members: tuple[CouncilMember, ...]) -> str:
    """Positions grouped by stance, within the group by weight."""
    by_id = {m.id: m for m in members}
    last_by_member: dict[str, MemberTurn] = {}
    for turn in outcome.turns:
        if turn.error is None:
            last_by_member[turn.member_id] = turn
    order = {stance: i for i, stance in enumerate(STANCES)}
    ranked = sorted(
        last_by_member.values(),
        key=lambda t: (
            order.get(outcome.stances.get(t.member_id, "unklar"), 99),
            -by_id[t.member_id].weight if t.member_id in by_id else 0.0,
        ),
    )
    lines = [
        f"{i + 1}. **{t.label}** ({outcome.stances.get(t.member_id, 'unklar')}, "
        f"{_label('weight')} {by_id[t.member_id].weight if t.member_id in by_id else 1.0:g})\n"
        f"{t.content}"
        for i, t in enumerate(ranked)
    ]
    head = outcome.synthesis or ""
    return "\n\n".join([p for p in [head, *lines] if p])


async def _knowledge_context(
    setup: ResolvedSetup, question: str, emit: EventCallback | None
) -> tuple[str, list[dict]]:
    """The council's shared state of knowledge — searched once, given to all roles.

    Without this, a council setup **accepted** the collections but never evaluated them: the
    roles deliberated on house data they had never seen, and nobody got a message.

    Once instead of per member: a council should argue about the **same** state of affairs, not
    about excerpts of its own — and n identical searches would be a waste anyway.

    The permissions are enforced not by this function but by ``retrieve`` itself: it reads the
    request-bound principal (ADR-018, fail-closed). A council thereby sees exactly what
    the caller may see — without identity only what is public, never the server's permissions.
    """
    if not setup.collections:
        return "", []
    context, sources = await retrieve_for_setup(setup, question, None)
    _emit(emit, {"type": "council_context", "sources": len(sources)})
    return context, sources


async def _decompose(
    setup: ResolvedSetup, config: CouncilConfig, question: str, emit: EventCallback | None
) -> list[str]:
    """Splits the question into sub-questions (``hierarchical``).

    **Deterministic, not agentic** — that is the answer to the obvious alternative of
    using Core's agent hierarchy (ADR-008) for this: there the agent *decides* whom it asks
    and whether at all. Here it is fixed beforehand that the question is split and that **every**
    sub-question is
    handled by **every** member. A model that cuts the round short because the first
    answer is enough to it would be no council.

    If the split fails, the function returns an **empty** list: the run then behaves
    like ``parallel``, instead of failing — and the transcript claims no split that did not
    take place.
    """
    model = config.moderator_model or setup.model_name or config.members[0].model
    if not model:
        return []
    try:
        result = await factory.complete(
            model,
            [
                ChatMessage(
                    role="system", content=f"{DECOMPOSE_INSTRUCTION}\n\n{answer_instruction()}"
                ),
                ChatMessage(role="user", content=question),
            ],
            0.0,
            None,
        )
    except ApiError as exc:
        logger.warning("council decomposition failed for %r: %s", setup.slug, exc.message)
        return []

    try:
        parsed = json.loads(strip_code_fence(result.content))
    except (json.JSONDecodeError, ValueError):
        return []
    raw = parsed.get("subQuestions") if isinstance(parsed, dict) else None
    if not isinstance(raw, list):
        return []
    subs = [str(q).strip() for q in raw if str(q).strip()]
    # The split multiplies the effort a second time (sub-questions × members × rounds).
    # Without this cap, the model alone would decide the cost of the run.
    subs = subs[:MAX_SUB_QUESTIONS]
    if not subs:
        return []
    _emit(emit, {"type": "council_decomposed", "subQuestions": subs})
    return subs


async def _log_run(
    setup: ResolvedSetup,
    question: str,
    outcome: CouncilOutcome | None,
    error: str | None,
    duration_ms: int,
    member_count: int,
) -> None:
    """Writes the run transcript — fault tolerant like ``_log_run`` for the agent.

    A transcript error must not topple a finished result: the deliberation has taken place
    and is paid for. The error becomes visible in the log.
    """
    run_id = uuid.uuid4()
    try:
        async with get_session_factory()() as session:
            session.add(
                CouncilRun(
                    id=run_id,
                    setup_slug=setup.slug,
                    question=question[:2000],
                    answer=(outcome.content[:4000] if outcome else None),
                    process_type=(outcome.process_type if outcome else "parallel"),
                    rounds_run=(outcome.rounds_run if outcome else 0),
                    member_count=member_count,
                    failed_count=(len(outcome.failed) if outcome else member_count),
                    consensus=(outcome.consensus if outcome else None),
                    tokens_in=(outcome.tokens_in if outcome else 0),
                    tokens_out=(outcome.tokens_out if outcome else 0),
                    cost=(outcome.cost if outcome else 0.0),
                    duration_ms=duration_ms,
                    status=_run_status(outcome, error),
                    error=error,
                    protocol=(outcome.as_dict() if outcome else {}),
                    **stamp(),
                )
            )
            await session.commit()
    except Exception:
        logger.warning("failed to log council run for %r", setup.slug, exc_info=True)
        return
    note_booking("council_runs", run_id)


def _run_status(outcome: CouncilOutcome | None, error: str | None) -> str:
    """``partial`` is no failure, but also not a clean run — the distinction is the
    reason why anyone looks at the transcript."""
    if error is not None or outcome is None:
        return "error"
    if outcome.failed or outcome.stopped_reason is not None:
        return "partial"
    return "ok"


async def run_council(
    setup: ResolvedSetup,
    invocation: SetupInvocation,
    emit: EventCallback | None = None,
) -> CouncilOutcome:
    """Executes a council run and returns the complete result."""
    config = parse_council_config(setup.config)
    # Before the first model call, not after: an exhausted budget should not trigger the multiplier
    # at all. The routers already check the global budget at the common
    # entrance (ADR-011); here the limit of this one council is added (ADR-013 scope).
    blocked = await budgets.block_reason_for_council(setup.slug)
    if blocked is not None:
        raise ApiError(429, "BUDGET_EXCEEDED", blocked)
    base_parts = build_system_parts(setup)
    member_ids = {m.id for m in config.members}
    outcome = CouncilOutcome(
        content="", process_type=config.process_type, output_format=config.output_format
    )
    question = next(
        (m.text_content() for m in reversed(invocation.messages) if m.role == "user"), ""
    )
    started = time.monotonic()
    knowledge, sources = await _knowledge_context(setup, question, emit)
    if knowledge:
        # The same template key as in `rag` mode: an operator who adjusts the embedding of the
        # context should do so once and not per mode.
        template = get_settings_service().get_str("rag_system_prompt", "Context:\n{{context}}")
        rendered = render_prompt(
            template.replace("{context}", "{{context}}"),
            setup_template_context(setup, context=knowledge),
        )
        base_parts = [*base_parts, rendered]
    outcome.sources = sources

    async with span(
        "council.run",
        kind="council",
        setup=setup.slug,
        process=config.process_type,
        members=len(config.members),
    ) as sp:
        # `hierarchical` splits first; every sub-question is then handled by every member.
        # The sub-questions replace the round axis — split *and* debate on top of each other would
        # be
        # sub-questions × rounds × members calls for one question.
        sub_questions: list[str] = []
        if config.process_type == "hierarchical":
            sub_questions = await _decompose(setup, config, question, emit)
            outcome.sub_questions = sub_questions

        rounds = len(sub_questions) if sub_questions else config.max_rounds
        previous: list[MemberTurn] = []
        for round_no in range(1, rounds + 1):
            if sub_questions:
                sub = sub_questions[round_no - 1]
                messages = [
                    *invocation.messages,
                    ChatMessage(
                        role="user",
                        content=f"Work exclusively on this aspect of the question:\n{sub}",
                    ),
                ]
            else:
                messages = _round_messages(list(invocation.messages), previous, config.process_type)
            _emit(emit, {"type": "council_round_start", "round": round_no, "of": rounds})
            # Failure tolerance (§4.4): `_run_member` does not throw, it returns a turn with
            # `error`. A `gather` without `return_exceptions` therefore suffices — and a real
            # programming error stays visible, instead of vanishing in a catch-all except.
            turns = await asyncio.gather(
                *(
                    _run_member(setup, member, base_parts, messages, round_no, emit)
                    for member in config.members
                )
            )
            outcome.turns.extend(turns)
            outcome.rounds_run = round_no
            previous = list(turns)

            stop = await _budget_stop_reason(config, outcome)
            if stop is not None:
                outcome.stopped_reason = stop
                _emit(emit, {"type": "council_budget_stop", "reason": stop})
                break

        outcome.failed = sorted({t.member_id for t in outcome.turns if t.error is not None})
        if len(outcome.failed) == len(config.members):
            # Not a single member answered — that is no partial result, that is a
            # failure. Delivering it as an empty answer would hide it. It is logged
            # anyway: the total failure is precisely the row one looks for later.
            await _account(outcome)
            message = f"No member of the council '{setup.slug}' answered"
            await _log_run(
                setup,
                question,
                outcome,
                message,
                int((time.monotonic() - started) * 1000),
                len(config.members),
            )
            raise ApiError(502, "COUNCIL_ALL_MEMBERS_FAILED", message)

        await _synthesize(setup, config, invocation, outcome, member_ids, emit)
        outcome.content = _render_output(config, outcome)
        await _account(outcome)
        sp.set("tokens_in", outcome.tokens_in)
        sp.set("tokens_out", outcome.tokens_out)
        sp.set("failed", len(outcome.failed))
        if outcome.consensus is not None:
            sp.set("consensus", outcome.consensus)
    # The transcript carries this run's usage — the council budget scope reads it
    # from here, not from `chat_history` (which would get nothing without the caller's
    # `session_id`).
    await _log_run(
        setup,
        question,
        outcome,
        None,
        int((time.monotonic() - started) * 1000),
        len(config.members),
    )
    # Like the agent executor catches up on its budget's warning threshold itself: without this
    # call, a council budget's threshold would only be noticed on the next run.
    try:
        await budgets.evaluate_and_alert(council_setup=setup.slug)
    except Exception:  # pragma: no cover - alerting must not fail a finished result
        logger.warning("council budget evaluation failed for %r", setup.slug, exc_info=True)
    return outcome


async def _account(outcome: CouncilOutcome) -> None:
    outcome.tokens_in = sum(t.tokens_in for t in outcome.turns)
    outcome.tokens_out = sum(t.tokens_out for t in outcome.turns)
    outcome.cost = await budgets.cost_of_usage(
        [(t.model, t.tokens_in, t.tokens_out) for t in outcome.turns]
    )


async def _budget_stop_reason(config: CouncilConfig, outcome: CouncilOutcome) -> str | None:
    """Applies between the rounds — the place where an abort still leaves a result.

    Aborting in the middle of a round would achieve nothing: the round's calls are already running,
    their
    cost has been incurred. The next cut that saves anything is the next round.
    """
    if config.budget.max_tokens is None and config.budget.max_cost_units is None:
        return None
    await _account(outcome)
    if config.budget.max_tokens is not None:
        used = outcome.tokens_in + outcome.tokens_out
        if used >= config.budget.max_tokens:
            return f"Token-Budget erreicht ({used}/{config.budget.max_tokens})"
    if config.budget.max_cost_units is not None and outcome.cost >= config.budget.max_cost_units:
        return f"Kosten-Budget erreicht ({outcome.cost:.4f}/{config.budget.max_cost_units})"
    return None


async def _synthesize(
    setup: ResolvedSetup,
    config: CouncilConfig,
    invocation: SetupInvocation,
    outcome: CouncilOutcome,
    member_ids: set[str],
    emit: EventCallback | None,
) -> None:
    """Merges the voices — except for ``raw``, where exactly that is not wanted."""
    if config.output_format == "raw" and not config.moderator_enabled:
        return

    model = config.moderator_model or setup.model_name
    if not model:
        model = next((t.model for t in outcome.turns if t.error is None), None)
    if not model:  # pragma: no cover - ruled out by the all-failed check above
        return

    ctx = setup_template_context(setup)
    instruction = f"{SYNTHESIS_INSTRUCTION}\n\n{answer_instruction()}"
    if config.moderator_prompt_ref:
        instruction = (
            render_prompt(f"{{{{> {config.moderator_prompt_ref} }}}}", ctx) + "\n\n" + instruction
        )

    question = next(
        (m.text_content() for m in reversed(invocation.messages) if m.role == "user"), ""
    )
    transcript = _format_raw(outcome.turns)
    member_list = ", ".join(f"{m.id} ({m.label})" for m in config.members)
    # With `hierarchical` a “round” is a sub-question. Without this note the synthesis would merge
    # answers to different questions, as if they were different opinions on one.
    structure = ""
    if outcome.sub_questions:
        aufzaehlung = "\n".join(f"{i + 1}. {q}" for i, q in enumerate(outcome.sub_questions))
        structure = (
            f"\n\nThe question was split into sub-questions; “{_label('round')} N” below means "
            "sub-question N:\n"
            f"{aufzaehlung}"
        )
    _emit(emit, {"type": "council_synthesis_start", "model": model})

    try:
        result = await factory.complete(
            model,
            [
                ChatMessage(role="system", content=instruction),
                ChatMessage(
                    role="user",
                    content=(
                        f"Original question:\n{question}{structure}\n\n"
                        f"Members: {member_list}\n\n"
                        f"Deliberation:\n{transcript}"
                    ),
                ),
            ],
            0.0,
            None,
        )
    except ApiError as exc:
        # The synthesis is the head of the run, not its heart: if it fails, the
        # individual voices stay valid. The caller gets them as `raw` and sees the reason.
        logger.warning("council synthesis failed for %r: %s", setup.slug, exc.message)
        outcome.stopped_reason = outcome.stopped_reason or f"Synthesis failed: {exc.code}"
        return

    outcome.turns.append(
        MemberTurn(
            member_id="__synthesis__",
            label="Synthese",
            round=outcome.rounds_run,
            model=model,
            content=result.content,
            tokens_in=result.tokens_in,
            tokens_out=result.tokens_out,
        )
    )
    synthesis, agreements, disagreements, stances = _parse_synthesis(result.content, member_ids)
    outcome.synthesis = synthesis
    outcome.agreements = agreements
    outcome.disagreements = disagreements
    outcome.stances = stances
    outcome.consensus = compute_consensus(stances, config.members)
    _emit(
        emit,
        {
            "type": "council_synthesis_end",
            "consensus": outcome.consensus,
            "agreements": agreements,
            "disagreements": disagreements,
        },
    )


def _render_output(config: CouncilConfig, outcome: CouncilOutcome) -> str:
    """The text that a caller sees who reads only ``content`` (building block 2)."""
    if config.output_format == "raw":
        return _format_raw([t for t in outcome.turns if t.member_id != "__synthesis__"])
    if config.output_format == "structured_comparison":
        return _format_comparison(outcome)
    if config.output_format == "ranking":
        return _format_ranking(outcome, config.members)
    return outcome.synthesis or _format_raw(outcome.turns)
