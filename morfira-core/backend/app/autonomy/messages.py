"""Message pool: async agent↔agent and human↔agent communication."""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import Message


def _out(row: Message) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "sender": row.sender,
        "recipient": row.recipient,
        "subject": row.subject,
        "body": row.body,
        "read_at": row.read_at.isoformat() if row.read_at else None,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


async def send_message(sender: str, recipient: str, subject: str, body: str) -> str:
    async with get_session_factory()() as session:
        row = Message(sender=sender, recipient=recipient, subject=subject[:200], body=body)
        session.add(row)
        await session.commit()
        return str(row.id)


async def list_messages(
    recipient: str | None = None, unread_only: bool = False, limit: int = 50
) -> list[dict[str, Any]]:
    query = select(Message).order_by(Message.created_at.desc()).limit(limit)
    if recipient is not None:
        query = query.where(Message.recipient == recipient)
    if unread_only:
        query = query.where(Message.read_at.is_(None))
    async with get_session_factory()() as session:
        rows = (await session.execute(query)).scalars().all()
    return [_out(row) for row in rows]


async def unread_for(recipient: str, limit: int = 10) -> list[Message]:
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(Message)
                .where(Message.recipient == recipient, Message.read_at.is_(None))
                .order_by(Message.created_at)
                .limit(limit)
            )
        ).scalars()
        return list(rows.all())


async def mark_read(message_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(Message, message_id)
        if row is not None and row.read_at is None:
            row.read_at = datetime.now(UTC)
            await session.commit()
