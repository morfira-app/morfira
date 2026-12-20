"""End-user notes API (K2): identity decides ownership and visibility; notes are keyed by id.

Guards the two properties that make shared knowledge safe: someone else's private note is neither
readable nor listed nor writable, and a plain API key (no identity) cannot author at all."""

import uuid

from app.knowledge.acl import UNRESTRICTED
from app.knowledge.notes import (
    MISSING_PREFIX,
    NOTE_ENTITY,
    acl_for_visibility,
    may_change_visibility,
    may_write,
    neighbourhood,
)
from tests.conftest import ADMIN_HEADERS, API_HEADERS, versions_of
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _act_as_key(client, name: str = "apps-server") -> str:
    res = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": name, "scopes": ["api", "act_as"]},
    )
    assert res.status_code in (200, 201), res.text
    return res.json()["key"]


def _as(key: str, user: str, groups: str = "") -> dict[str, str]:
    headers = {"X-API-Key": key, "X-End-User": user}
    if groups:
        headers["X-End-User-Groups"] = groups
    return headers


# --- pure permission logic -------------------------------------------------------------------


def test_acl_for_visibility():
    assert acl_for_visibility("shared", "alice") is None
    assert acl_for_visibility("private", "alice") == ["user:alice"]


def test_may_write_rules():
    alice, bob = frozenset({"user:alice"}), frozenset({"user:bob"})
    personal = ["user:alice"]

    assert may_write(personal, "alice", alice, "alice") is True  # own note
    assert may_write(personal, "alice", bob, "bob") is False  # not visible
    assert may_write(None, "alice", bob, "bob") is True  # shared → wiki model
    assert may_write(personal, "alice", UNRESTRICTED, None) is True  # admin/system


def test_may_change_visibility_rules():
    """Only the author decides who sees a note (ADR-041) — unlike writing."""
    alice, bob = frozenset({"user:alice"}), frozenset({"user:bob"})

    assert may_change_visibility("alice", alice, "alice") is True  # own note
    assert (
        may_change_visibility("alice", bob, "bob") is False
    )  # wiki write permission is not enough
    assert may_change_visibility(None, bob, "bob") is False  # without an author nobody decides
    assert may_change_visibility(None, UNRESTRICTED, None) is True  # administration/system


# --- API -------------------------------------------------------------------------------------


