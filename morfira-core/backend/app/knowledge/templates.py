"""Templates and daily notes (K10) — recurring structure without a second store.

Three decisions carry this module:

**A template is a note.** It lives in a folder (setting ``notes_template_folder``, default
``Vorlagen``) and is written with the same editor as everything else. A table of its own would
have needed a second maintenance interface, a second permission check and a second path into the
export — for text that is already a first-class citizen of the system. This way a template
travels with the export (K12), shows up in search and can be linked.

**The placeholder dialect is the existing one.** ``{{date}}``, ``{{time}}``, ``{{principal}}`` are
resolved by the prompts' render engine (``app/prompts/engine.py``, ADR-012) — no second
``str.replace`` alongside. Unknown placeholders **stay**: a ``{{…}}`` in a code block is content,
not an order, and a typo should be noticed instead of swallowing text.

**The daily note is idempotent.** Opened twice means one note, not two — and the template
takes effect **only on creation**. If it were applied again on every call, the day would
overwrite with every opening what one wrote into it in the morning.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document
from app.db.settings_service import get_settings_service
from app.knowledge.acl import current_end_user, current_principal, scope_allows
from app.knowledge.notes import append_to_note, create_note, get_note, slugify
from app.knowledge.retriever import get_collection_by_name
from app.prompts.engine import TemplateContext, render

#: Folder whose notes count as templates.
TEMPLATE_FOLDER = "notes_template_folder"
#: Folder of the daily notes.
DAILY_FOLDER = "notes_daily_folder"
#: `strftime` pattern for the title of a daily note.
DAILY_TITLE_FORMAT = "notes_daily_title_format"
#: Title of the template from which a new daily note arises (empty = without a template).
DAILY_TEMPLATE = "notes_daily_template"
#: Time zone in which "today" is determined.
DAILY_TIMEZONE = "notes_daily_timezone"

#: Weekdays for `{{weekday}}`. Deliberately as a table and not via `strftime("%A")`: that depends
#: on the process locale and would deliver "Thursday" in a note whose other text is German. Core's
#: user-facing texts are German throughout (convention); once Core gets multilingualism,
#: this becomes a lookup by language — the call site stays the same.
WEEKDAYS = (
    "Montag",
    "Dienstag",
    "Mittwoch",
    "Donnerstag",
    "Freitag",
    "Samstag",
    "Sonntag",
)


def _setting(key: str, default: str) -> str:
    return (get_settings_service().get_str(key, default) or default).strip()


def day_zone() -> ZoneInfo:
    """Time zone for the day boundary.

    Everywhere else in the system a day is a UTC billing window (budgets, heartbeats) — there
    that is right. The daily note, on the other hand, is the day of a **human**: whoever jots
    something down at 00:30 in Berlin means today and not yesterday. Hence a setting of its own;
    the default stays UTC, so that nothing silently shifts without anyone doing anything."""
    name = _setting(DAILY_TIMEZONE, "UTC")
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ApiError(
            400,
            "NOTE_TIMEZONE_INVALID",
            f"Unknown time zone '{name}' in setting {DAILY_TIMEZONE}",
        ) from exc


def daily_title(now: datetime | None = None) -> str:
    """Title of today's note according to the configured pattern."""
    fmt = _setting(DAILY_TITLE_FORMAT, "%Y-%m-%d") or "%Y-%m-%d"
    moment = (now or datetime.now(UTC)).astimezone(day_zone())
    title = moment.strftime(fmt).strip()
    if not title:
        raise ApiError(
            400, "NOTE_DAILY_FORMAT_INVALID", f"Setting {DAILY_TITLE_FORMAT} yields an empty title"
        )
    return title


def apply_template(body_md: str, title: str, now: datetime | None = None) -> str:
    """Render template text with the prompts' placeholder dialect.

    ``title`` travels along as a variable, because the most common template sets its own heading
    (``# {{title}}``) — without it it would have to carry the name twice."""
    moment = now or datetime.now(UTC)
    local = moment.astimezone(day_zone())
    ctx = TemplateContext(
        # `{{principal}}` is the human who writes, not the API key — empty without an identity.
        principal=current_end_user.get(),
        variables={
            "title": title,
            "weekday": WEEKDAYS[local.weekday()],
            "week": local.strftime("%V"),  # ISO-Kalenderwoche, sprachfrei
        },
        now=local,
    )
    return render(body_md, ctx)


