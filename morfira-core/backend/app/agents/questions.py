"""ADR-117 — an agent asks the person responsible for it.

A run from a schedule, a workflow or an element had no one to ask: the agent guessed or gave up.
Now it may call ``ask_responsible``. The run **ends** with the question — it holds no slot in the
run register while a human thinks — and the question waits in Morfira's oversight for the person
responsible for the agent. Their answer starts a follow-up run (trigger ``answer``) that is told
the task, the question and the answer, and that names the asking run as its predecessor.

Only a root run of a team agent with a responsible person asks: a sub-agent reports to its parent,
and a personal agent has its owner in the conversation (``apps_ask_choice``, Apps ADR 0580).
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select, update

from app.agents.run_context import current_run_handle
from app.autonomy.audit import audit
from app.autonomy.events import EVENT_QUESTION_ASKED, emit_event
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Agent, AgentQuestion
from app.db.settings_service import get_settings_service
from app.pluginkernel.contracts import ToolCategory, ToolResult
from app.prompts.language import is_german
from app.tools.binder import BoundTool

logger = logging.getLogger(__name__)

TOOL_NAME = "ask_responsible"
#: ``ToolResult.data`` key: the run asked and ends here (the executor reads it).
QUESTION_ASKED = "question_asked"
CHOICES_MIN, CHOICES_MAX = 2, 5
QUESTION_MAX = 1000
ANSWER_MAX = 2000

OPEN, ANSWERED, EXPIRED, WITHDRAWN = "open", "answered", "expired", "withdrawn"

#: What the asking run answers — fixed, in the language of the person (like ``access_denied``).
ASKED_ANSWERS = {
    "de": "Ich habe eine Rückfrage an {who} gestellt und mache weiter, sobald die Antwort da ist: "
    "{question}",
    "en": "I asked {who} a question and will continue once the answer is in: {question}",
}


def asked_answer(question: str, who: str) -> str:
    return ASKED_ANSWERS["de" if is_german() else "en"].format(who=who, question=question)


def _clean_choices(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    seen: list[str] = []
    for item in raw:
        text = str(item).strip()[:200]
        if text and text not in seen:
            seen.append(text)
    return seen


def make_question_tool(agent: Any, task: str) -> BoundTool:
    """The tool of a root run. ``task`` is the run's task — the follow-up continues it."""

    async def run(args: dict[str, Any]) -> ToolResult:
        question = str(args.get("question") or "").strip()
        if not question:
            return ToolResult(error=True, content="A question is required.")
        if len(question) > QUESTION_MAX:
            return ToolResult(error=True, content=f"Ask in at most {QUESTION_MAX} characters.")
        choices = _clean_choices(args.get("choices"))
        if choices and not CHOICES_MIN <= len(choices) <= CHOICES_MAX:
            return ToolResult(
                error=True,
                content=f"Offer {CHOICES_MIN} to {CHOICES_MAX} answers, or none for free text.",
            )
        handle = current_run_handle.get()
        if handle is None:
            return ToolResult(error=True, content="Questions can only be asked during a run.")
        ttl = get_settings_service().get_int("approval_ttl_hours", 72)
        async with get_session_factory()() as session:
            row = AgentQuestion(
                agent_id=agent.id,
                run_id=handle.run_id,
                question=question,
                choices=choices,
                asked_of=agent.responsible,
                started_by=handle.started_by,
                task=task[:4000],
                tainted=bool(handle.befleckt),
                status=OPEN,
                expires_at=datetime.now(UTC) + timedelta(hours=ttl),
            )
            session.add(row)
            await session.commit()
            question_id = str(row.id)
        audit(
            "question_asked", question_id=question_id, agent=agent.name, asked_of=agent.responsible
        )
        await emit_event(
            EVENT_QUESTION_ASKED,
            {
                "question_id": question_id,
                "agent": agent.name,
                "responsible": agent.responsible,
                "question": question[:300],
            },
        )
        return ToolResult(
            content=(
                f"Your question was sent to {agent.responsible}. Stop here: do not call another "
                "tool and do not guess the answer. You will be started again with the answer."
            ),
            data={QUESTION_ASKED: question_id, "question": question},
        )

    return BoundTool(
        name=TOOL_NAME,
        # It leaves something for a human — in a dry run it is recorded, not asked (ADR-114).
        category=ToolCategory.INTERNAL_WRITE,
        description=(
            "Ask the person responsible for you when you cannot continue without a decision or a "
            "fact only they know — instead of guessing. Your run ends with the question; you are "
            "started again with the answer. Offer 2 to 5 short answers in `choices` when the "
            "decision is between known options, otherwise leave it out for a free-text answer. "
            "Ask once, precisely, with what you already found."
        ),
        parameters_schema={
            "type": "object",
            "properties": {
                "question": {"type": "string", "description": "The question, self-contained."},
                "choices": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "2 to 5 answers to choose from (optional).",
                },
            },
            "required": ["question"],
        },
        run=run,
    )


