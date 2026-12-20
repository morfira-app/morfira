"""Shared chat history persistence for gateway and setup endpoints.

**A history belongs to the identity it was created under (ADR-026, ADR-035).** The
session API used to read and delete every history whose `session_id` someone knew — and the ID
is no secret: it travels with every request and the client picks it freely. That is why
rows are filtered **per row** by owner here, not per session: Two people who happen to use the same
ID still do not share a conversation by that."""

import logging
import uuid
from typing import Any

from sqlalchemy import ColumnElement, and_, false, select, update

from app.autonomy.usage_context import (
    SOURCE_INTERNAL,
    current_request_id,
    current_source,
    note_booking,
)
from app.db.database import get_session_factory
from app.db.models import ChatHistory
from app.knowledge.acl import current_end_user, current_principal, enforces
from app.pluginkernel.contracts import ChatMessage

logger = logging.getLogger(__name__)

#: Role of a deleted entry. Deleting removes the **text**, not the bookkeeping: A
#: day's usage is derived from `chat_history` (ADR-013, `budgets._usage`), and a
#: real `DELETE` would reset the budget as a side effect — whoever had used up their daily quota
#: deleted their sessions and kept asking. Model, tokens and timestamp stay until the
#: retention (`chat_history_retention_days`) removes the row anyway.
ERASED_ROLE = "erased"


#: Session ID of a booking without a session (ADR-039). No client picks it — the parentheses
#: and the space do not occur in any generated ID.
SESSIONLESS_ID = "(ohne Sitzung)"


def internal_session_id(origin: str) -> str:
    """Session ID of an **internal** booking (ADR-070): ``(intern: optimizer)`` etc.

    Like `SESSIONLESS_ID` in a form no client picks; the origin stays readable in
    `chat_history` that way, without a column for it.
    """
    return f"(intern: {origin})"


async def book_exchange(
    session_id: str | None,
    model: str,
    messages: list[ChatMessage],
    answer: str,
    tokens_in: int | None,
    tokens_out: int | None,
    *,
    usage_logged_in: str | None = None,
) -> None:
    """Book one exchange of the gateway — **with or without** a session (ADR-039).

    Before, every call site had `if session_id: persist_exchange(...)`, and the usage of a
    call without a session was invisible to every budget — that is, the usage of almost every
    machine caller. With a session the conversation is stored as before. Without a session
    **only the booking** remains: a row without text in the form of an erased entry
    (`ERASED_ROLE`), which every reading place already hides — the caller did not ask for a
    history, so none is created.

    `usage_logged_in` says that the mode booked its usage itself (`agent_runs`,
    `council_runs`); without a session there is then nothing left to do.
    """
    if session_id:
        await persist_exchange(
            session_id,
            model,
            messages,
            answer,
            tokens_in,
            tokens_out,
            usage_logged_in=usage_logged_in,
        )
        return
    if usage_logged_in is not None:
        return
    await _book_only(SESSIONLESS_ID, model, tokens_in, tokens_out)


async def book_usage(
    origin: str, model: str, tokens_in: int | None, tokens_out: int | None
) -> None:
    """Book an **internal** model call — without a conversation, only the usage (ADR-070).

    For callers outside the gateways and run logs (instruction optimizer, ACE,
    LLM judge, eval runs): Until ADR-070 they called `factory.complete` and booked nothing —
    the budget did not see them, nor did the overview. It is booked like a booking without a
    session (`ERASED_ROLE`, no text), under `internal_session_id(origin)`, and afterwards the
    budgets are evaluated as after any gateway call. Never raises: A booking must not tip the
    result over.
    """
    await _book_only(
        internal_session_id(origin),
        model,
        tokens_in,
        tokens_out,
        source=f"{SOURCE_INTERNAL}:{origin}",
    )


async def _book_only(
    session_id: str,
    model: str,
    tokens_in: int | None,
    tokens_out: int | None,
    *,
    source: str | None = None,
) -> None:
    row_id = uuid.uuid4()
    try:
        async with get_session_factory()() as session:
            session.add(
                ChatHistory(
                    id=row_id,
                    session_id=session_id,
                    end_user=current_end_user.get(),
                    role=ERASED_ROLE,
                    content="",
                    model=model,
                    tokens_in=tokens_in,
                    tokens_out=tokens_out,
                    # Origin and ID (ADR-071): an internal booking names its origin
                    # itself, every other one takes the one of the call.
                    source=source or current_source(),
                    request_id=current_request_id(),
                )
            )
            await session.commit()
    except Exception:
        logger.warning("failed to record usage", exc_info=True)
        return
    note_booking("chat_history", row_id)
    await _evaluate_budgets(None)


