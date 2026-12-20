"""Creating does not take over an existing note (project analysis 2026-09, critical finding 4;
ADR-034).

Before, "create" was an upsert over the title without any write check: whoever knew the title of
someone else's private note overwrote text, visibility and owner — and then read the old
text in the version history. This test checks both, the write path and the read path, and
always from the viewpoint of a second end user, not an admin.
"""

import uuid

import pytest

from app.core.errors import ApiError
from app.knowledge.notes import create_draft_note
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _key(client) -> str:
    res = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "apps-server", "scopes": ["api", "act_as"]},
    )
    assert res.status_code in (200, 201), res.text
    return res.json()["key"]


def _as(key: str, user: str) -> dict[str, str]:
    return {"X-API-Key": key, "X-End-User": user}


def _create(client, headers, title: str, body: str, visibility: str = "shared"):
    return client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": body, "visibility": visibility},
    )


def test_a_foreign_private_note_is_not_taken_over(client):
    setup_collection(client)
    key = _key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _create(client, alice, "Gehaltsgespräch", "vertraulich", "private").json()

    res = _create(client, bob, "Gehaltsgespräch", "übernommen", "shared")
    assert res.status_code == 409
    assert res.json()["code"] == "NOTE_TITLE_TAKEN"
    assert "vertraulich" not in res.text  # the refusal reveals no content

    kept = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    assert kept["body_md"] == "vertraulich"
    assert kept["owner"] == "alice"
    # The read path through which the old text used to leak stays closed.
    revisions = client.get(f"{NOTES}/{note['id']}/revisions/1", headers=bob)
    assert revisions.status_code == 404


def test_a_shared_note_is_not_relabelled_by_creating_it_again(client):
    setup_collection(client)
    key = _key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _create(client, alice, "Handbuch", "für alle").json()

    res = _create(client, bob, "Handbuch", "jetzt meins", "private")
    assert res.status_code == 409

    # Alice (and everyone else) still sees the note, unchanged.
    kept = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    assert kept["body_md"] == "für alle"
    assert kept["visibility"] == "shared"
    assert kept["owner"] == "alice"


def test_a_foreign_private_note_in_the_bin_is_not_revived_by_someone_else(client):
    setup_collection(client)
    key = _key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _create(client, alice, "Entwurf Kündigung", "privat", "private").json()
    client.delete(f"{NOTES}/{note['id']}", headers=alice)

    assert _create(client, bob, "Entwurf Kündigung", "wiederbelebt").status_code == 409
    # The owner may still do it (reviving via the title is a feature).

    again = _create(client, alice, "Entwurf Kündigung", "neu", "private")
    assert again.status_code == 201
    assert again.json()["id"] == note["id"]


async def test_an_agent_draft_never_replaces_released_knowledge(client):
    setup_collection(client)
    key = _key(client)
    alice = _as(key, "alice")
    note = _create(client, alice, "Reisekosten", "freigegebene Regel").json()

    with pytest.raises(ApiError) as caught:
        await create_draft_note("docs", "Reisekosten", "Vorschlag des Modells")
    assert caught.value.code == "NOTE_TITLE_TAKEN"

    kept = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    assert kept["body_md"] == "freigegebene Regel"
    assert kept["status"] != "draft"


async def test_an_agent_draft_may_replace_its_own_draft(client):
    setup_collection(client)
    first = await create_draft_note("docs", "Idee", "eins")
    second = await create_draft_note("docs", "Idee", "zwei")
    assert uuid.UUID(str(first["id"])) == uuid.UUID(str(second["id"]))
    assert second["body_md"] == "zwei"
