"""Note history and optimistic locking (K6).

Notes reuse the shared config-versioning store, so this guards the note-specific promises: every
save is recorded and attributable, a concurrent save is refused instead of silently winning, and
restoring is itself a normal, recorded edit."""

from app.knowledge.notes import note_snapshot
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _key(client, user: str = "alice") -> dict[str, str]:
    res = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": f"k-{user}", "scopes": ["api", "act_as"]},
    )
    return {"X-API-Key": res.json()["key"], "X-End-User": user}


def _create(client, headers, title="Notiz", body="v1") -> dict:
    res = client.post(
        NOTES, headers=headers, json={"collection": "docs", "title": title, "body_md": body}
    )
    assert res.status_code == 201, res.text
    return res.json()


def test_note_snapshot_keeps_authored_state_only():
    """Derived artefacts (chunks, links) are rebuilt from the text and must not be snapshotted."""

    class Fake:
        title, body_md, folder, tags = "T", "B", "F", ["x"]

    assert note_snapshot(Fake()) == {"title": "T", "body_md": "B", "folder": "F", "tags": ["x"]}


def test_every_save_is_recorded_and_attributed(client):
    setup_collection(client)
    alice, bob = _key(client, "alice"), _key(client, "bob")
    note = _create(client, alice, body="erste Fassung")
    assert note["version"] == 1

    client.put(f"{NOTES}/{note['id']}", headers=bob, json={"body_md": "von bob ergänzt"})

    revisions = client.get(f"{NOTES}/{note['id']}/revisions", headers=alice).json()
    assert [r["version"] for r in revisions] == [2, 1]  # newest first
    assert [r["created_by"] for r in revisions] == ["bob", "alice"]  # who did what

    old = client.get(f"{NOTES}/{note['id']}/revisions/1", headers=alice).json()
    assert old["snapshot"]["body_md"] == "erste Fassung"


def test_concurrent_save_is_refused(client):
    """Two people editing the same note: the second save must not silently overwrite the first."""
    setup_collection(client)
    alice, bob = _key(client, "alice"), _key(client, "bob")
    note = _create(client, alice)
    base = note["version"]

    first = client.put(
        f"{NOTES}/{note['id']}", headers=alice, json={"body_md": "alice", "base_version": base}
    )
    assert first.status_code == 200, first.text

    # Bob still holds the stale version he opened.
    conflict = client.put(
        f"{NOTES}/{note['id']}", headers=bob, json={"body_md": "bob", "base_version": base}
    )
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "NOTE_CONFLICT"
    # Alice's text survived.
    assert client.get(f"{NOTES}/{note['id']}", headers=bob).json()["body_md"] == "alice"

    # Re-reading gives Bob the current version, and then his save goes through.
    current = client.get(f"{NOTES}/{note['id']}", headers=bob).json()["version"]
    ok = client.put(
        f"{NOTES}/{note['id']}", headers=bob, json={"body_md": "bob", "base_version": current}
    )
    assert ok.status_code == 200, ok.text


def test_saving_without_base_version_still_works(client):
    """Agents and scripts have no editing session — they may save unconditionally."""
    setup_collection(client)
    alice = _key(client)
    note = _create(client, alice)
    res = client.put(f"{NOTES}/{note['id']}", headers=alice, json={"body_md": "ohne Basis"})
    assert res.status_code == 200, res.text


def test_restore_brings_back_text_as_a_new_version(client):
    setup_collection(client)
    alice = _key(client)
    note = _create(client, alice, body="original")
    client.put(f"{NOTES}/{note['id']}", headers=alice, json={"body_md": "versehentlich zerstoert"})

    restored = client.post(f"{NOTES}/{note['id']}/revisions/1/restore", headers=alice)
    assert restored.status_code == 200, restored.text
    assert restored.json()["body_md"] == "original"
    # History is appended to, never rewritten: v1 and v2 are still there.
    history = client.get(f"{NOTES}/{note['id']}/revisions", headers=alice).json()
    assert [r["version"] for r in history] == [3, 2, 1]


def test_restore_of_unknown_version_is_404(client):
    setup_collection(client)
    alice = _key(client)
    note = _create(client, alice)
    assert client.get(f"{NOTES}/{note['id']}/revisions/99", headers=alice).status_code == 404
    assert (
        client.post(f"{NOTES}/{note['id']}/revisions/99/restore", headers=alice).status_code == 404
    )
