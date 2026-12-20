"""An embedder change is a migration (ADR-022).

Spike Second Brain V2 measured what happened without these rules: a PUT on the embedder or
dimension of a filled collection made RAG run empty on 12 of 12 questions — HTTP 200, no
log entry —, and editing healed nothing, because the economical re-embedding kept the old
vector (1 of 2,555 sections in the new space). These tests record the three answers: the
lock, the identifier on the section, the migration.
"""

import asyncio
import math
import time

from app.knowledge import migration
from app.knowledge.embedder_identity import embedder_fingerprint, reusable_positions
from app.knowledge.vector_store import plan_chunk_sync
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_chunk_sync import _count_embedded, _key, _paragraph
from tests.test_knowledge_api import setup_collection, upload_text
from tests.test_openai_gateway import CHAT_URL, setup_fake_model

COLLECTIONS = "/api/v1/admin/collections"
STATUS = "/v1/morfira/setup-status"
TARGET_16 = {
    "embedder_plugin": "fake-embedder",
    "embedding_dim": 16,
    "embedder_options": {"dim": 16},
}


# --- helpers ---------------------------------------------------------------------------------


def _spaces(collection: str) -> list[str | None]:
    async def run() -> list[str | None]:
        from sqlalchemy import select

        from app.db.database import get_session_factory
        from app.db.models import Chunk, Collection

        async with get_session_factory()() as session:
            cid = (
                await session.execute(select(Collection.id).where(Collection.name == collection))
            ).scalar_one()
            return list(
                (
                    await session.execute(
                        select(Chunk.embedding_space).where(Chunk.collection_id == cid)
                    )
                )
                .scalars()
                .all()
            )

    return asyncio.run(run())


def _set_spaces(collection: str, value: str) -> None:
    async def run() -> None:
        from sqlalchemy import select, update

        from app.db.database import get_session_factory
        from app.db.models import Chunk, Collection

        async with get_session_factory()() as session:
            cid = (
                await session.execute(select(Collection.id).where(Collection.name == collection))
            ).scalar_one()
            await session.execute(
                update(Chunk).where(Chunk.collection_id == cid).values(embedding_space=value)
            )
            await session.commit()

    asyncio.run(run())


def _collection(client, collection_id: str) -> dict:
    return next(
        c for c in client.get(COLLECTIONS, headers=ADMIN_HEADERS).json() if c["id"] == collection_id
    )


