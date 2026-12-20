"""An embedding error no longer aborts saving a note (ADR-046).

Before, the request ended with a 500 although the text had long been locked: links,
status and mirror stayed at the old state, the editor considered the save failed, and
the next autosave ran into a conflict with an outdated version. Measured on a
production instance on 2026-10-04 (save, quick capture, restore from the trash)."""

import asyncio
import uuid

from sqlalchemy import select, update

from app.knowledge.embeddings import EmbeddingService
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _headers(client) -> dict[str, str]:
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "index-probe", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return {"X-API-Key": key, "X-End-User": "alice"}


def _create(client, headers, title: str, body: str) -> dict:
    res = client.post(
        NOTES, headers=headers, json={"collection": "docs", "title": title, "body_md": body}
    )
    assert res.status_code == 201, res.text
    return res.json()


def _embedder_down(monkeypatch) -> None:
    async def kaputt(self, collection, texts):  # noqa: ANN001
        raise RuntimeError("embedder down")

    monkeypatch.setattr(EmbeddingService, "embed_texts", kaputt)


def test_save_survives_embedding_failure_with_links_and_version(client, monkeypatch):
    setup_collection(client)
    headers = _headers(client)
    target = _create(client, headers, "Ziel", "Das Ziel.")
    source = _create(client, headers, "Quelle", "Noch ohne Verweis.")

    _embedder_down(monkeypatch)
    res = client.put(
        f"{NOTES}/{source['id']}",
        headers=headers,
        json={"body_md": "Siehe [[Ziel]].\n\nEin neuer Absatz.", "base_version": source["version"]},
    )
    assert res.status_code == 200, res.text
    saved = res.json()
    assert saved["status"] == "failed"
    assert "embedder down" in saved["index_error"]
    assert saved["version"] == source["version"] + 1
    # The link counts immediately, even without embedding — backlinks and network stay current.
    backlinks = client.get(f"{NOTES}/{target['id']}", headers=headers).json()["backlinks"]
    assert [b["title"] for b in backlinks] == ["Quelle"]

    # The next autosave with the returned version is no conflict.
    res = client.put(
        f"{NOTES}/{source['id']}",
        headers=headers,
        json={"body_md": "Siehe [[Ziel]].\n\nNoch ein Satz.", "base_version": saved["version"]},
    )
    assert res.status_code == 200, res.text


def test_failed_notes_are_reprocessed_once_the_embedder_is_back(client, monkeypatch):
    from app.knowledge.notes import reprocess_failed_notes

    setup_collection(client)
    headers = _headers(client)
    note = _create(client, headers, "Später", "Erst einmal da.")

    _embedder_down(monkeypatch)
    res = client.put(f"{NOTES}/{note['id']}", headers=headers, json={"body_md": "Neuer Text."})
    assert res.json()["status"] == "failed"
    assert asyncio.run(reprocess_failed_notes()) == 0  # still broken: stays failed

    monkeypatch.undo()
    assert asyncio.run(reprocess_failed_notes()) == 1
    healed = client.get(f"{NOTES}/{note['id']}", headers=headers).json()
    assert healed["status"] == "processed"
    assert healed["index_error"] is None
    assert healed["chunk_count"] >= 1


def test_chunk_without_vector_is_embedded_again_even_if_its_text_is_unchanged(client):
    """Legacy issue: before ADR-046 section and vector were written separately. If the
    second step failed, the section stayed without a vector — and counted as
    unchanged on the next save, so it was never embedded again."""
    from app.db.database import get_session_factory
    from app.db.models import Chunk

    setup_collection(client)
    headers = _headers(client)
    note = _create(client, headers, "Altlast", "Ein Absatz, der seinen Vektor verlor.")
    note_id = uuid.UUID(note["id"])

    async def vektor_weg() -> None:
        async with get_session_factory()() as session:
            await session.execute(
                update(Chunk).where(Chunk.document_id == note_id).values(embedding=None)
            )
            await session.commit()

    async def vektoren() -> list:
        async with get_session_factory()() as session:
            rows = await session.execute(
                select(Chunk.embedding).where(Chunk.document_id == note_id)
            )
            return [row[0] for row in rows.all()]

    asyncio.run(vektor_weg())
    assert asyncio.run(vektoren()) == [None]

    # The same text saved once more (e.g. only renamed) — the vector comes back.
    res = client.put(f"{NOTES}/{note['id']}", headers=headers, json={"title": "Altlast neu"})
    assert res.status_code == 200, res.text
    assert all(v is not None for v in asyncio.run(vektoren()))


def test_stale_pending_notes_are_reprocessed_fresh_ones_not(client):
    """ADR-048: If the process aborts in the middle of saving, the note stays on `pending` —
    the follow-up run picks it up as soon as it is older than ``PENDING_STALE_AFTER``. A fresh
    `pending` (a save is running right now) stays untouched."""
    from datetime import UTC, datetime, timedelta

    from app.db.database import get_session_factory
    from app.db.models import Document
    from app.knowledge.notes import reprocess_failed_notes

    setup_collection(client)
    headers = _headers(client)
    alt = _create(client, headers, "Hängt", "Seit gestern.")
    frisch = _create(client, headers, "Läuft gerade", "Eben gespeichert.")

    async def auf_pending(note_id: str, vor: timedelta) -> None:
        async with get_session_factory()() as session:
            await session.execute(
                update(Document)
                .where(Document.id == uuid.UUID(note_id))
                .values(status="pending", updated_at=datetime.now(UTC) - vor)
            )
            await session.commit()

    asyncio.run(auf_pending(alt["id"], timedelta(hours=2)))
    asyncio.run(auf_pending(frisch["id"], timedelta(seconds=5)))

    assert asyncio.run(reprocess_failed_notes()) == 1
    assert client.get(f"{NOTES}/{alt['id']}", headers=headers).json()["status"] == "processed"
    assert client.get(f"{NOTES}/{frisch['id']}", headers=headers).json()["status"] == "pending"
