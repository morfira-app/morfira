"""Harvesting from conversations (K9, §8 point 2) — “that was a good answer, remember it".

The moment knowledge arises is rarely the moment someone creates a note. These
tests record that harvesting shortens the route without giving up the promises: the text comes from
the history, evidence is checked instead of believed, and what comes out is a draft."""

import asyncio

from app.knowledge.harvest import Exchange, compose_note, title_from_question
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
HARVEST = f"{NOTES}/harvest"


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "ernte", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str) -> dict[str, str]:
    return {"X-API-Key": key, "X-End-User": user}


def _record(session_id: str, question: str, answer: str, besitzer: str | None = "alice") -> None:
    """Write a conversation into the history — the way the gateway does it: under an identity.

    `besitzer=None` stands for the run without identity (administration, system, foreign access);
    only
    an unrestricted principal may harvest from it (ADR-026)."""

    async def run() -> None:
        from app.gateway.history import persist_exchange
        from app.knowledge.acl import current_end_user
        from app.pluginkernel.contracts import ChatMessage

        token = current_end_user.set(besitzer)
        try:
            await persist_exchange(
                session_id, "fake-model", [ChatMessage(role="user", content=question)], answer, 1, 2
            )
        finally:
            current_end_user.reset(token)

    asyncio.run(run())


# --- Title and form (pure) ---------------------------------------------------------------------


def test_title_comes_from_the_question_without_the_question_mark():
    """A title is a statement about the content, not a question to it."""
    assert title_from_question("Wie beantrage ich Urlaub?") == "Wie beantrage ich Urlaub"


def test_a_long_question_is_cut_at_a_word_boundary():
    title = title_from_question("Wie " + "sehr lange Frage " * 20)
    assert len(title) <= 84
    assert title.endswith("…")
    assert "  " not in title


def test_an_empty_question_still_yields_a_title():
    """Without a title there would be no note — the case must not fail."""
    assert title_from_question("") == "Notiz aus Gespräch"


def test_the_question_travels_with_the_answer():
    """An answer without its question can no longer be placed in three weeks."""
    body = compose_note(Exchange("Wie beantrage ich Urlaub?", "Über das Formular."), "s1", [], [])
    assert body.startswith("> Wie beantrage ich Urlaub?")
    assert "Über das Formular." in body


def test_note_sources_become_links_and_others_are_only_named():
    """A `[[link]]` to a PDF would be a dead entry that the gardener reports as a gap."""
    body = compose_note(Exchange("F", "A"), "s1", ["Urlaubsantrag"], ["Rechnung.pdf"])
    assert "[[Urlaubsantrag]]" in body
    assert "[[Rechnung.pdf]]" not in body
    assert "Rechnung.pdf" in body


def test_a_harvest_without_evidence_says_so():
    """Silence would be dangerous here: unsupported model text that looks like knowledge."""
    assert "Ohne Belege" in compose_note(Exchange("F", "A"), "s1", [], [])


# --- End to end --------------------------------------------------------------------------------


def test_harvesting_produces_a_draft_with_agent_origin(client):
    """The core promise: what a model has said becomes knowledge only after human approval — and
    the origin stays visible afterwards."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _record("sitzung-1", "Wie beantrage ich Urlaub?", "Über das Formular im Intranet.")

    res = client.post(
        HARVEST, headers=alice, json={"collection": "docs", "session_id": "sitzung-1"}
    )
    assert res.status_code == 201, res.text
    draft = res.json()
    assert draft["status"] == "draft"
    assert draft["origin"] == "agent"
    assert draft["title"] == "Wie beantrage ich Urlaub"
    assert "Über das Formular im Intranet." in draft["body_md"]

    # A draft is not stock — it sits in the queue, not in the note list.
    assert client.get(f"{NOTES}?collection=docs", headers=alice).json() == []
    queue = client.get(f"{NOTES}?collection=docs&drafts=true", headers=alice).json()
    assert [n["title"] for n in queue] == ["Wie beantrage ich Urlaub"]


def test_the_text_comes_from_the_history_not_from_the_caller(client):
    """Otherwise “aus dem Gespräch geerntet” (harvested from the conversation) would be an origin
    statement that proves nothing."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _record("sitzung-2", "Frage?", "Die echte Antwort.")

    draft = client.post(
        HARVEST,
        headers=alice,
        # “body_md" is not provided for in the schema and must have no effect.
        json={"collection": "docs", "session_id": "sitzung-2", "body_md": "Untergeschoben."},
    ).json()
    assert "Die echte Antwort." in draft["body_md"]
    assert "Untergeschoben." not in draft["body_md"]


def test_a_verified_note_source_becomes_a_real_link(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    note = client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Urlaubsantrag", "body_md": "Formular."},
    ).json()
    _record("sitzung-3", "Urlaub?", "Siehe das Formular.")

    draft = client.post(
        HARVEST,
        headers=alice,
        json={"collection": "docs", "session_id": "sitzung-3", "sources": [note["uri"]]},
    ).json()
    assert draft["linked_notes"] == ["Urlaubsantrag"]
    assert "[[Urlaubsantrag]]" in draft["body_md"]
    assert draft["dropped_sources"] == 0


