"""Attachments to notes (K8, phase 6) — images and PDFs belong to their note.

The acceptance for phase 6 reads, among other things: “Attachments cannot be
retrieved without permission." That is the core here: the access decision is made at the **note**,
not the attachment —
whoever may not see a note does not see its images either. The difference to audit finding S-03
in Apps is exactly that: there, bytes hung on an address, here on a permission."""

from pathlib import Path

from app.knowledge.attachment_store import (
    LocalAttachmentStore,
    is_allowed_mime,
    stored_name_for,
)
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
PNG = b"\x89PNG\r\n\x1a\nfake-bytes"


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "anhang", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str) -> dict[str, str]:
    return {"X-API-Key": key, "X-End-User": user}


def _note(client, headers, title: str, **extra) -> dict:
    res = client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": "Text", **extra},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _attach(client, headers, note_id: str, filename: str, data: bytes = PNG, mime="image/png"):
    return client.post(
        f"{NOTES}/{note_id}/attachments?filename={filename}",
        headers={**headers, "Content-Type": mime},
        content=data,
    )


# --- Ablage (rein) -----------------------------------------------------------------------------


def test_only_sensible_types_are_accepted():
    """A knowledge store is not an upload directory."""
    assert is_allowed_mime("image/png") is True
    assert is_allowed_mime("application/pdf") is True
    assert is_allowed_mime("application/x-msdownload") is False
    assert is_allowed_mime("text/html") is False


def test_the_stored_name_comes_from_the_mime_never_from_the_filename():
    """A path from an input is a traversal waiting only for its opportunity."""
    name = stored_name_for("image/png")
    assert name.endswith(".png")
    assert len(name) > 36  # uuid4 + Endung
    assert stored_name_for("image/png") != name  # new every time


def test_the_store_refuses_to_write_outside_its_root(tmp_path: Path):
    """What is checked is the **resolved** path — a comparison before that could be bypassed with
    `..`."""
    store = LocalAttachmentStore(tmp_path / "root")
    store.put("docs", "a.png", b"x")
    assert (tmp_path / "root" / "docs" / "a.png").read_bytes() == b"x"

    # No breakout may be possible in either the collection name or the file name.
    store.put("../../evil", "b.png", b"y")
    store.put("docs", "../../evil.png", b"z")
    assert not (tmp_path / "evil").exists()
    assert not (tmp_path / "evil.png").exists()


def test_deleting_a_missing_file_is_not_an_error(tmp_path: Path):
    """Deletion is idempotent — the goal is reached once the file is gone."""
    LocalAttachmentStore(tmp_path).delete("docs", "gibt-es-nicht.png")


# --- End to end --------------------------------------------------------------------------------


def test_attaching_and_reading_back(client, tmp_path: Path):
    setup_collection(client)
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path)},
    )
    alice = _as(_act_as_key(client), "alice")
    note = _note(client, alice, "Skizze")

    created = _attach(client, alice, note["id"], "bild.png")
    assert created.status_code == 201, created.text
    meta = created.json()
    assert meta["filename"] == "bild.png"
    assert meta["size_bytes"] == len(PNG)
    assert meta["created_by"] == "alice"

    listed = client.get(f"{NOTES}/{note['id']}/attachments", headers=alice).json()
    assert [a["filename"] for a in listed] == ["bild.png"]

    content = client.get(f"{NOTES}/attachments/{meta['id']}/content", headers=alice)
    assert content.status_code == 200
    assert content.content == PNG
    assert content.headers["content-type"].startswith("image/png")
    assert "private" in content.headers["cache-control"]


def test_a_stranger_cannot_read_the_attachment_of_a_private_note(client, tmp_path: Path):
    """**The acceptance of phase 6.** Knowing the attachment's identifier must not suffice."""
    setup_collection(client)
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path)},
    )
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _note(client, alice, "Gehalt", visibility="private")
    meta = _attach(client, alice, note["id"], "beleg.png").json()

    assert client.get(f"{NOTES}/attachments/{meta['id']}/content", headers=bob).status_code == 404
    assert client.get(f"{NOTES}/attachments/{meta['id']}", headers=bob).status_code == 404
    assert client.get(f"{NOTES}/{note['id']}/attachments", headers=bob).status_code == 404
    assert client.delete(f"{NOTES}/attachments/{meta['id']}", headers=bob).status_code == 404

    # The owner still gets at it.
    assert client.get(f"{NOTES}/attachments/{meta['id']}/content", headers=alice).status_code == 200


