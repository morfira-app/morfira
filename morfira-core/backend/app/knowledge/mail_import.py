"""File a mail as a note (ADR-090) — subject as title, header as properties, text as
Markdown, attachments as attachments, the original next to it.

Why in Core: It owns attachments, title assignment and write permissions; Apps only passes the file
through.
**What is not taken over is named** — in the response and in the note itself: An attachment
that is silently missing is worse than one you know about.

Duplicates: Filing the same mail (same `Message-ID`) twice yields no second note,
but the pointer to the first — but only if the person filing **sees** the first. A private
filing of someone else does not reveal itself and does not prevent one's own.
"""

from __future__ import annotations

import re
import uuid
from pathlib import PurePath
from typing import Any

import yaml
from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document
from app.knowledge.acl import current_principal, scope_allows
from app.knowledge.attachment_store import MAX_ATTACHMENT_BYTES, is_allowed_mime
from app.knowledge.attachments import add_attachment
from app.knowledge.mail_html import html_to_markdown
from app.knowledge.mail_read import Mail, MailPart, escape_tags, fold_history, read_mail
from app.knowledge.note_structure import clean_path, under
from app.knowledge.notes import VISIBILITIES, create_note, slugify
from app.knowledge.retriever import get_collection_by_name

#: The original travels along — the attachment path accepts it under these types.
ORIGINAL_MIME = {"eml": "message/rfc822", "msg": "application/vnd.ms-outlook"}

_UNERLAUBT = re.compile(r'[\x00-\x1f<>:"/\\|?*\[\]#^]+')


def _dateiname(roh: str, ersatz: str) -> str:
    """An attachment name that suits as `![[Name]]`: without path, without characters that
    break a link (`[`, `]`, `|`, `#`, `^`), not empty, not overlong."""
    name = _UNERLAUBT.sub(" ", PurePath(roh.replace("\\", "/")).name).strip(" .")
    name = re.sub(r"\s+", " ", name)
    if len(name) > 120:
        stamm, punkt, endung = name.rpartition(".")
        name = (stamm[:110] + punkt + endung[:8]) if punkt else name[:120]
    return name or ersatz


def _eindeutig(name: str, vergeben: set[str]) -> str:
    kandidat, n = name, 2
    stamm, punkt, endung = name.rpartition(".")
    while kandidat.casefold() in vergeben:
        kandidat = f"{stamm} ({n}).{endung}" if punkt else f"{name} ({n})"
        n += 1
    vergeben.add(kandidat.casefold())
    return kandidat


def _titel(mail: Mail) -> str:
    betreff = re.sub(r"\s+", " ", mail.subject).strip()
    if betreff:
        return betreff[:200]
    if mail.date:
        return f"Mail vom {mail.date.strftime('%Y-%m-%d %H:%M')}"
    return "Mail ohne Betreff"


async def _freier_titel(collection_id: uuid.UUID, wunsch: str) -> str:
    """A title under which nothing stands yet — also nothing in the trash and nothing foreign:
    `create_note` would otherwise bring back a deleted note of the same title and overwrite it."""
    async with get_session_factory()() as session:
        vergeben = set(
            (
                await session.execute(
                    select(Document.uri).where(
                        Document.collection_id == collection_id,
                        Document.uri.startswith(f"note://{slugify(wunsch)}", autoescape=True),
                    )
                )
            )
            .scalars()
            .all()
        )
    kandidat, n = wunsch, 2
    while f"note://{slugify(kandidat)}" in vergeben:
        kandidat = f"{wunsch} ({n})"
        n += 1
    return kandidat


async def _schon_abgelegt(collection_id: uuid.UUID, message_id: str) -> dict[str, Any] | None:
    scope = current_principal.get()
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection_id,
                        Document.deleted_at.is_(None),
                        Document.body_md.isnot(None),
                        Document.properties["message_id"].as_string() == message_id,
                    )
                )
            )
            .scalars()
            .all()
        )
    for doc in rows:
        if scope_allows(scope, doc.acl):
            return {"id": str(doc.id), "title": doc.title, "folder": doc.folder}
    return None


def _kopf(mail: Mail) -> str:
    werte: dict[str, Any] = {
        "von": mail.sender or None,
        "an": mail.to or None,
        "cc": mail.cc or None,
    }
    if mail.date:
        werte["datum"] = mail.date.replace(microsecond=0)
    werte["betreff"] = mail.subject or None
    werte["message_id"] = mail.message_id
    werte["quelle"] = "mail"
    sauber = {k: v for k, v in werte.items() if v is not None}
    return "---\n" + yaml.safe_dump(sauber, allow_unicode=True, sort_keys=False) + "---\n"