def _wait(client, collection_id: str, timeout: float = 15.0) -> dict:
    """Wait for the run itself, not for a database row.

    SQLite in tests runs on one shared connection (``StaticPool``): a request polling the migration
    table while the run writes its progress can roll that write back. Waiting on the in-memory task
    registry keeps the database quiet until the run is over; the progress counter itself is checked
    against a real connection pool in ``test_embedder_migration_postgres.py``."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not migration._tasks:  # the done-callback removes the run once it has finished
            return client.get(
                f"{COLLECTIONS}/{collection_id}/migrations", headers=ADMIN_HEADERS
            ).json()[0]
        time.sleep(0.05)
    raise AssertionError("Umzug nicht beendet")


def _slow_embedding(monkeypatch, seconds: float = 0.15) -> None:
    """One chunk per batch and a pause per call — so a test can act while the run is underway."""
    from app.knowledge import embeddings

    monkeypatch.setattr(migration, "BATCH_SIZE", 1)
    service = embeddings.get_embedding_service()
    original = service.embed_texts

    async def slow(collection, texts):
        await asyncio.sleep(seconds)
        return await original(collection, texts)

    monkeypatch.setattr(service, "embed_texts", slow)


def _three_docs(client) -> None:
    upload_text(client, "docs", "abc.txt", "aaa abba accb: das Alpha-Dokument")
    upload_text(client, "docs", "xyz.txt", "zzz zyzy xzxz: das Omega-Dokument")
    upload_text(client, "docs", "mmm.txt", "mmm mnmn nmnm: das Mittel-Dokument")


# --- the identity ----------------------------------------------------------------------------


def test_fingerprint_ignores_how_the_embedder_is_reached():
    base = embedder_fingerprint("litellm_embeddings", {"model": "m"}, 1024)
    transport = {"model": "m", "api_key": "neu", "api_base": "http://anderswo", "timeout": 5}
    assert embedder_fingerprint("litellm_embeddings", transport, 1024) == base
    assert embedder_fingerprint("litellm_embeddings", {"model": "anderes"}, 1024) != base
    assert embedder_fingerprint("litellm_embeddings", {"model": "m"}, 768) != base
    assert embedder_fingerprint("hash_embedder", {"model": "m"}, 1024) != base


def test_chunk_diff_never_reuses_a_vector_from_another_embedder():
    # Same text, but the second vector came from elsewhere: it is embedded again (L16).
    plan = plan_chunk_sync(["a", "b"], ["a", "b"], reusable=[True, False])
    assert plan.reuse == {0: 0}
    assert plan.embed == [1]
    assert plan.drop == [1]
    # Legacy chunks (no space recorded) count as current; a stale marker never does.
    assert reusable_positions([None, "x", "y", "stale"], "x") == [True, True, False, False]


# --- the guard -------------------------------------------------------------------------------


def test_update_refuses_to_move_a_filled_collection(client):
    coll = setup_collection(client)
    upload_text(client, "docs", "a.txt", "aaa abba accb Alpha")

    res = client.put(
        f"{COLLECTIONS}/{coll['id']}",
        headers=ADMIN_HEADERS,
        json={"embedding_dim": 16, "embedder_options": {"dim": 16}},
    )
    assert res.status_code == 409
    assert res.json()["code"] == "EMBEDDER_CHANGE_NEEDS_MIGRATION"
    assert "/migrations" in res.json()["message"]
    assert _collection(client, coll["id"])["embedding_dim"] == 8


def test_update_allows_what_does_not_move_vectors(client):
    empty = setup_collection(client, "leer")
    res = client.put(f"{COLLECTIONS}/{empty['id']}", headers=ADMIN_HEADERS, json=TARGET_16)
    assert res.status_code == 200, res.text  # nothing stored yet ⇒ nothing to move

    coll = setup_collection(client)
    upload_text(client, "docs", "a.txt", "aaa abba accb Alpha")
    # A rotated key or a moved endpoint produces the same vectors.
    res = client.put(
        f"{COLLECTIONS}/{coll['id']}",
        headers=ADMIN_HEADERS,
        json={"embedder_options": {"api_key": "neu"}},
    )
    assert res.status_code == 200, res.text
    res = client.put(f"{COLLECTIONS}/{coll['id']}", headers=ADMIN_HEADERS, json={"chunk_size": 300})
    assert res.status_code == 200, res.text


# --- probe and preview -----------------------------------------------------------------------


def test_probe_asks_the_embedder_for_its_dimension(client):
    setup_collection(client)
    res = client.post(
        f"{COLLECTIONS}/embedder-probe",
        headers=ADMIN_HEADERS,
        json={"embedder_plugin": "fake-embedder", "embedder_options": {"dim": 12}},
    )
    assert res.json() == {"embedding_dim": 12, "semantic": True}

    res = client.post(
        f"{COLLECTIONS}/embedder-probe",
        headers=ADMIN_HEADERS,
        json={"embedder_plugin": "hash_embedder", "embedder_options": {"dim": 64}},
    )
    assert res.json() == {"embedding_dim": 64, "semantic": False}

    res = client.post(
        f"{COLLECTIONS}/embedder-probe",
        headers=ADMIN_HEADERS,
        json={"embedder_plugin": "gibt-es-nicht"},
    )
    assert res.status_code == 422
    assert res.json()["code"] == "EMBEDDER_NOT_AVAILABLE"


def test_preview_counts_checks_the_dimension_and_prices_known_models(client):
    coll = setup_collection(client)
    _three_docs(client)
    url = f"{COLLECTIONS}/{coll['id']}/migrations/preview"

    wrong = client.post(
        url, headers=ADMIN_HEADERS, json={**TARGET_16, "embedder_options": {"dim": 12}}
    )
    assert wrong.status_code == 422
    assert wrong.json()["code"] == "EMBEDDER_DIMENSION_MISMATCH"

    preview = client.post(url, headers=ADMIN_HEADERS, json=TARGET_16).json()
    assert preview["chunks"] == 3
    assert preview["estimated_tokens"] == math.ceil(preview["characters"] / 4)
    assert preview["estimated_cost"] is None  # no price known — never a guess
    assert preview["same_configuration"] is False

    setup_fake_model(client)
    client.post(
        "/api/v1/admin/models",
        headers=ADMIN_HEADERS,
        json={
            "name": "embed-model",
            "provider": "fake-llm",
            "litellm_model": "fake-embed",
            "cost_per_1k_in": 0.5,
        },
    )
    priced = client.post(
        url,
        headers=ADMIN_HEADERS,
        json={**TARGET_16, "embedder_options": {"dim": 16, "model": "fake-embed"}},
    ).json()
    assert priced["estimated_cost"] == round(priced["estimated_tokens"] / 1000 * 0.5, 4)


def test_dry_run_answers_with_the_preview_and_starts_nothing(client):
    """The Console's single form: first a preview (cost before the run), then the real start."""
    coll = setup_collection(client)
    _three_docs(client)
    res = client.post(
        f"{COLLECTIONS}/{coll['id']}/migrations",
        headers=ADMIN_HEADERS,
        json={**TARGET_16, "dry_run": "true", "embedder_options": {"dim": 16}},
    )
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "preview"
    assert res.json()["preview"]["chunks"] == 3
    assert client.get(f"{COLLECTIONS}/{coll['id']}/migrations", headers=ADMIN_HEADERS).json() == []
    assert migration._tasks == {}

    # A form field left empty arrives as null — it means "no options", not a validation error.
    res = client.post(
        f"{COLLECTIONS}/{coll['id']}/migrations",
        headers=ADMIN_HEADERS,
        json={
            "embedder_plugin": "fake-embedder",
            "embedding_dim": 8,
            "embedder_options": None,
            "dry_run": True,
        },
    )
    assert res.status_code == 200, res.text
    assert res.json()["preview"]["same_configuration"] is True


