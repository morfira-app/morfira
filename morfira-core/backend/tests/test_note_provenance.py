"""Provenance and confirmation status (K9) — the foundation of the human-AI loop.

In a store that humans **and** agents write to and both read from, two questions decide whether it
holds up in the long run: *Where does this come from?* and *Is it still valid?* Without an answer,
invented material turns into "fact" over time — an agent writes, a human approves, and afterwards
the origin is no longer recognizable."""

from datetime import UTC, datetime, timedelta

from app.knowledge.retriever import matches_filter
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "k9", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str, groups: str = "") -> dict[str, str]:
    headers = {"X-API-Key": key, "X-End-User": user}
    if groups:
        headers["X-End-User-Groups"] = groups
    return headers


# --- Filterregel (rein) ------------------------------------------------------------------------


def test_reviewed_only_drops_unconfirmed_knowledge():
    """The safeguard against knowledge decay: "answer only from confirmed knowledge"."""
    confirmed = datetime.now(UTC) - timedelta(days=3)
    assert (
        matches_filter(None, None, None, None, reviewed_only=True, document_reviewed_at=None)
        is False
    )
    assert (
        matches_filter(None, None, None, None, reviewed_only=True, document_reviewed_at=confirmed)
        is True
    )


def test_without_the_flag_nothing_changes():
    """The filter is additive — without it, retrieval behaves as before."""
    assert matches_filter(None, None, None, None, reviewed_only=False, document_reviewed_at=None)


# --- Herkunft ----------------------------------------------------------------------------------


def test_a_human_note_is_marked_human(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    created = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Handbuch", "body_md": "Text"}
    ).json()
    assert created["origin"] == "human"
    assert created["reviewed_at"] is None  # new does not mean confirmed


# --- A model wrote along (ADR-124) -------------------------------------------------------------


def test_a_note_keeps_the_mark_that_a_model_helped(client):
    """Text from the writing aid went into the note: the mark is set by the save that carries it and
    stays — a later save without it says nothing about the text that is already there. It stands
    next to `origin`: the note is still the human's."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    note = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Angebot", "body_md": "Entwurf"}
    ).json()
    assert note["origin"] == "human"
    assert note["ai_assisted"] is False

    marked = client.put(
        f"{NOTES}/{note['id']}", headers=alice, json={"body_md": "Besser.", "ai_assisted": True}
    ).json()
    assert marked["ai_assisted"] is True
    assert marked["origin"] == "human"

    # Neither omitting the field nor `false` takes the mark back.
    for body in ({"body_md": "Noch besser."}, {"body_md": "Fertig.", "ai_assisted": False}):
        again = client.put(f"{NOTES}/{note['id']}", headers=alice, json=body).json()
        assert again["ai_assisted"] is True

    listed = client.get(NOTES, headers=alice, params={"collection": "docs"}).json()
    assert [n["ai_assisted"] for n in listed if n["id"] == note["id"]] == [True]


def test_a_note_created_from_the_writing_aid_carries_the_mark_at_once(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    created = client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Mit Hilfe", "body_md": "Text", "ai_assisted": True},
    ).json()
    assert created["ai_assisted"] is True
    assert created["origin"] == "human"


def test_approval_keeps_the_agent_origin_but_records_the_confirmation(client):
    """**The core of K9.** Approving means "may be read", not "a human wrote this". If the note lost
    its provenance in the process, the next agent would read its own contribution back as
    human-confirmed knowledge."""
    setup_collection(client)
    schluessel = _act_as_key(client)

    import asyncio

    from app.knowledge.notes import approve_note, create_draft_note

    draft = asyncio.run(create_draft_note("docs", "Von der KI", "Vorschlag."))
    assert draft["origin"] == "agent"
    assert draft["status"] == "draft"

    # Approving has been tied to a group since ADR-025 (`notes_approve_group`, `admin` out of the
    # box);
    # alice brings it along here. What is checked here is provenance, not the role.
    approved = client.post(
        f"{NOTES}/{draft['id']}/approve", headers=_as(schluessel, "alice", "admin")
    ).json()
    assert approved["origin"] == "agent", "die Herkunft überlebt die Freigabe"
    assert approved["reviewed_at"] is not None
    assert approved["reviewed_by"] == "alice"
    assert approved["status"] != "draft"
    assert approve_note is not None  # import proves it: the same service, two entry points


def test_editing_a_draft_keeps_it_a_draft_until_someone_approves(client):
    """ADR-125. Before, the first save of anyone who could edit the draft made it a live note —
    processed, gone from the inbox, never approved. Now the text changes and the state does not."""
    import asyncio

    from app.knowledge.notes import create_draft_note

    setup_collection(client)
    key = _act_as_key(client)
    alice, chef = _as(key, "alice"), _as(key, "chef", "admin")
    draft = asyncio.run(create_draft_note("docs", "Von der KI", "Vorschlag."))

    saved = client.put(
        f"{NOTES}/{draft['id']}", headers=alice, json={"body_md": "Vorschlag, geprüft."}
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["status"] == "draft"
    assert saved.json()["body_md"] == "Vorschlag, geprüft."
    assert saved.json()["reviewed_at"] is None
    assert saved.json()["chunk_count"] == 0, "nothing of a draft is embedded"

    inbox = client.get(f"{NOTES}?collection=docs&drafts=true", headers=alice).json()
    assert [n["id"] for n in inbox] == [draft["id"]]
    assert client.get(f"{NOTES}?collection=docs", headers=alice).json() == []

    # alice may edit, but not approve — the edit did not do it for her.
    assert client.post(f"{NOTES}/{draft['id']}/approve", headers=alice).status_code == 403

    approved = client.post(f"{NOTES}/{draft['id']}/approve", headers=chef).json()
    assert approved["status"] == "processed"
    assert approved["body_md"] == "Vorschlag, geprüft.", "the edited text is what goes live"
    assert approved["reviewed_by"] == "chef"
    assert approved["origin"] == "agent"


def test_the_bin_is_no_way_around_the_approval(client):
    """Deleting and restoring a draft brought it back as a live note (`restore_note` set
    ``pending``). It comes back as what it was."""
    import asyncio

    from app.knowledge.notes import create_draft_note

    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    draft = asyncio.run(create_draft_note("docs", "Von der KI", "Vorschlag."))
    assert client.delete(f"{NOTES}/{draft['id']}", headers=alice).status_code in (200, 204)
    restored = client.post(f"{NOTES}/{draft['id']}/restore", headers=alice)
    assert restored.status_code == 200, restored.text
    assert restored.json()["status"] == "draft"
    assert client.get(f"{NOTES}?collection=docs", headers=alice).json() == []


def test_an_agent_draft_leaves_a_confirmed_note_untouched(client):
    """What was confirmed is a text, not a title. Previously an agent draft with the same title
    rewrote the note and made it undiscoverable until approval (the confirmation lapsed as a
    result).
    Since ADR-034 a draft never replaces unapproved knowledge: the proposal needs its own
    title, and the note and its confirmation stay as they are."""
    import asyncio

    import pytest

    from app.core.errors import ApiError

    setup_collection(client)
    schluessel = _act_as_key(client)
    alice = _as(schluessel, "alice")
    note = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Ablauf", "body_md": "Alt"}
    ).json()
    assert client.post(f"{NOTES}/{note['id']}/review", headers=alice).json()["reviewed_at"]

    from app.knowledge.notes import create_draft_note

    with pytest.raises(ApiError):
        asyncio.run(create_draft_note("docs", "Ablauf", "Von der KI umgeschrieben."))
    after = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    assert after["body_md"] == "Alt"
    assert after["origin"] != "agent"
    assert after["reviewed_at"] is not None


# --- Confirming --------------------------------------------------------------------------------


def test_confirming_does_not_change_the_note(client):
    """The most common case is "read, still correct". If that required a change, nobody would do it
    — and the knowledge base could not tell maintained knowledge from forgotten knowledge."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    note = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Regeln", "body_md": "Inhalt"}
    ).json()

    reviewed = client.post(f"{NOTES}/{note['id']}/review", headers=alice).json()
    assert reviewed["body_md"] == "Inhalt"
    assert reviewed["version"] == note["version"], "Bestätigen erzeugt keine neue Fassung"
    assert reviewed["reviewed_by"] == "alice"