def test_an_invented_source_is_dropped_and_counted(client):
    """The evidence list comes from the caller — it is checked anyway."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _record("sitzung-4", "Frage?", "Antwort.")

    draft = client.post(
        HARVEST,
        headers=alice,
        json={
            "collection": "docs",
            "session_id": "sitzung-4",
            "sources": ["note://gibt-es-nicht"],
        },
    ).json()
    assert draft["linked_notes"] == []
    assert draft["dropped_sources"] == 1
    assert "gibt-es-nicht" not in draft["body_md"]


def test_a_foreign_private_note_cannot_be_claimed_as_a_source(client):
    """Otherwise harvesting would be a detour to learn the title of someone else's personal note."""
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    private = client.post(
        NOTES,
        headers=alice,
        json={
            "collection": "docs",
            "title": "Gehalt",
            "body_md": "vertraulich",
            "visibility": "private",
        },
    ).json()
    # Bob's conversation — if he harvested from a foreign one, he would not get this far since
    # ADR-026.
    _record("sitzung-5", "Frage?", "Antwort.", besitzer="bob")

    draft = client.post(
        HARVEST,
        headers=bob,
        json={"collection": "docs", "session_id": "sitzung-5", "sources": [private["uri"]]},
    ).json()
    assert draft["linked_notes"] == []
    assert "Gehalt" not in draft["body_md"]
    assert draft["dropped_sources"] == 1


def test_harvesting_a_session_without_an_answer_fails_clearly(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    res = client.post(HARVEST, headers=alice, json={"collection": "docs", "session_id": "leer"})
    assert res.status_code == 404
    assert res.json()["code"] == "NO_ANSWER_TO_HARVEST"


def test_the_latest_answer_is_harvested(client):
    """Two rounds in the same conversation: the last one is harvested, with *its* question."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _record("sitzung-6", "Erste Frage?", "Erste Antwort.")
    _record("sitzung-6", "Zweite Frage?", "Zweite Antwort.")

    draft = client.post(
        HARVEST, headers=alice, json={"collection": "docs", "session_id": "sitzung-6"}
    ).json()
    assert "Zweite Antwort." in draft["body_md"]
    assert "Erste Antwort." not in draft["body_md"]
    assert draft["title"] == "Zweite Frage"


# --- A conversation belongs to a human (ADR-026) -------------------------------------------------


def test_a_foreign_session_cannot_be_harvested(client):
    """The `session_id` is no secret — it travels along in every request. Without an owner check
    anyone who knows one would harvest from other people's conversations."""
    setup_collection(client)
    schluessel = _act_as_key(client)
    _record("sitzung-alice", "Was verdient der Chef?", "Das steht in der Gehaltsliste.")

    fremd = client.post(
        HARVEST,
        headers=_as(schluessel, "bob"),
        json={"collection": "docs", "session_id": "sitzung-alice"},
    )
    assert fremd.status_code == 404
    # Word for word the same as “keine Antwort" (no answer): whoever may not learns nothing about
    # the session existing.
    assert fremd.json()["code"] == "NO_ANSWER_TO_HARVEST"

    eigen = client.post(
        HARVEST,
        headers=_as(schluessel, "alice"),
        json={"collection": "docs", "session_id": "sitzung-alice"},
    )
    assert eigen.status_code == 201, eigen.text
    assert eigen.json()["harvested_from"] == "sitzung-alice"


def test_a_session_without_an_owner_is_reserved_for_the_administration(client):
    """Created without identity — administration, system run, foreign access. Harvesting from it as
    if
    it were one's own conversation would attribute foreign content to a person."""
    setup_collection(client)
    schluessel = _act_as_key(client)
    _record("sitzung-ohne", "Frage?", "Antwort.", besitzer=None)

    als_mensch = client.post(
        HARVEST,
        headers=_as(schluessel, "alice"),
        json={"collection": "docs", "session_id": "sitzung-ohne"},
    )
    assert als_mensch.status_code == 404

    # The internal route (no request, so an unrestricted principal) gets through — that is the
    # path by which administration and system runs work.
    import asyncio

    from app.knowledge.harvest import harvest_from_session

    entwurf = asyncio.run(harvest_from_session("docs", "sitzung-ohne"))
    assert entwurf["harvested_from"] == "sitzung-ohne"
    assert entwurf["status"] == "draft"


def test_the_history_records_who_asked(client):
    """The owner arises on writing, not on harvesting — otherwise it could be guessed."""
    import asyncio

    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import ChatHistory

    setup_collection(client)
    _record("sitzung-besitz", "Frage?", "Antwort.", besitzer="carla")

    async def besitzer() -> set[str | None]:
        async with get_session_factory()() as session:
            rows = await session.execute(
                select(ChatHistory.end_user).where(ChatHistory.session_id == "sitzung-besitz")
            )
            return set(rows.scalars().all())

    assert asyncio.run(besitzer()) == {"carla"}
