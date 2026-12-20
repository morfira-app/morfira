"""Comments on passages of notes (Core ADR-088).

The promise of these tests: **A comment sits next to the text, and the note decides who
sees it.** Commenting does not change the note (no text, no version); whoever may read the note
may read and create; only the author changes the text; deleting and resolving are allowed to the
author
and to whoever may write the note. The trash keeps the comments, permanent deletion takes
them along — checked on the table, not via the route, which returns 404 without a note anyway."""

import asyncio
import uuid

from sqlalchemy import func, select

from app.db.database import get_session_factory
from app.db.models import Document, NoteComment
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
TEXT = "# Regiestunden\n\nStundensatz: 55 €\nAnfahrt: 30 €\n"


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "kommentar", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str, groups: str = "") -> dict[str, str]:
    headers = {"X-API-Key": key, "X-End-User": user}
    if groups:
        headers["X-End-User-Groups"] = groups
    return headers


def _note(client, headers, title="Regiestunden", body=TEXT, visibility="shared") -> dict:
    res = client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": body, "visibility": visibility},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _comment(client, headers, note_id, body="Stimmt der Satz noch?", **extra):
    return client.post(f"{NOTES}/{note_id}/comments", headers=headers, json={"body": body, **extra})


def _list(client, headers, note_id) -> list[dict]:
    res = client.get(f"{NOTES}/{note_id}/comments", headers=headers)
    assert res.status_code == 200, res.text
    return res.json()


def _put(client, headers, note_id, comment_id, **body):
    return client.put(f"{NOTES}/{note_id}/comments/{comment_id}", headers=headers, json=body)


def _delete(client, headers, note_id, comment_id):
    return client.delete(f"{NOTES}/{note_id}/comments/{comment_id}", headers=headers)


def _stored(note_id: str) -> int:
    """Rows in the table — not via the route: it answers 404 without a note and
    would hide exactly the remains that a deletion test looks for (like ``versions_of``)."""

    async def count() -> int:
        async with get_session_factory()() as session:
            return int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(NoteComment)
                        .where(NoteComment.document_id == uuid.UUID(note_id))
                    )
                ).scalar()
                or 0
            )

    return asyncio.run(count())


def _restrict(note_id: str, acl: list[str], owner: str) -> None:
    """A note that a group may read but only its author may write.

    This cut does not arise via the API (there only “everyone" and “only me" exist); mirrored
    and imported stocks carry it. The comment permissions differentiate exactly here between
    reading and writing, so it is set for the test."""

    async def apply() -> None:
        async with get_session_factory()() as session:
            document = await session.get(Document, uuid.UUID(note_id))
            assert document is not None
            document.acl = acl
            document.owner = owner
            await session.commit()

    asyncio.run(apply())


def _setup(client):
    setup_collection(client)
    return _act_as_key(client)


def _team(client):
    """alice writes (author), bob and carla only read (group), dirk does not see the note."""
    key = _setup(client)
    alice, bob = _as(key, "alice", "team"), _as(key, "bob", "team")
    carla, dirk = _as(key, "carla", "team"), _as(key, "dirk")
    note = _note(client, alice)
    _restrict(note["id"], ["team"], "alice")
    return note, alice, bob, carla, dirk


# --- The core: next to the text -------------------------------------------------------------------