async def _evaluate_budgets(mcp_client: str | None) -> None:
    # Re-evaluate global cost/token budgets now that usage is committed (ADR-013).
    try:
        from app.autonomy import budgets

        await budgets.evaluate_and_alert(mcp_client=mcp_client)
    except Exception:
        logger.warning("failed to evaluate budgets after exchange", exc_info=True)


async def persist_exchange(
    session_id: str,
    model: str,
    messages: list[ChatMessage],
    answer: str,
    tokens_in: int | None,
    tokens_out: int | None,
    mcp_client: str | None = None,
    usage_logged_in: str | None = None,
) -> None:
    """Writes the exchange into the history and then re-evaluates the budgets.

    `mcp_client` names the foreign access when the exchange came through the MCP server — otherwise
    the warning threshold of **its** budget would never fire, because only the global budgets would
    be re-evaluated and an exhausted access budget would only be noticed at the next call.
    """
    last_user = next((m for m in reversed(messages) if m.role == "user"), None)
    # Whoever asked belongs to the history (ADR-026). Without an identity it stays NULL — later only
    # an unrestricted principal harvests from it.
    besitzer = current_end_user.get()
    source = current_source()
    request_id = current_request_id()
    answer_id = uuid.uuid4()
    try:
        async with get_session_factory()() as session:
            if last_user is not None:
                session.add(
                    ChatHistory(
                        session_id=session_id,
                        end_user=besitzer,
                        role="user",
                        content=last_user.content,
                        model=model,
                        source=source,
                        request_id=request_id,
                    )
                )
            session.add(
                ChatHistory(
                    id=answer_id,
                    session_id=session_id,
                    end_user=besitzer,
                    role="assistant",
                    content=answer,
                    model=model,
                    tokens_in=tokens_in,
                    tokens_out=tokens_out,
                    usage_logged_in=usage_logged_in,
                    source=source,
                    request_id=request_id,
                )
            )
            await session.commit()
    except Exception:
        # History persistence must never break the answer.
        logger.warning("failed to persist chat history", exc_info=True)
        return
    # The row only counts if no run log already carries the usage (ADR-039).
    if usage_logged_in is None:
        note_booking("chat_history", answer_id)
    await _evaluate_budgets(mcp_client)


def visible_to_caller() -> ColumnElement[bool] | None:
    """Which history rows the caller may see — `None` means: all.

    Administration and system context (unrestricted principal) see everything. A person sees what
    was created under **their** identity. Without an identity — a key without `act_as`, an
    MCP access, a request without `X-End-User` — there is nobody something could belong to: rows
    without
    an owner (NULL) come from all identity-less callers at once, and "yours" would also be
    those of every other access. Such callers therefore see nothing.
    """
    if not enforces(current_principal.get()):
        return None
    besitzer = current_end_user.get()
    if not besitzer:
        return false()  # empty instead of "everything"
    return ChatHistory.end_user == besitzer


async def session_history(session_id: str) -> list[dict[str, Any]]:
    """The history of a session, as far as it belongs to the caller.

    A foreign session looks like an unknown one (empty list) — a separate error would be
    the information "this session exists" (same consideration as `NO_ANSWER_TO_HARVEST`,
    ADR-026)."""
    query = select(ChatHistory).where(
        ChatHistory.session_id == session_id, ChatHistory.role != ERASED_ROLE
    )
    eigene = visible_to_caller()
    if eigene is not None:
        query = query.where(eigene)
    async with get_session_factory()() as session:
        rows = (await session.execute(query.order_by(ChatHistory.created_at))).scalars().all()
    return [
        {
            "role": row.role,
            "content": row.content,
            "model": row.model,
            "tokens_in": row.tokens_in,
            "tokens_out": row.tokens_out,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
        for row in rows
    ]


async def erase_session(session_id: str) -> None:
    """Deletes the text of a session's own rows; the bookkeeping stays (`ERASED_ROLE`).

    Foreign rows stay untouched, and silently: Deleting is idempotent, and what does not
    belong to the caller does not exist for them."""
    bedingung = and_(ChatHistory.session_id == session_id, ChatHistory.role != ERASED_ROLE)
    eigene = visible_to_caller()
    if eigene is not None:
        bedingung = and_(bedingung, eigene)
    async with get_session_factory()() as session:
        await session.execute(
            update(ChatHistory).where(bedingung).values(content="", role=ERASED_ROLE)
        )
        await session.commit()