# --- the migration ---------------------------------------------------------------------------


def test_migration_moves_every_chunk_and_retrieval_follows(client):
    coll = setup_collection(client)
    setup_fake_model(client)
    _three_docs(client)

    started = client.post(
        f"{COLLECTIONS}/{coll['id']}/migrations", headers=ADMIN_HEADERS, json=TARGET_16
    )
    assert started.status_code == 202, started.text
    assert started.json()["preview"]["chunks"] == 3

    done = _wait(client, coll["id"])
    assert done["status"] == "done", done
    assert done["done"] == 3
    after = _collection(client, coll["id"])
    assert (after["embedding_dim"], after["embedder_options"]) == (16, {"dim": 16})
    assert set(_spaces("docs")) == {embedder_fingerprint("fake-embedder", {"dim": 16}, 16)}

    # On SQLite, an 8-dim vector next to a 16-dim query would fail the comparison outright — a
    # correct answer proves every vector was replaced, not only the collection's settings.
    answer = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": "aaa abba?"}],
            "collection": "docs",
            "top_k": 1,
        },
    )
    assert answer.status_code == 200, answer.text
    assert answer.json()["sources"][0]["uri"] == "abc.txt"


def test_editing_after_a_foreign_space_embeds_every_chunk(client, monkeypatch):
    """L16: an unchanged text whose vector came from another embedder must not keep it."""
    setup_collection(client)
    headers = _key(client)
    body = "\n\n".join(_paragraph(i) for i in range(4))
    note = client.post(
        "/api/v1/notes",
        headers=headers,
        json={"collection": "docs", "title": "Lang", "body_md": body},
    ).json()
    chunks = note["chunk_count"]
    assert chunks >= 2

    _set_spaces("docs", "fremder-raum")
    calls = _count_embedded(monkeypatch)
    res = client.put(f"/api/v1/notes/{note['id']}", headers=headers, json={"body_md": body + "\n"})
    assert res.status_code == 200, res.text

    assert sum(calls) == res.json()["chunk_count"], "every chunk must leave the foreign space"
    assert set(_spaces("docs")) == {embedder_fingerprint("fake-embedder", {}, 8)}


def test_migration_to_the_own_configuration_repairs_a_mixed_collection(client):
    coll = setup_collection(client)
    _three_docs(client)
    _set_spaces("docs", "fremder-raum")
    same = {"embedder_plugin": "fake-embedder", "embedding_dim": 8, "embedder_options": {}}

    started = client.post(
        f"{COLLECTIONS}/{coll['id']}/migrations", headers=ADMIN_HEADERS, json=same
    )
    assert started.json()["preview"]["same_configuration"] is True
    assert _wait(client, coll["id"])["status"] == "done"
    assert set(_spaces("docs")) == {embedder_fingerprint("fake-embedder", {}, 8)}