def test_a_stranger_cannot_confirm_a_private_note(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    note = client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Privat", "body_md": "x", "visibility": "private"},
    ).json()
    assert client.post(f"{NOTES}/{note['id']}/review", headers=bob).status_code == 404


# --- Pflegezustand sichtbar machen -------------------------------------------------------------


def test_drafts_are_not_listed_as_knowledge_but_have_their_own_queue(client):
    """A draft is a proposal: invisible to retrieval — and therefore to the list as well."""
    import asyncio

    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    client.post(NOTES, headers=alice, json={"collection": "docs", "title": "Echt", "body_md": "a"})
    from app.knowledge.notes import create_draft_note

    asyncio.run(create_draft_note("docs", "Vorschlag", "b"))

    normal = client.get(f"{NOTES}?collection=docs", headers=alice).json()
    assert [n["title"] for n in normal] == ["Echt"]

    queue = client.get(f"{NOTES}?collection=docs&drafts=true", headers=alice).json()
    assert [n["title"] for n in queue] == ["Vorschlag"]


def test_stale_listing_counts_never_confirmed_as_overdue(client):
    """Otherwise exactly the existing data nobody has ever looked after would stay invisible."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Nie geprüft", "body_md": "a"}
    )
    frisch = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Frisch", "body_md": "b"}
    ).json()
    client.post(f"{NOTES}/{frisch['id']}/review", headers=alice)

    overdue = client.get(f"{NOTES}?collection=docs&stale_days=30", headers=alice).json()
    assert [n["title"] for n in overdue] == ["Nie geprüft"]


def test_listing_can_be_narrowed_to_agent_notes(client):
    import asyncio

    setup_collection(client)
    schluessel = _act_as_key(client)
    alice = _as(schluessel, "alice")
    client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Von Hand", "body_md": "a"}
    )
    from app.knowledge.notes import create_draft_note

    draft = asyncio.run(create_draft_note("docs", "Von der KI", "b"))
    # With the role from ADR-025 — what is checked here is the provenance filter, not the approval
    # rule.
    client.post(f"{NOTES}/{draft['id']}/approve", headers=_as(schluessel, "alice", "admin"))

    agent_notes = client.get(f"{NOTES}?collection=docs&origin=agent", headers=alice).json()
    assert [n["title"] for n in agent_notes] == ["Von der KI"]
