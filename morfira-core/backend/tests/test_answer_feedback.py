"""Feedback on an answer from Knowledge (Knowledge expansion M2, ADR-058).

The promise: **A thumbs-down with the correct information ends up as a proposal on the
evidence note** — at the cited section, decided like any proposal, and no second note is
created. Without a correction it stays a piece of feedback that knows its evidence note."""

import asyncio

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import Feedback
from app.knowledge.answer_feedback import insert_into_section
from tests.test_note_proposals import NOTES, PROPOSALS, TEXT, _as, _note, _setup

FEEDBACK = f"{NOTES}/answer-feedback"


# --- Insert at the section (pure) --------------------------------------------------------------


def test_the_correction_ends_the_cited_section():
    result = insert_into_section(TEXT, "Regiestunden", "Seit 1. November: 58 €.")
    assert result == (
        "# Regiestunden\n\nStundensatz: 55 €\nAnfahrt: 30 €\n\nSeit 1. November: 58 €.\n\n"
        "## Abrechnung\n\nBinnen 14 Tagen.\n"
    )


def test_a_heading_path_finds_the_nested_section():
    """The chunker names the location with its path (`Regiestunden › Abrechnung`)."""
    result = insert_into_section(TEXT, "Regiestunden › Abrechnung", "Ab 2027: 10 Tage.")
    assert result.endswith("## Abrechnung\n\nBinnen 14 Tagen.\n\nAb 2027: 10 Tage.\n")


def test_a_renamed_parent_still_finds_the_section():
    """A location from an earlier version: the parent section has since been renamed."""
    result = insert_into_section(TEXT, "Regie › Abrechnung", "Ab 2027: 10 Tage.")
    assert result.endswith("Binnen 14 Tagen.\n\nAb 2027: 10 Tage.\n")


def test_a_vanished_section_appends_instead_of_losing_the_correction():
    result = insert_into_section(TEXT, "Gibt es nicht mehr", "Neu.")
    assert result == TEXT.rstrip() + "\n\nNeu.\n"


def test_without_heading_the_text_before_the_first_heading_is_meant():
    body = "Vorwort.\n\n## Teil\n\nInhalt.\n"
    assert insert_into_section(body, None, "Ergänzt.") == (
        "Vorwort.\n\nErgänzt.\n\n## Teil\n\nInhalt.\n"
    )


def test_a_heading_inside_a_code_block_is_not_a_section():
    body = "## Echt\n\nA.\n\n```\n## kein Abschnitt\n```\n\n## Weiter\n\nB.\n"
    result = insert_into_section(body, "kein Abschnitt", "X.")
    assert result.endswith("B.\n\nX.\n"), "nicht im Codeblock gelandet"


# --- End to end --------------------------------------------------------------------------------


def _feedback_rows() -> list[Feedback]:
    async def load() -> list[Feedback]:
        async with get_session_factory()() as session:
            return list((await session.execute(select(Feedback))).scalars().all())

    return asyncio.run(load())


def test_thumbs_down_with_a_correction_proposes_at_the_cited_note(client):
    alice, chef, key = _setup(client)
    note = _note(client, alice)
    bob = _as(key, "bob")
    res = client.post(
        FEEDBACK,
        headers=bob,
        json={
            # This is how it arrives from an Apps action: text parameters, unused ones as "".
            "rating": "-1",
            "session_id": "apps-1",
            "message_no": "0",
            "setup": "",
            "question": "Was kostet eine Regiestunde?",
            "comment": "Der Satz ist veraltet",
            "correction": "Seit 1. November: 58 €.",
            "document_id": note["id"],
            "heading": "Regiestunden",
        },
    )
    assert res.status_code == 201, res.text
    proposal = res.json()["proposal"]
    assert proposal["origin"] == "feedback"
    assert proposal["author"] == "bob"
    assert "Der Satz ist veraltet" in proposal["reason"]
    assert "Was kostet eine Regiestunde?" in proposal["reason"]
    assert "Stundensatz: 55 €\nAnfahrt: 30 €\n\nSeit 1. November: 58 €." in proposal["body_md"]

    # The reporter may refine it (they are the author), but may not decide it.
    edited = client.put(
        f"{PROPOSALS}/{proposal['id']}",
        headers=bob,
        json={"body_md": TEXT.replace("55 €", "58 €")},
    )
    assert edited.status_code == 200, edited.text
    assert client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=bob).status_code == 403
    accepted = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["note"]["body_md"] == TEXT.replace("55 €", "58 €")

    titles = [n["title"] for n in client.get(f"{NOTES}?collection=docs", headers=alice).json()]
    assert titles == ["Regiestunden"], "keine zweite Notiz"

    rows = _feedback_rows()
    assert [(r.rating, r.category, str(r.document_id), r.heading) for r in rows] == [
        (-1, "knowledge_answer", note["id"], "Regiestunden")
    ]
    assert rows[0].message_id == "apps-1#0"


def test_thumbs_down_without_a_correction_is_feedback_only(client):
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    res = client.post(
        FEEDBACK,
        headers=alice,
        json={"rating": -1, "comment": "Falsch", "correction": "", "document_id": note["id"]},
    )
    assert res.status_code == 201, res.text
    assert res.json()["proposal"] is None
    assert client.get(f"{NOTES}/{note['id']}", headers=alice).json()["open_proposals"] == 0
    assert [str(r.document_id) for r in _feedback_rows()] == [note["id"]]


def test_thumbs_up_needs_nothing_but_the_rating(client):
    alice, _, _ = _setup(client)
    res = client.post(FEEDBACK, headers=alice, json={"rating": 1, "session_id": "apps-2"})
    assert res.status_code == 201, res.text
    assert [(r.rating, r.document_id) for r in _feedback_rows()] == [(1, None)]


def test_a_correction_needs_to_say_what_is_wrong(client):
    """Whoever decides should know why — a correction without a reason is hard to review."""
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    res = client.post(
        FEEDBACK,
        headers=alice,
        json={"rating": -1, "correction": "58 €", "document_id": note["id"]},
    )
    assert res.status_code == 422
    assert _feedback_rows() == []


def test_feedback_cannot_name_a_note_the_caller_cannot_see(client):
    """Otherwise the upkeep count of other people's private notes could be filled from outside
    (M3)."""
    alice, _, key = _setup(client)
    note = _note(client, alice, visibility="private")
    res = client.post(
        FEEDBACK,
        headers=_as(key, "bob"),
        json={"rating": -1, "comment": "x", "correction": "y", "document_id": note["id"]},
    )
    assert res.status_code == 404
    assert _feedback_rows() == []


def test_zero_is_not_a_rating(client):
    alice, _, _ = _setup(client)
    assert client.post(FEEDBACK, headers=alice, json={"rating": 0}).status_code == 422