def test_cancel_before_the_switch_leaves_the_collection_alone(client, monkeypatch):
    from app.knowledge.vector_store import get_vector_store

    coll = setup_collection(client)
    _three_docs(client)
    before = set(_spaces("docs"))
    _slow_embedding(monkeypatch)

    started = client.post(
        f"{COLLECTIONS}/{coll['id']}/migrations", headers=ADMIN_HEADERS, json=TARGET_16
    ).json()
    cancel = client.post(
        f"{COLLECTIONS}/{coll['id']}/migrations/{started['id']}/cancel", headers=ADMIN_HEADERS
    )
    assert cancel.status_code == 202
    assert cancel.json()["status"] == "cancelling"

    assert _wait(client, coll["id"])["status"] == "cancelled"
    assert _collection(client, coll["id"])["embedding_dim"] == 8
    assert set(_spaces("docs")) == before
    assert get_vector_store()._sqlite_staging == {}  # the staging area is gone


def test_one_migration_at_a_time_and_nothing_in_between(client, monkeypatch):
    coll = setup_collection(client)
    _three_docs(client)
    _slow_embedding(monkeypatch)
    base = f"{COLLECTIONS}/{coll['id']}"
    started = client.post(f"{base}/migrations", headers=ADMIN_HEADERS, json=TARGET_16).json()

    again = client.post(f"{base}/migrations", headers=ADMIN_HEADERS, json=TARGET_16)
    assert again.status_code == 409 and again.json()["code"] == "MIGRATION_RUNNING"
    switch = client.put(
        base, headers=ADMIN_HEADERS, json={"embedding_dim": 12, "embedder_options": {"dim": 12}}
    )
    assert switch.status_code == 409 and switch.json()["code"] == "MIGRATION_RUNNING"
    delete = client.delete(base, headers=ADMIN_HEADERS)
    assert delete.status_code == 409 and delete.json()["code"] == "MIGRATION_RUNNING"

    client.post(f"{base}/migrations/{started['id']}/cancel", headers=ADMIN_HEADERS)
    assert _wait(client, coll["id"])["status"] == "cancelled"


def test_a_migration_without_its_process_is_settled_honestly(client):
    coll = setup_collection(client)

    async def orphan() -> None:
        import uuid

        from app.db.database import get_session_factory
        from app.db.models import CollectionMigration

        async with get_session_factory()() as session:
            session.add(
                CollectionMigration(
                    collection_id=uuid.UUID(coll["id"]),
                    target_embedder_plugin="fake-embedder",
                    target_embedder_options={"dim": 16},
                    target_embedding_dim=16,
                    status="running",
                )
            )
            await session.commit()

    asyncio.run(orphan())
    rows = client.get(f"{COLLECTIONS}/{coll['id']}/migrations", headers=ADMIN_HEADERS).json()
    assert rows[0]["status"] == "interrupted"
    assert "umgeschaltet wurde nichts" in rows[0]["error"]


# --- the status the setup status in Morfira reads -----------------------------------------


def test_setup_status_reports_own_identity_and_embedders(client):
    setup_collection(client)
    client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={
            "name": "demo",
            "embedder_plugin": "hash_embedder",
            "embedding_dim": 64,
            "embedder_options": {"dim": 64},
        },
    )
    upload_text(client, "docs", "a.txt", "aaa abba")

    bootstrap = client.get(STATUS, headers=API_HEADERS).json()
    assert bootstrap["identity"]["act_as"] is False  # the .env key: Core ignores X-End-User

    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "morfira-apps", "scopes": ["api", "act_as"]},
    ).json()["key"]
    own = client.get(STATUS, headers={"X-API-Key": key}).json()
    assert own["identity"] == {
        "subject": "morfira-apps",
        "scopes": ["api", "act_as"],
        "act_as": True,
    }

    by_name = {c["name"]: c for c in own["knowledge"]["collections"]}
    assert by_name["docs"]["semantic"] is True
    assert by_name["docs"]["chunks"] == 1
    assert by_name["demo"]["semantic"] is False
    assert by_name["demo"]["chunks"] == 0
    assert by_name["demo"]["migration_running"] is False