def test_a_stranger_cannot_attach_to_a_private_note(client, tmp_path: Path):
    setup_collection(client)
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path)},
    )
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _note(client, alice, "Privat", visibility="private")
    assert _attach(client, bob, note["id"], "fremd.png").status_code == 404


def test_the_same_filename_replaces_instead_of_duplicating(client, tmp_path: Path):
    """`![[bild.png]]` must hit exactly one file — a second one would not be addressable."""
    setup_collection(client)
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path)},
    )
    alice = _as(_act_as_key(client), "alice")
    note = _note(client, alice, "Ersetzen")
    first = _attach(client, alice, note["id"], "bild.png", b"alt-bytes").json()
    second = _attach(client, alice, note["id"], "bild.png", b"neue-bytes").json()

    assert first["id"] == second["id"], "dieselbe Einbettung bleibt dieselbe Datei"
    listed = client.get(f"{NOTES}/{note['id']}/attachments", headers=alice).json()
    assert len(listed) == 1
    got = client.get(f"{NOTES}/attachments/{second['id']}/content", headers=alice)
    assert got.content == b"neue-bytes"


def test_an_unsupported_type_is_refused_before_anything_is_written(client, tmp_path: Path):
    setup_collection(client)
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path)},
    )
    alice = _as(_act_as_key(client), "alice")
    note = _note(client, alice, "Abgelehnt")
    res = _attach(client, alice, note["id"], "boese.exe", b"MZ", mime="application/x-msdownload")
    assert res.status_code == 415
    assert list(tmp_path.rglob("*")) == [], "ein abgelehnter Upload lässt keine Bytes zurück"


def test_deleting_the_note_takes_its_attachments(client, tmp_path: Path):
    """Permanent deletion means permanent — the same promise as with the version history (PR
    #39)."""
    setup_collection(client)
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path)},
    )
    alice = _as(_act_as_key(client), "alice")
    note = _note(client, alice, "Wegwerf")
    meta = _attach(client, alice, note["id"], "bild.png").json()

    assert client.delete(f"{NOTES}/{note['id']}?permanent=true", headers=alice).status_code == 204
    assert client.get(f"{NOTES}/attachments/{meta['id']}/content", headers=alice).status_code == 404


def test_the_attachment_routes_are_not_swallowed_by_the_id_route(client, tmp_path: Path):
    """`/notes/attachments/…` must not be read as a note identifier — the same error as
    once with `/graph` and `/search`."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    res = client.get(
        f"{NOTES}/attachments/00000000-0000-0000-0000-000000000000/content", headers=alice
    )
    assert res.status_code == 404
    assert res.json()["code"] == "ATTACHMENT_NOT_FOUND", res.text


def test_erasing_a_note_for_good_erases_its_bytes(client, tmp_path: Path):
    """**Found during the backup test (phase 8).** The trash keeps the file — it is
    reversible. Permanent deletion must also take the bytes: they hang on the note without a foreign
    key,
    a `session.delete` clears away only the metadata. What remained was the content of a
    (possibly personal) file on disk and in every backup, while the API reports the
    note as gone — the same type of error as with the version history."""
    setup_collection(client)
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path)},
    )
    alice = _as(_act_as_key(client), "alice")
    note = _note(client, alice, "Mit Anhang")
    meta = _attach(client, alice, note["id"], "geheim.png").json()

    dateien = sorted(p for p in tmp_path.rglob("*") if p.is_file())
    assert len(dateien) == 1

    # Trash: the file stays, because restoring must be possible.
    client.delete(f"{NOTES}/{note['id']}", headers=alice)
    assert len([p for p in tmp_path.rglob("*") if p.is_file()]) == 1

    client.delete(f"{NOTES}/{note['id']}?permanent=true", headers=alice)
    assert [p for p in tmp_path.rglob("*") if p.is_file()] == []
    assert client.get(f"{NOTES}/attachments/{meta['id']}", headers=alice).status_code == 404