def _text(mail: Mail, namen_je_cid: dict[str, str]) -> tuple[str, set[str]]:
    """Text preferred, HTML only without text — or if the HTML shows images of the mail that were
    missing in the text version (screenshots in the text would otherwise be lost)."""
    genutzt: set[str] = set()
    zeigt_bilder = bool(
        mail.html
        and namen_je_cid
        and any(f"cid:{cid}".casefold() in mail.html.casefold() for cid in namen_je_cid)
    )
    if mail.html and (not mail.text.strip() or zeigt_bilder):
        text, genutzt = html_to_markdown(mail.html, namen_je_cid)
    else:
        text = mail.text.replace("\r\n", "\n").strip()
    return escape_tags(fold_history(text)), genutzt


async def file_mail(
    collection_name: str,
    data: bytes,
    *,
    filename: str = "",
    folder: str | None = None,
    visibility: str = "private",
    scope: str | None = None,
) -> dict[str, Any]:
    """File a mail as a note. Response: the note, whether it was a duplicate, which attachments
    came and which did not (with reason)."""
    if not data:
        raise ApiError(400, "EMPTY_MAIL", "The mail has no content")
    if len(data) > MAX_ATTACHMENT_BYTES:
        raise ApiError(413, "MAIL_TOO_LARGE", "The mail exceeds the size limit")
    if visibility not in VISIBILITIES:
        raise ApiError(400, "INVALID_VISIBILITY", f"visibility must be one of {list(VISIBILITIES)}")
    ziel = clean_path(folder) or None
    bereich = clean_path(scope) if scope else ""
    if bereich and not under(ziel, bereich):
        raise ApiError(400, "NOT_IN_SCOPE", "The target folder lies outside this notebook")

    mail = read_mail(data)
    collection = await get_collection_by_name(collection_name)
    if mail.message_id:
        erste = await _schon_abgelegt(collection.id, mail.message_id)
        if erste:
            return {"duplicate": True, "note": erste, "attachments": [], "skipped": []}

    vergeben: set[str] = set()
    uebernehmen: list[tuple[str, MailPart]] = []
    ausgelassen: list[dict[str, str]] = [
        {"name": n, "reason": "embedded_message"} for n in mail.unreadable
    ]
    for i, teil in enumerate(mail.parts):
        name = _dateiname(teil.name, f"anhang-{i + 1}")
        if not is_allowed_mime(teil.mime):
            ausgelassen.append({"name": name, "reason": "type"})
        elif len(teil.data) > MAX_ATTACHMENT_BYTES:
            ausgelassen.append({"name": name, "reason": "size"})
        else:
            uebernehmen.append((_eindeutig(name, vergeben), teil))
    namen_je_cid = {t.content_id: n for n, t in uebernehmen if t.content_id}
    text, genutzt = _text(mail, namen_je_cid)
    # Images that stood only in the HTML (signature, logo) and do not occur in the chosen text:
    # do not file them as loose attachments — but name them.
    behalten: list[tuple[str, MailPart]] = []
    for name, teil in uebernehmen:
        if teil.inline and teil.content_id and teil.content_id not in genutzt:
            ausgelassen.append({"name": name, "reason": "inline_unused"})
        else:
            behalten.append((name, teil))

    titel = await _freier_titel(collection.id, _titel(mail))
    original = _eindeutig(
        _dateiname(filename, "") or f"{_dateiname(titel, 'Mail')}.{mail.kind}", vergeben
    )
    if not original.lower().endswith(f".{mail.kind}"):
        original = _eindeutig(f"{original}.{mail.kind}", vergeben)
    anhang_zeilen = [
        f"- ![[{n}]]" for n, t in behalten if not (t.content_id and t.content_id in genutzt)
    ]
    abschnitte = [_kopf(mail), text or "*(Die Mail hat keinen Text.)*"]
    if anhang_zeilen:
        abschnitte.append("## Anhänge\n\n" + "\n".join(anhang_zeilen))
    if ausgelassen:
        gruende = {
            "type": "Dateityp nicht zugelassen",
            "size": "zu groß",
            "embedded_message": "eingebettete Outlook-Nachricht",
            "inline_unused": "Bild nur in der HTML-Fassung",
        }
        abschnitte.append(
            "## Nicht übernommen\n\n"
            + "\n".join(f"- {a['name']} — {gruende[a['reason']]}" for a in ausgelassen)
        )
    abschnitte.append(f"Original: ![[{original}]]")
    body = "\n\n".join(s.strip("\n") if i else s for i, s in enumerate(abschnitte)) + "\n"

    note = await create_note(collection_name, titel, body, visibility=visibility, folder=ziel)
    note_id = uuid.UUID(str(note["id"]))
    angehaengt: list[str] = []
    for name, teil in behalten:
        await add_attachment(note_id, name, teil.mime, teil.data)
        angehaengt.append(name)
    await add_attachment(note_id, original, ORIGINAL_MIME[mail.kind], data)
    return {
        "duplicate": False,
        "note": {"id": str(note_id), "title": note["title"], "folder": note.get("folder")},
        "attachments": angehaengt,
        "original": original,
        "skipped": ausgelassen,
    }