def test_end_user_authors_and_edits_by_id(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice = _as(key, "alice")

    created = client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Onboarding", "body_md": "# Hallo"},
    )
    assert created.status_code == 201, created.text
    note = created.json()
    assert note["owner"] == "alice"
    assert note["visibility"] == "shared"

    # Editing goes by id, and the title may change without forking a second note.
    updated = client.put(
        f"{NOTES}/{note['id']}",
        headers=alice,
        json={"body_md": "# Hallo Welt", "title": "Onboarding 2026"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["title"] == "Onboarding 2026"
    assert updated.json()["id"] == note["id"]  # same note, renamed

    listed = client.get(f"{NOTES}?collection=docs", headers=alice).json()
    assert [n["title"] for n in listed] == ["Onboarding 2026"]


def test_private_note_is_invisible_to_others(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")

    private = {
        "collection": "docs",
        "title": "Gehalt",
        "body_md": "vertraulich",
        "visibility": "private",
    }
    res = client.post(NOTES, headers=alice, json=private)
    assert res.status_code == 201, res.text
    note_id = res.json()["id"]
    assert res.json()["visibility"] == "private"

    # Bob: not readable, not listed, not writable, not deletable — all indistinguishable from
    # "does not exist", so the note's existence stays hidden.
    assert client.get(f"{NOTES}/{note_id}", headers=bob).status_code == 404
    assert client.get(f"{NOTES}?collection=docs", headers=bob).json() == []
    assert client.put(f"{NOTES}/{note_id}", headers=bob, json={"body_md": "x"}).status_code == 404
    assert client.delete(f"{NOTES}/{note_id}", headers=bob).status_code == 404

    # Alice still has full access to her own note.
    assert client.get(f"{NOTES}/{note_id}", headers=alice).status_code == 200
    assert client.delete(f"{NOTES}/{note_id}", headers=alice).status_code == 204


def test_shared_notes_are_collaborative(client):
    """Shared knowledge follows the wiki model: whoever may read it may improve it."""
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")

    note_id = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Team", "body_md": "a"}
    ).json()["id"]

    res = client.put(f"{NOTES}/{note_id}", headers=bob, json={"body_md": "a + b"})
    assert res.status_code == 200, res.text
    assert res.json()["body_md"] == "a + b"
    assert res.json()["owner"] == "alice"  # authorship survives someone else's edit


def test_visibility_filter_separates_mine_from_shared(client):
    """“My notes” and “Shared” as two lists — the prerequisite for the Knowledge app (E1).

    The filter narrows what the caller may see anyway: Bob's private note shows up in neither
    of Alice's two lists, not even in "shared"."""
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")

    client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Mein Kram", "body_md": "x", "visibility": "private"},
    )
    client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Fürs Team", "body_md": "y"}
    )
    client.post(
        NOTES,
        headers=bob,
        json={
            "collection": "docs",
            "title": "Bobs Geheimnis",
            "body_md": "z",
            "visibility": "private",
        },
    )

    def titel(**query: str) -> set[str]:
        teile = "".join(f"&{k}={v}" for k, v in query.items())
        res = client.get(f"{NOTES}?collection=docs{teile}", headers=alice)
        assert res.status_code == 200, res.text
        return {n["title"] for n in res.json()}

    assert titel(visibility="private") == {"Mein Kram"}
    assert titel(visibility="shared") == {"Fürs Team"}
    # Without a filter Alice sees both — but never Bob's private note.
    assert titel() == {"Mein Kram", "Fürs Team"}

    # Empty means "all" — a selection in the UI cannot omit the parameter.
    assert titel(visibility="") == {"Mein Kram", "Fürs Team"}

    fehler = client.get(f"{NOTES}?collection=docs&visibility=quatsch", headers=alice)
    assert fehler.status_code == 400
    assert fehler.json()["code"] == "INVALID_VISIBILITY"


def test_key_without_identity_cannot_author_private_notes(client):
    """A plain API key carries no identity — it may contribute shared knowledge but owns nothing."""
    setup_collection(client)
    res = client.post(
        NOTES,
        headers=API_HEADERS,
        json={"collection": "docs", "title": "X", "body_md": "y", "visibility": "private"},
    )
    assert res.status_code == 400
    assert res.json()["code"] == "IDENTITY_REQUIRED"


def test_permanent_delete_erases_the_history_too(client):
    """Permanent deletion means permanent — otherwise the full text survives in the version store.

    The snapshots hang off the document without a foreign key: if only the row is deleted, the text
    of every earlier version stays in the DB (and in the backup) while the API reports the note as
    gone — for a personal note exactly what nobody expects."""
    setup_collection(client)
    key = _act_as_key(client)
    alice = _as(key, "alice")

    note_id = client.post(
        NOTES,
        headers=alice,
        json={
            "collection": "docs",
            "title": "Gehalt",
            "body_md": "vertraulich",
            "visibility": "private",
        },
    ).json()["id"]
    client.put(f"{NOTES}/{note_id}", headers=alice, json={"body_md": "vertraulich, Fassung 2"})
    assert len(versions_of(NOTE_ENTITY, note_id)) >= 2  # there is real history to lose

    # The trash preserves it ...
    assert client.delete(f"{NOTES}/{note_id}", headers=alice).status_code == 204
    assert versions_of(NOTE_ENTITY, note_id) != []

    # ... permanent deletion does not.
    res = client.delete(f"{NOTES}/{note_id}?permanent=true", headers=alice)
    assert res.status_code == 204, res.text
    assert versions_of(NOTE_ENTITY, note_id) == []


def test_unknown_note_is_404(client):
    setup_collection(client)
    res = client.get(f"{NOTES}/{uuid.uuid4()}", headers=API_HEADERS)
    assert res.status_code == 404