async def _visible_notes_in(collection_name: str, folder: str) -> list[Document]:
    """Notes of a folder that the caller may see.

    The visibility check belongs here and not in the caller: a template list that names
    foreign personal notes reveals their existence — the same argument as with
    ``list_notes``."""
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document)
                    .where(
                        Document.collection_id == collection.id,
                        Document.body_md.isnot(None),
                        Document.deleted_at.is_(None),
                        Document.status != "draft",
                        Document.folder == folder,
                    )
                    .order_by(Document.title)
                )
            )
            .scalars()
            .all()
        )
    scope = current_principal.get()
    return [row for row in rows if scope_allows(scope, row.acl)]


async def list_templates(collection_name: str) -> list[dict[str, Any]]:
    """The available templates — title, identifier and the raw text for the preview."""
    folder = _setting(TEMPLATE_FOLDER, "Vorlagen")
    return [
        {"id": str(row.id), "title": row.title, "body_md": row.body_md or ""}
        for row in await _visible_notes_in(collection_name, folder)
    ]


async def _template_body(collection_name: str, template_title: str) -> str:
    folder = _setting(TEMPLATE_FOLDER, "Vorlagen")
    wanted = template_title.strip().casefold()
    for row in await _visible_notes_in(collection_name, folder):
        if row.title.strip().casefold() == wanted:
            return row.body_md or ""
    raise ApiError(
        404, "NOTE_TEMPLATE_NOT_FOUND", f"No template '{template_title}' in folder '{folder}'"
    )


async def create_from_template(
    collection_name: str,
    template: str,
    title: str,
    folder: str | None = None,
    visibility: str = "shared",
    now: datetime | None = None,
) -> dict[str, Any]:
    """New note from a template — the template itself stays untouched."""
    body = apply_template(await _template_body(collection_name, template), title, now)
    return await create_note(collection_name, title, body, visibility, folder)


async def _visible_note_by_title(collection_name: str, title: str) -> Document | None:
    """The note for a title — looked up via the URI, because that is its identity.

    Not via title **and** folder: a title is unique per collection (``save_note`` upserts on
    ``note://<slug>``). If one only searched in the daily folder, one would not find a note of
    the same name next to it — and the subsequent creation would silently take it over and move it
    too."""
    collection = await get_collection_by_name(collection_name)
    uri = f"note://{slugify(title)}"
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(Document).where(
                    Document.collection_id == collection.id,
                    Document.uri == uri,
                    Document.body_md.isnot(None),
                    Document.deleted_at.is_(None),
                )
            )
        ).scalar_one_or_none()
    if row is None or not scope_allows(current_principal.get(), row.acl):
        return None
    return row


async def daily_note(
    collection_name: str, now: datetime | None = None, template: str | None = None
) -> dict[str, Any]:
    """The note of the day — return an existing one, create a missing one.

    The call is the entry into the day and happens often several times; it must therefore not
    overwrite anything — **not even the folder**. If a note elsewhere in the existing data
    already carries the day's title, it is the daily note (the title is the key), but it is not
    touched: a function that rearranges foreign notes just to open the day is a trap."""
    title = daily_title(now)
    existing = await _visible_note_by_title(collection_name, title)
    if existing is not None:
        return await get_note(existing.id)

    wanted = template if template is not None else _setting(DAILY_TEMPLATE, "")
    body = await _template_body(collection_name, wanted) if wanted else f"# {title}\n\n"
    rendered = apply_template(body, title, now)
    folder = _setting(DAILY_FOLDER, "Tagesnotizen")
    return await create_note(collection_name, title, rendered, "shared", folder)


async def capture(collection_name: str, text: str, now: datetime | None = None) -> dict[str, Any]:
    """Quick capture: **append** a line with the time to the daily note.

    Appended, never replaced — a capture that overwrites the day would be worse than none.
    The timestamp is created here and not by the caller, so that all entries of a note use the
    same clock."""
    line = text.strip()
    if not line:
        raise ApiError(400, "NOTE_CAPTURE_EMPTY", "Nothing to capture")
    note = await daily_note(collection_name, now)
    stamp = (now or datetime.now(UTC)).astimezone(day_zone()).strftime("%H:%M")
    return await append_to_note(uuid.UUID(str(note["id"])), f"- {stamp} {line}\n")