def serialize(row: AgentQuestion, agent_name: str | None) -> dict[str, Any]:
    def iso(value: datetime | None) -> str | None:
        if value is None:
            return None
        return (value if value.tzinfo else value.replace(tzinfo=UTC)).isoformat()

    return {
        "id": str(row.id),
        "agent": agent_name,
        "run_id": str(row.run_id),
        "question": row.question,
        "choices": list(row.choices or []),
        "responsible": row.asked_of,
        "started_by": row.started_by,
        "status": row.status,
        "answer": row.answer,
        "answered_by": row.answered_by,
        "answered_at": iso(row.answered_at),
        "followup_run_id": str(row.followup_run_id) if row.followup_run_id else None,
        "expires_at": iso(row.expires_at),
        "created_at": iso(row.created_at),
    }


async def list_questions(status: str | None = OPEN, limit: int = 200) -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        query = (
            select(AgentQuestion, Agent.name)
            .join(Agent, Agent.id == AgentQuestion.agent_id)
            .order_by(AgentQuestion.created_at.desc())
            .limit(limit)
        )
        if status:
            query = query.where(AgentQuestion.status == status)
        rows = (await session.execute(query)).all()
    return [serialize(row, name) for row, name in rows]


def followup_task(row: AgentQuestion, answer: str, by: str) -> tuple[list[tuple[str, str]], str]:
    """History and question of the follow-up run — model-facing, therefore English (ADR-112)."""
    history = [
        ("user", row.task or "(no task text)"),
        ("assistant", f"I asked {row.asked_of}: {row.question}"),
    ]
    question = (
        f"{by} answered your question “{row.question}”: {answer}\n"
        "Continue the task with this answer. Do not ask the same question again."
    )
    return history, question


async def answer(question_id: uuid.UUID, text: str, by: str) -> tuple[AgentQuestion, str]:
    """Records the answer — exactly once (conditional UPDATE, like ``approvals.decide``). Returns
    the row and the agent's name; starting the follow-up is the caller's (the bridge)."""
    text = text.strip()
    if not text:
        raise ApiError(400, "ANSWER_REQUIRED", "An answer is required")
    if len(text) > ANSWER_MAX:
        raise ApiError(400, "ANSWER_TOO_LONG", f"Answer in at most {ANSWER_MAX} characters")
    now = datetime.now(UTC)
    async with get_session_factory()() as session:
        row = await session.get(AgentQuestion, question_id)
        if row is None:
            raise ApiError(404, "QUESTION_NOT_FOUND", f"Question {question_id} not found")
        if row.choices and text not in row.choices:
            raise ApiError(400, "ANSWER_NOT_A_CHOICE", "Choose one of the offered answers")
        changed = await session.execute(
            update(AgentQuestion)
            .where(AgentQuestion.id == question_id, AgentQuestion.status == OPEN)
            .values(status=ANSWERED, answer=text, answered_by=by[:200], answered_at=now)
        )
        await session.commit()
        if int(getattr(changed, "rowcount", 0) or 0) != 1:
            await session.refresh(row)
            raise ApiError(409, "QUESTION_NOT_OPEN", f"Question is '{row.status}'")
        await session.refresh(row)
        agent = await session.get(Agent, row.agent_id)
        name = agent.name if agent is not None else ""
    audit("question_answered", question_id=str(question_id), answered_by=by)
    return row, name


async def note_followup(question_id: uuid.UUID, run_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        await session.execute(
            update(AgentQuestion)
            .where(AgentQuestion.id == question_id)
            .values(followup_run_id=run_id)
        )
        await session.commit()


async def reopen(question_id: uuid.UUID) -> None:
    """The follow-up could not start (agent paused, switched off) — the question waits again."""
    async with get_session_factory()() as session:
        await session.execute(
            update(AgentQuestion)
            .where(AgentQuestion.id == question_id, AgentQuestion.status == ANSWERED)
            .values(status=OPEN, answer=None, answered_by=None, answered_at=None)
        )
        await session.commit()


async def expire_due() -> int:
    """Open questions past their deadline expire — like approvals (``approval_ttl_hours``)."""
    async with get_session_factory()() as session:
        changed = await session.execute(
            update(AgentQuestion)
            .where(AgentQuestion.status == OPEN, AgentQuestion.expires_at < datetime.now(UTC))
            .values(status=EXPIRED)
        )
        await session.commit()
    return int(getattr(changed, "rowcount", 0) or 0)


async def withdraw_for_run(run_id: uuid.UUID) -> int:
    """A cancelled run takes its open question back (ADR-085, like its approvals)."""
    async with get_session_factory()() as session:
        changed = await session.execute(
            update(AgentQuestion)
            .where(AgentQuestion.run_id == run_id, AgentQuestion.status == OPEN)
            .values(status=WITHDRAWN)
        )
        await session.commit()
    return int(getattr(changed, "rowcount", 0) or 0)