def test_graph_route_is_not_swallowed_by_the_id_route(client):
    """`/notes/graph` must take effect before `/notes/{id}` — otherwise "graph" is read as an
    identifier."""
    setup_collection(client)
    key = _act_as_key(client)
    alice = _as(key, "alice")
    a = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Alpha", "body_md": "x"}
    ).json()
    client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Beta", "body_md": "Siehe [[Alpha]]."},
    )

    res = client.get(f"{NOTES}/graph?collection=docs", headers=alice)
    assert res.status_code == 200, res.text
    data = res.json()
    assert {n["title"] for n in data["nodes"]} == {"Alpha", "Beta"}
    assert any(edge["to"] == a["id"] for edge in data["edges"])


def test_graph_hides_other_peoples_private_notes(client):
    """Otherwise a node would reveal the title and existence of someone else's personal note."""
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    client.post(
        NOTES,
        headers=alice,
        json={
            "collection": "docs",
            "title": "Geheim",
            "body_md": "x",
            "visibility": "private",
        },
    )
    client.post(NOTES, headers=bob, json={"collection": "docs", "title": "Offen", "body_md": "y"})

    titles = {
        n["title"]
        for n in client.get(f"{NOTES}/graph?collection=docs", headers=bob).json()["nodes"]
    }
    assert titles == {"Offen"}
    # The owner still sees her note.
    owner_titles = {
        n["title"]
        for n in client.get(f"{NOTES}/graph?collection=docs", headers=alice).json()["nodes"]
    }
    assert owner_titles == {"Geheim", "Offen"}


# --- Surroundings of a note (ADR-092) ---------------------------------------------------------


def test_neighbourhood_follows_links_both_ways_up_to_depth():
    kanten = [("a", "b"), ("c", "b"), ("c", "d"), ("e", "f")]
    assert neighbourhood(kanten, "b", 1) == {"a", "b", "c"}
    assert neighbourhood(kanten, "b", 2) == {"a", "b", "c", "d"}
    assert neighbourhood(kanten, "e", 2) == {"e", "f"}
    assert neighbourhood([], "x", 2) == {"x"}


def test_neighbourhood_does_not_walk_through_missing_targets():
    """Two pages that name the same missing title are not related because of that."""
    kanten = [("a", f"{MISSING_PREFIX}offen"), ("b", f"{MISSING_PREFIX}offen")]
    assert neighbourhood(kanten, "a", 2) == {"a", f"{MISSING_PREFIX}offen"}


def test_graph_around_a_note_with_depth_folder_and_missing_targets(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice = _as(key, "alice")

    def neu(titel: str, text: str, folder: str = "") -> str:
        res = client.post(
            NOTES,
            headers=alice,
            json={"collection": "docs", "title": titel, "body_md": text, "folder": folder},
        )
        assert res.status_code == 201, res.text
        return res.json()["id"]

    mitte = neu("Mitte", "Siehe [[Nah]] und [[Gibt es nicht]].", "Kunden")
    neu("Nah", "Weiter zu [[Fern]].")
    neu("Fern", "Noch [[Fehlt auch]].")
    neu("Allein", "nichts")

    def umgebung(**q: str) -> dict:
        teile = "".join(f"&{k}={v}" for k, v in q.items())
        res = client.get(f"{NOTES}/graph?collection=docs&center={mitte}{teile}", headers=alice)
        assert res.status_code == 200, res.text
        return res.json()

    eins = umgebung()
    assert {n["title"] for n in eins["nodes"]} == {"Mitte", "Nah"}
    mitte_knoten = next(n for n in eins["nodes"] if n["title"] == "Mitte")
    assert mitte_knoten["folder"] == "Kunden"
    # For filtering and coloring (addendum): tags and visibility on the node.
    assert mitte_knoten["visibility"] == "shared"
    assert isinstance(mitte_knoten["tags"], list)

    zwei = umgebung(depth="2", unresolved="true")
    titel = {n["title"]: n for n in zwei["nodes"]}
    assert set(titel) == {"Mitte", "Nah", "Fern", "Gibt es nicht"}
    # Open references only from the center — "Also missing" belongs to "Far".
    assert titel["Gibt es nicht"]["missing"] is True
    assert titel["Gibt es nicht"]["id"].startswith(MISSING_PREFIX)
    assert {"from": mitte, "to": titel["Gibt es nicht"]["id"]} in zwei["edges"]

    # Deeper than two is not possible — the surroundings would become half the existing data.
    zu_tief = client.get(f"{NOTES}/graph?collection=docs&center={mitte}&depth=3", headers=alice)
    assert zu_tief.status_code == 422

    # The full graph stays as it was: without open references unless somebody asks for them.
    gesamt = client.get(f"{NOTES}/graph?collection=docs", headers=alice).json()
    assert not any(n.get("missing") for n in gesamt["nodes"])
    assert {n["title"] for n in gesamt["nodes"]} == {"Mitte", "Nah", "Fern", "Allein"}


def test_graph_around_someone_elses_private_note_is_404(client):
    """Otherwise the center would reveal that the note exists."""
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    geheim = client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Geheim", "body_md": "x", "visibility": "private"},
    ).json()["id"]
    res = client.get(f"{NOTES}/graph?collection=docs&center={geheim}", headers=bob)
    assert res.status_code == 404
    assert res.json()["code"] == "NOTE_NOT_FOUND"


