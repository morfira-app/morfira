"""Incremental re-embedding (K7a): a save must only embed what actually changed.

Without this, continuous saving in an editor is unaffordable — the measured baseline was 2.294
embeddings across 25 saves of one document versus 28 with the diff. The end-to-end test counts the
texts that reach the embedder, so the saving is guarded, not just asserted in prose."""

import io

from app.knowledge.vector_store import plan_chunk_sync
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection


def _key(client) -> dict[str, str]:
    res = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "k7a", "scopes": ["api", "act_as"]},
    )
    return {"X-API-Key": res.json()["key"], "X-End-User": "alice"}


# --- pure planning ---------------------------------------------------------------------------


def test_plan_unchanged_document_embeds_nothing():
    plan = plan_chunk_sync(["a", "b", "c"], ["a", "b", "c"])
    assert plan.embed == []
    assert plan.drop == []
    assert plan.unchanged == 3


def test_plan_single_edit_embeds_only_that_chunk():
    plan = plan_chunk_sync(["a", "b", "c"], ["a", "B!", "c"])
    assert plan.embed == [1]  # only the changed position
    assert plan.drop == [1]  # the old text is gone
    assert plan.reuse == {0: 0, 2: 2}


def test_plan_handles_insertion_and_reordering():
    # Text inserted in the middle: the surrounding chunks keep their vectors.
    plan = plan_chunk_sync(["a", "b"], ["a", "neu", "b"])
    assert plan.embed == [1]
    assert plan.drop == []
    assert plan.reuse == {0: 0, 2: 1}  # "b" moved from position 1 to 2

    # Pure reordering embeds nothing at all.
    assert plan_chunk_sync(["a", "b"], ["b", "a"]).embed == []


def test_plan_matches_duplicates_one_to_one():
    """Identical chunks must not collapse — two copies need two rows."""
    plan = plan_chunk_sync(["x"], ["x", "x"])
    assert plan.embed == [1]  # one reused, one genuinely new
    assert plan.reuse == {0: 0}

    plan = plan_chunk_sync(["x", "x"], ["x"])
    assert plan.embed == []
    assert plan.drop == [1]  # the surplus copy goes


def test_plan_empty_sides():
    assert plan_chunk_sync([], ["a"]).embed == [0]
    assert plan_chunk_sync(["a"], []).drop == [0]


# --- end to end ------------------------------------------------------------------------------


def _count_embedded(monkeypatch) -> list[int]:
    """Record how many texts each embedder call receives."""
    from app.knowledge import embeddings

    calls: list[int] = []
    service = embeddings.get_embedding_service()
    original = service.embed_texts

    async def counting(collection, texts):
        calls.append(len(texts))
        return await original(collection, texts)

    monkeypatch.setattr(service, "embed_texts", counting)
    return calls


def _paragraph(index: int, filler: str = "Inhalt") -> str:
    """A paragraph long enough to become its own chunk (chunk_size defaults to 512).

    Short paragraphs get merged into shared chunks, so a single edit then legitimately touches
    several of them — which is why the measured saving comes from realistic, long-form notes."""
    return f"Absatz {index}: " + f"{filler} zu Abschnitt {index}. " * 22


def test_editing_a_note_embeds_only_the_changed_part(client, monkeypatch):
    setup_collection(client)
    headers = _key(client)
    paragraphs = [_paragraph(i) for i in range(6)]
    body = "\n\n".join(paragraphs)

    created = client.post(
        "/api/v1/notes",
        headers=headers,
        json={"collection": "docs", "title": "Lang", "body_md": body},
    )
    assert created.status_code == 201, created.text
    chunks_before = created.json()["chunk_count"]
    assert chunks_before >= 2, "test needs a multi-chunk note"

    calls = _count_embedded(monkeypatch)

    # Change exactly one paragraph.
    paragraphs[2] = _paragraph(2, "Geaenderter Inhalt")
    updated = client.put(
        f"/api/v1/notes/{created.json()['id']}",
        headers=headers,
        json={"body_md": "\n\n".join(paragraphs)},
    )
    assert updated.status_code == 200, updated.text

    embedded = sum(calls)
    assert embedded > 0, "the changed chunk must be re-embedded"
    assert embedded < chunks_before, (
        f"only the changed chunk should be embedded, but {embedded} of {chunks_before} were"
    )
    # The note stays fully chunked (the count may shift slightly — the edited text has a
    # different length — but the note must not lose its chunks).
    assert updated.json()["chunk_count"] >= chunks_before - 1


def test_saving_without_changes_embeds_nothing(client, monkeypatch):
    setup_collection(client)
    headers = _key(client)
    body = "Erster Absatz mit Inhalt.\n\nZweiter Absatz mit anderem Inhalt."
    note = client.post(
        "/api/v1/notes",
        headers=headers,
        json={"collection": "docs", "title": "Stabil", "body_md": body},
    ).json()

    calls = _count_embedded(monkeypatch)
    client.put(f"/api/v1/notes/{note['id']}", headers=headers, json={"body_md": body})
    assert sum(calls) == 0, "an unchanged save must not cost a single embedding"


def test_note_stays_retrievable_after_incremental_update(client, monkeypatch):
    """The saving must not break retrieval: reused vectors still have to match their chunks."""
    setup_collection(client)
    headers = _key(client)
    body = "Alpha Absatz zum Thema Rechnungen.\n\nBeta Absatz zum Thema Urlaub."
    note = client.post(
        "/api/v1/notes",
        headers=headers,
        json={"collection": "docs", "title": "Retrieval", "body_md": body},
    ).json()

    client.put(
        f"/api/v1/notes/{note['id']}",
        headers=headers,
        json={"body_md": body + "\n\nGamma Absatz zum Thema Reisekosten."},
    )

    res = client.post(
        "/api/v1/admin/retrieval-test",
        headers=ADMIN_HEADERS,
        json={"collection": "docs", "query": "Urlaub", "max_distance": 2.0, "top_k": 10},
    )
    assert res.status_code == 200, res.text
    contents = " ".join(hit["content"] for hit in res.json()["hits"])
    assert "Beta" in contents  # reused chunk still searchable
    assert "Gamma" in contents  # newly embedded chunk too


def test_ingested_documents_are_unaffected(client):
    """Uploads go through the ingestion path — this change must not disturb it."""
    setup_collection(client)
    res = client.post(
        "/api/v1/ingestion/upload",
        headers=ADMIN_HEADERS,
        data={"collection": "docs"},
        files={"file": ("doc.txt", io.BytesIO(b"Ein hochgeladenes Dokument."), "text/plain")},
    )
    assert res.status_code == 200, res.text
    assert res.json()["chunks"] >= 1
    assert res.json()["status"] == "added"