def test_a_comment_hangs_on_a_quote_and_leaves_the_note_untouched(client):
    key = _setup(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _note(client, alice)

    created = _comment(client, bob, note["id"], quote="Stundensatz: 55 €")
    assert created.status_code == 201, created.text
    comment = created.json()
    assert comment["document_id"] == note["id"]
    assert comment["author"] == "bob"
    assert comment["body"] == "Stimmt der Satz noch?"
    assert comment["quote"] == "Stundensatz: 55 €"
    assert comment["parent_id"] is None
    assert comment["created_at"]
    assert comment["updated_at"] is None, "nie bearbeitet"
    assert comment["resolved_at"] is None and comment["resolved_by"] is None

    after = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    assert after["body_md"] == TEXT, "der Text der Notiz bleibt unberührt"
    assert after["version"] == note["version"], "ein Kommentar ist keine Fassung"
    assert after["open_comments"] == 1


def test_comments_are_listed_oldest_first_and_a_quote_is_optional(client):
    key = _setup(client)
    alice = _as(key, "alice")
    note = _note(client, alice)
    for text in ("eins", "zwei", "drei"):
        assert _comment(client, alice, note["id"], text).status_code == 201
    rows = _list(client, alice, note["id"])
    assert [r["body"] for r in rows] == ["eins", "zwei", "drei"]
    assert [r["quote"] for r in rows] == [None, None, None]


def test_text_and_quote_have_limits(client):
    key = _setup(client)
    alice = _as(key, "alice")
    note = _note(client, alice)
    assert _comment(client, alice, note["id"], "").status_code == 422
    blank = _comment(client, alice, note["id"], "   ")
    assert blank.status_code == 400 and blank.json()["code"] == "COMMENT_EMPTY"
    assert _comment(client, alice, note["id"], "x" * 4000).status_code == 201
    assert _comment(client, alice, note["id"], "x" * 4001).status_code == 422
    assert _comment(client, alice, note["id"], "ok", quote="q" * 500).status_code == 201
    assert _comment(client, alice, note["id"], "ok", quote="q" * 501).status_code == 422
    # An empty quote is none — the comment then applies to the whole note.
    assert _comment(client, alice, note["id"], "ok", quote="  ").json()["quote"] is None


# --- Permissions: the note decides ----------------------------------------------------------------


def test_whoever_cannot_read_the_note_gets_nothing(client):
    note, _, bob, _, dirk = _team(client)
    comment = _comment(client, bob, note["id"]).json()

    assert client.get(f"{NOTES}/{note['id']}/comments", headers=dirk).status_code == 404
    refused = _comment(client, dirk, note["id"], "ich auch")
    assert refused.status_code == 404 and refused.json()["code"] == "NOTE_NOT_FOUND"
    assert _put(client, dirk, note["id"], comment["id"], resolved=True).status_code == 404
    assert _delete(client, dirk, note["id"], comment["id"]).status_code == 404
    assert _stored(note["id"]) == 1, "nichts angelegt, nichts gelöscht"


def test_a_private_note_keeps_its_comments_private(client):
    key = _setup(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _note(client, alice, visibility="private")
    assert _comment(client, alice, note["id"]).status_code == 201
    assert client.get(f"{NOTES}/{note['id']}/comments", headers=bob).status_code == 404
    assert _comment(client, bob, note["id"]).status_code == 404


def test_a_reader_may_comment_but_only_touch_their_own(client):
    """Foreign reader: may read and create — nothing on other people's comments."""
    note, _, bob, carla, _ = _team(client)
    comment = _comment(client, bob, note["id"]).json()
    assert comment["can_edit"] is True and comment["can_resolve"] is True

    seen = _list(client, carla, note["id"])[0]
    assert seen["can_edit"] is False and seen["can_resolve"] is False
    edit = _put(client, carla, note["id"], comment["id"], body="umgeschrieben")
    assert edit.status_code == 403 and edit.json()["code"] == "COMMENT_EDIT_NOT_ALLOWED"
    resolve = _put(client, carla, note["id"], comment["id"], resolved=True)
    assert resolve.status_code == 403 and resolve.json()["code"] == "COMMENT_RESOLVE_NOT_ALLOWED"
    gone = _delete(client, carla, note["id"], comment["id"])
    assert gone.status_code == 403 and gone.json()["code"] == "COMMENT_DELETE_NOT_ALLOWED"

    unchanged = _list(client, bob, note["id"])[0]
    assert unchanged["body"] == "Stimmt der Satz noch?" and unchanged["resolved_at"] is None
    # And she may comment herself.
    assert _comment(client, carla, note["id"], "Sehe ich auch so").status_code == 201


def test_the_author_changes_the_text_and_nobody_else(client):
    note, alice, bob, _, _ = _team(client)
    comment = _comment(client, bob, note["id"]).json()

    edited = _put(client, bob, note["id"], comment["id"], body="  Gilt der Satz ab 2027?  ")
    assert edited.status_code == 200, edited.text
    assert edited.json()["body"] == "Gilt der Satz ab 2027?"
    assert edited.json()["updated_at"] is not None, "bearbeitet"

    # Even whoever may write the note puts no words into anyone's mouth.
    forged = _put(client, alice, note["id"], comment["id"], body="Alles gut.")
    assert forged.status_code == 403 and forged.json()["code"] == "COMMENT_EDIT_NOT_ALLOWED"
    assert _list(client, alice, note["id"])[0]["can_edit"] is False
    assert _list(client, bob, note["id"])[0]["body"] == "Gilt der Satz ab 2027?"


def test_a_writer_resolves_and_deletes_comments_of_others(client):
    note, alice, bob, _, _ = _team(client)
    comment = _comment(client, bob, note["id"]).json()
    seen = _list(client, alice, note["id"])[0]
    assert seen["can_edit"] is False and seen["can_resolve"] is True

    resolved = _put(client, alice, note["id"], comment["id"], resolved=True)
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["resolved_by"] == "alice"
    assert _delete(client, alice, note["id"], comment["id"]).status_code == 204
    assert _list(client, bob, note["id"]) == []


def test_a_refused_text_change_does_not_resolve_on_the_side(client):
    """Text and resolving in one call: if a permission is missing, none of it is applied."""
    note, alice, bob, _, _ = _team(client)
    comment = _comment(client, bob, note["id"]).json()
    res = _put(client, alice, note["id"], comment["id"], body="Alles gut.", resolved=True)
    assert res.status_code == 403
    assert _list(client, bob, note["id"])[0]["resolved_at"] is None


def test_without_an_identified_person_there_is_no_comment(client):
    """A key without `act_as` carries no person — a shared note it sees, but it cannot
    comment on it: a comment without an author would be a voice that belongs to nobody."""
    key = _setup(client)
    note = _note(client, _as(key, "alice"))
    assert client.get(f"{NOTES}/{note['id']}/comments", headers=API_HEADERS).status_code == 200
    res = _comment(client, API_HEADERS, note["id"])
    assert res.status_code == 400 and res.json()["code"] == "IDENTITY_REQUIRED"
    assert _stored(note["id"]) == 0


def test_a_comment_is_only_found_under_its_own_note(client):
    """The identifier alone does not suffice — otherwise one could get at the
    comment of an invisible note via a visible one."""
    key = _setup(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    private = _note(client, alice, title="Gehalt", visibility="private")
    shared = _note(client, alice, title="Offen")
    secret = _comment(client, alice, private["id"], "vertraulich").json()

    res = _put(client, bob, shared["id"], secret["id"], resolved=True)
    assert res.status_code == 404 and res.json()["code"] == "COMMENT_NOT_FOUND"
    assert _delete(client, bob, shared["id"], secret["id"]).status_code == 404
    assert _stored(private["id"]) == 1
    unknown = _put(client, alice, shared["id"], str(uuid.uuid4()), resolved=True)
    assert unknown.status_code == 404


# --- Replies: one level ---------------------------------------------------------------------------


def test_an_answer_hangs_on_a_comment_never_on_an_answer(client):
    key = _setup(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _note(client, alice)
    other = _note(client, alice, title="Anderswo")
    root = _comment(client, bob, note["id"], quote="Anfahrt: 30 €").json()

    answer = _comment(client, alice, note["id"], "Ja, seit Januar.", parent_id=root["id"])
    assert answer.status_code == 201, answer.text
    assert answer.json()["parent_id"] == root["id"]

    nested = _comment(client, bob, note["id"], "Danke", parent_id=answer.json()["id"])
    assert nested.status_code == 400 and nested.json()["code"] == "COMMENT_PARENT_INVALID"
    # A comment of another note is not a conversation of this note.
    foreign = _comment(client, bob, other["id"], "Hier?", parent_id=root["id"])
    assert foreign.status_code == 400 and foreign.json()["code"] == "COMMENT_PARENT_INVALID"
    ghost = _comment(client, bob, note["id"], "Hallo?", parent_id=str(uuid.uuid4()))
    assert ghost.status_code == 400

    rows = _list(client, alice, note["id"])
    assert [(r["body"], r["parent_id"]) for r in rows] == [
        ("Stimmt der Satz noch?", None),
        ("Ja, seit Januar.", root["id"]),
    ]
    # The conversation is open, not every row in it.
    assert client.get(f"{NOTES}/{note['id']}", headers=alice).json()["open_comments"] == 1


def test_deleting_a_comment_takes_its_answers_along(client):
    key = _setup(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _note(client, alice)
    root = _comment(client, bob, note["id"]).json()
    _comment(client, alice, note["id"], "Antwort", parent_id=root["id"])
    keep = _comment(client, alice, note["id"], "Anderes Gespräch").json()
    answer = _comment(client, bob, note["id"], "Antwort dort", parent_id=keep["id"]).json()

    assert _delete(client, bob, note["id"], root["id"]).status_code == 204
    assert [r["id"] for r in _list(client, alice, note["id"])] == [keep["id"], answer["id"]]
    # Deleting a single reply leaves the conversation standing.
    assert _delete(client, bob, note["id"], answer["id"]).status_code == 204
    assert [r["id"] for r in _list(client, alice, note["id"])] == [keep["id"]]


# --- Erledigen ------------------------------------------------------------------------------------


def test_resolving_closes_the_conversation_and_reopening_brings_it_back(client):
    key = _setup(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _note(client, alice)
    root = _comment(client, bob, note["id"]).json()
    _comment(client, alice, note["id"], "Zweites Gespräch")

    def open_count() -> int:
        return client.get(f"{NOTES}/{note['id']}", headers=alice).json()["open_comments"]

    assert open_count() == 2
    done = _put(client, bob, note["id"], root["id"], resolved=True).json()
    assert done["resolved_at"] is not None and done["resolved_by"] == "bob"
    assert done["updated_at"] is None, "erledigen ist kein Bearbeiten"
    assert open_count() == 1

    again = _put(client, alice, note["id"], root["id"], resolved=False).json()
    assert again["resolved_at"] is None and again["resolved_by"] is None
    assert open_count() == 2


def test_an_answer_cannot_be_resolved_and_an_empty_change_is_refused(client):
    key = _setup(client)
    alice = _as(key, "alice")
    note = _note(client, alice)
    root = _comment(client, alice, note["id"]).json()
    answer = _comment(client, alice, note["id"], "Antwort", parent_id=root["id"]).json()

    res = _put(client, alice, note["id"], answer["id"], resolved=True)
    assert res.status_code == 400 and res.json()["code"] == "COMMENT_IS_ANSWER"
    empty = _put(client, alice, note["id"], root["id"])
    assert empty.status_code == 400 and empty.json()["code"] == "COMMENT_NOTHING_TO_CHANGE"


# --- Trash and permanent deletion -----------------------------------------------------------------


def test_the_trash_keeps_comments_and_freezes_them(client):
    key = _setup(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = _note(client, alice)
    comment = _comment(client, bob, note["id"]).json()
    mine = _comment(client, bob, note["id"], "Nehme ich zurück").json()

    assert client.delete(f"{NOTES}/{note['id']}", headers=alice).status_code == 204
    assert _stored(note["id"]) == 2, "der Papierkorb ist umkehrbar — die Kommentare bleiben"
    # Readable like the note itself …
    assert len(_list(client, bob, note["id"])) == 2
    # … but nothing is added and nothing is changed.
    added = _comment(client, bob, note["id"], "noch einer")
    assert added.status_code == 409 and added.json()["code"] == "NOTE_IN_TRASH"
    changed = _put(client, bob, note["id"], comment["id"], resolved=True)
    assert changed.status_code == 409 and changed.json()["code"] == "NOTE_IN_TRASH"
    # Undoing works there too.
    assert _delete(client, bob, note["id"], mine["id"]).status_code == 204

    assert client.post(f"{NOTES}/{note['id']}/restore", headers=alice).status_code == 200
    back = _list(client, alice, note["id"])
    assert [r["id"] for r in back] == [comment["id"]]
    assert back[0]["resolved_at"] is None


def test_permanent_delete_erases_the_comments_too(client):
    """Permanent deletion means permanent: a comment quotes and discusses the note — if it
    remained, a piece of its content would survive in database and backup. Checked on the
    table; SQLite does not enforce foreign keys out of the box, so the cascade would not help
    here."""
    key = _setup(client)
    alice = _as(key, "alice")
    note = _note(client, alice, title="Gehalt", body="vertraulich: 5.400 €", visibility="private")
    other = _note(client, alice, title="Bleibt")
    root = _comment(client, alice, note["id"], "zu hoch?", quote="5.400 €").json()
    _comment(client, alice, note["id"], "nein", parent_id=root["id"])
    _comment(client, alice, other["id"], "bleibt stehen")
    assert _stored(note["id"]) == 2

    res = client.delete(f"{NOTES}/{note['id']}?permanent=true", headers=alice)
    assert res.status_code == 204, res.text
    assert _stored(note["id"]) == 0
    assert _stored(other["id"]) == 1, "nur die Kommentare dieser Notiz"


# --- Merging, splitting out, area change ----------------------------------------------------------


def test_merging_moves_the_comments_to_the_remaining_note(client):
    """The resolved note lies in the trash, its text stands in the remaining one — the conversation
    about it must stand there too, otherwise it would have vanished silently."""
    key = _setup(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    target = _note(client, alice, title="Ziel", body="Ziel-Text.\n")
    source = _note(client, alice, title="Quelle", body="Quell-Text.\n")
    root = _comment(client, bob, source["id"], quote="Quell-Text.").json()
    _comment(client, alice, source["id"], "Antwort", parent_id=root["id"])
    _comment(client, bob, target["id"], "war schon da")

    res = client.post(
        f"{NOTES}/{target['id']}/merge", headers=alice, json={"source_id": source["id"]}
    )
    assert res.status_code == 200, res.text
    assert res.json()["moved_comments"] == 2
    rows = _list(client, alice, target["id"])
    assert sorted(r["body"] for r in rows) == ["Antwort", "Stimmt der Satz noch?", "war schon da"]
    answer = next(r for r in rows if r["body"] == "Antwort")
    assert answer["parent_id"] == root["id"], "das Gespräch bleibt ganz"
    assert "Quell-Text." in res.json()["note"]["body_md"], "das Zitat steht jetzt hier"
    assert res.json()["note"]["open_comments"] == 2
    assert _stored(source["id"]) == 0


def test_extracting_a_section_leaves_the_comments_at_the_source(client):
    key = _setup(client)
    alice = _as(key, "alice")
    note = _note(client, alice, title="Lang", body="Einleitung.\n\n## Kapitel\nText.\n")
    _comment(client, alice, note["id"], quote="Text.")

    res = client.post(f"{NOTES}/{note['id']}/extract", headers=alice, json={"heading": "Kapitel"})
    assert res.status_code == 201, res.text
    assert len(_list(client, alice, note["id"])) == 1, "nichts verwaist, nichts verschwindet"
    assert _list(client, alice, res.json()["note"]["id"]) == []


def test_moving_to_another_collection_keeps_the_comments(client):
    """The note moves, it is not copied (ADR-080) — the identifier stays, and so does
    what hangs on it."""
    key = _setup(client)
    setup_collection(client, "ziel")
    alice = _as(key, "alice")
    note = _note(client, alice)
    comment = _comment(client, alice, note["id"], quote="Anfahrt: 30 €").json()

    res = client.post(
        f"{NOTES}/{note['id']}/move-collection", headers=alice, json={"collection": "ziel"}
    )
    assert res.status_code == 200, res.text
    assert [r["id"] for r in _list(client, alice, note["id"])] == [comment["id"]]
    assert res.json()["note"]["open_comments"] == 1