# --- Approving is a role, not a write permission (ADR-025) --------------------------------------


def _set_setting(client, key: str, value: str) -> None:
    res = client.put(f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value})
    assert res.status_code == 200, res.text


def _draft(titel: str = "Von der KI") -> dict:
    import asyncio

    from app.knowledge.notes import create_draft_note

    return asyncio.run(create_draft_note("docs", titel, "Vorschlag."))


def test_approving_requires_the_configured_group(client):
    """Without the role the employee sees the draft but does not approve it."""
    setup_collection(client)
    schluessel = _act_as_key(client)
    entwurf = _draft()

    ohne = client.post(f"{NOTES}/{entwurf['id']}/approve", headers=_as(schluessel, "alice"))
    assert ohne.status_code == 403, ohne.text
    assert ohne.json()["code"] == "APPROVAL_NOT_ALLOWED"
    # The refusal names the group: the person should know whom to ask.
    assert "admin" in ohne.json()["message"]

    # And it changed nothing — the draft is still a draft.
    unveraendert = client.get(f"{NOTES}/{entwurf['id']}", headers=_as(schluessel, "alice")).json()
    assert unveraendert["status"] == "draft"

    mit = client.post(f"{NOTES}/{entwurf['id']}/approve", headers=_as(schluessel, "chef", "admin"))
    assert mit.status_code == 200, mit.text
    assert mit.json()["status"] != "draft"
    assert mit.json()["reviewed_by"] == "chef"


def test_confirming_stays_open_to_everyone_who_may_write(client):
    """Confirming changes nothing — it says "still valid". If it were tied to the role, nobody would
    confirm anymore, and the knowledge base could not tell maintained knowledge from forgotten
    knowledge."""
    setup_collection(client)
    schluessel = _act_as_key(client)
    alice = _as(schluessel, "alice")
    notiz = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Von Hand", "body_md": "a"}
    ).json()

    bestaetigt = client.post(f"{NOTES}/{notiz['id']}/review", headers=alice)
    assert bestaetigt.status_code == 200, bestaetigt.text
    assert bestaetigt.json()["reviewed_by"] == "alice"


def test_empty_setting_is_the_documented_way_out(client):
    """A wiki without a gatekeeper: an empty `notes_approve_group` means "every writer"."""
    setup_collection(client)
    schluessel = _act_as_key(client)
    _set_setting(client, "notes_approve_group", "")
    entwurf = _draft("Ohne Torwart")

    frei = client.post(f"{NOTES}/{entwurf['id']}/approve", headers=_as(schluessel, "alice"))
    assert frei.status_code == 200, frei.text
    assert frei.json()["status"] != "draft"


def test_a_different_group_can_be_the_editorial_team(client):
    """The editorial team does not have to be admin — that is exactly what the setting is for."""
    setup_collection(client)
    schluessel = _act_as_key(client)
    _set_setting(client, "notes_approve_group", "wissen-redaktion")
    entwurf = _draft("Für die Redaktion")

    assert (
        client.post(
            f"{NOTES}/{entwurf['id']}/approve", headers=_as(schluessel, "chef", "admin")
        ).status_code
        == 403
    ), "admin allein reicht nicht mehr, wenn der Betrieb eine Redaktion benannt hat"
    assert (
        client.post(
            f"{NOTES}/{entwurf['id']}/approve",
            headers=_as(schluessel, "rita", "wissen-redaktion"),
        ).status_code
        == 200
    )


def test_the_admin_key_stays_the_gatekeeper_not_its_subject(client):
    """The administration always gets through — otherwise a setting would lock the operator out."""
    setup_collection(client)
    entwurf = _draft("Über die Verwaltung")
    frei = client.post(f"/api/v1/admin/notes/{entwurf['id']}/approve", headers=ADMIN_HEADERS)
    assert frei.status_code == 200, frei.text


def test_rename_and_move_without_resending_the_text(client):
    """Renaming and moving do not need the text — anyone who had to send it along could
    overwrite what somebody else has just saved."""
    setup_collection(client)
    key = _act_as_key(client)
    alice = _as(key, "alice")
    note = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Alt", "body_md": "Inhalt"}
    ).json()

    res = client.put(
        f"{NOTES}/{note['id']}", headers=alice, json={"title": "Neu", "folder": "Projekte/2026"}
    )
    assert res.status_code == 200, res.text
    assert res.json()["title"] == "Neu"
    assert res.json()["folder"] == "Projekte/2026"
    assert res.json()["body_md"] == "Inhalt"


def test_author_shares_a_private_note_and_takes_it_back(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note_id = client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Entwurf", "body_md": "x", "visibility": "private"},
    ).json()["id"]
    assert client.get(f"{NOTES}/{note_id}", headers=bob).status_code == 404

    res = client.put(f"{NOTES}/{note_id}", headers=alice, json={"visibility": "shared"})
    assert res.status_code == 200, res.text
    assert res.json()["visibility"] == "shared"
    assert client.get(f"{NOTES}/{note_id}", headers=bob).status_code == 200

    res = client.put(f"{NOTES}/{note_id}", headers=alice, json={"visibility": "private"})
    assert res.status_code == 200, res.text
    assert client.get(f"{NOTES}/{note_id}", headers=bob).status_code == 404


def test_only_the_author_may_hide_shared_knowledge(client):
    """Bob may improve Alice's shared note (wiki model), but not pull it into his private
    store — otherwise it would have disappeared for the whole team."""
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note_id = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Team", "body_md": "a"}
    ).json()["id"]

    res = client.put(f"{NOTES}/{note_id}", headers=bob, json={"visibility": "private"})
    assert res.status_code == 403
    assert res.json()["code"] == "NOTE_VISIBILITY_FORBIDDEN"
    assert client.get(f"{NOTES}/{note_id}", headers=alice).json()["visibility"] == "shared"

    # Naming the same visibility again is not a change — Bob's rename from a
    # form that also sends the visibility must not fail because of it.
    res = client.put(
        f"{NOTES}/{note_id}", headers=bob, json={"title": "Team 2026", "visibility": "shared"}
    )
    assert res.status_code == 200, res.text
    assert res.json()["title"] == "Team 2026"


def test_unknown_visibility_is_rejected(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice = _as(key, "alice")
    note_id = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "X", "body_md": "y"}
    ).json()["id"]
    res = client.put(f"{NOTES}/{note_id}", headers=alice, json={"visibility": "geheim"})
    assert res.status_code == 400
    assert res.json()["code"] == "INVALID_VISIBILITY"
