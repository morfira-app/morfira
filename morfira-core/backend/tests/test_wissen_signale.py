"""Signals from usage (knowledge expansion M3, ADR-059).

The promise: **Maintenance learns which note it needs first** — often used as evidence and
not confirmed, reported as wrong, or asked about and not present. And that without
personal data: no counter knows a person, the gap list only the sanitized question text."""

import asyncio
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import KnowledgeGap, NoteCitation, PassageCitation
from app.knowledge.retriever import retrieve
from app.knowledge.signals import display_question, normalize_question, purge_old_signals
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection
from tests.test_note_proposals import NOTES, TEXT, _as, _note, _setup

GARDENING = f"{NOTES}/gardening?collection=docs"


def _set(client, key: str, value: str) -> None:
    res = client.put(f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value})
    assert res.status_code == 200, res.text


def _rows(model) -> list:
    async def load() -> list:
        async with get_session_factory()() as session:
            return list((await session.execute(select(model))).scalars().all())

    return asyncio.run(load())


def _ask(question: str, **kwargs) -> None:
    asyncio.run(retrieve("docs", question, **kwargs))


# --- Without personal data (pure) --------------------------------------------------------------


def test_a_question_is_counted_without_personal_values():
    assert normalize_question("  Wie   erreiche ich max@firma.de ?") == "wie erreiche ich ⟨email⟩"
    assert normalize_question("Wie melde ich mich krank?") == normalize_question(
        "wie melde ich mich KRANK"
    )
    assert len(normalize_question("x " * 400)) <= 300


def test_a_question_reads_like_one_again():
    assert display_question("wie melde ich mich krank") == "Wie melde ich mich krank?"


# --- Belege ------------------------------------------------------------------------------------


def test_every_answer_counts_its_sources_per_passage(client):
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    _set(client, "knowledge_gap_score", "0.01")  # the test embedder hits weakly
    _ask("Regiestunden Stundensatz")
    _ask("Regiestunden Stundensatz")
    # Per note an answer counts once — even if it cites two sections from it. Otherwise
    # "4× as evidence" would mean two answers (seen in the walkthrough).
    notes = [r for r in _rows(NoteCitation) if str(r.document_id) == note["id"]]
    assert sum(r.count for r in notes) == 2
    passages = {r.heading: r.count for r in _rows(PassageCitation)}
    assert len(passages) >= 2 and all(count == 2 for count in passages.values()), passages
    # The note says so itself — without a question and without a person.
    read = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    assert read["citation_count"] == 2
    assert read["citation_label"].startswith("2× als Beleg seit ")


def test_a_passage_that_does_not_fit_is_no_citation(client):
    """A section below the threshold was in the context but evidences nothing. In the walkthrough
    otherwise every question about the radiator counted the vacation note too, because in the small
    set of data every
    section ended up among the first five."""
    alice, _, _ = _setup(client)
    _note(client, alice)
    _set(client, "knowledge_gap_score", "0.99")
    _ask("Wie entlüfte ich einen Heizkörper?")
    assert _rows(NoteCitation) == [] and _rows(PassageCitation) == []
    assert [g.question for g in _rows(KnowledgeGap)] == ["wie entlüfte ich einen heizkörper"]


def test_link_suggestions_and_the_admin_test_are_no_answers(client):
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    _note(client, alice, title="Anfahrt", body="# Anfahrt\n\nRegiestunden und Anfahrt kosten.\n")
    client.get(f"{NOTES}/{note['id']}/link-suggestions", headers=alice)
    client.post(
        "/api/v1/admin/retrieval-test",
        headers=ADMIN_HEADERS,
        json={"collection": "docs", "query": "Regiestunden"},
    )
    assert _rows(NoteCitation) == []
    assert _rows(KnowledgeGap) == []


def test_only_the_known_callers_opt_out():
    """Guard (spike V4): an evidence counter that sees only one path says the wrong thing. Every
    call of `retrieve()` counts — except those named here, which evidence no answer. Whoever
    switches
    off another one must enter and justify it here."""
    root = Path(__file__).resolve().parents[1] / "app"
    opted_out = sorted(
        str(path.relative_to(root))
        for path in root.rglob("*.py")
        if re.search(r"(?<!`)record_usage\s*=\s*False", path.read_text(encoding="utf-8"))
    )
    assert opted_out == [
        "api/routes/admin_knowledge.py",  # retrieval test of the administration
        "knowledge/notes.py",  # reference proposals
    ]


# --- Gaps --------------------------------------------------------------------------------------


def test_a_question_without_a_fitting_passage_becomes_a_gap_and_closes_again(client):
    alice, _, _ = _setup(client)
    _note(client, alice)
    _set(client, "knowledge_gap_score", "0.99")  # everything below: gap
    _ask("Wie melde ich mich krank?")
    _ask("wie melde ich mich KRANK")
    gaps = _rows(KnowledgeGap)
    assert [(g.kind, g.question, g.count) for g in gaps] == [
        ("question", "wie melde ich mich krank", 2)
    ]
    # The same question now finds something suitable — the gap is closed.
    _set(client, "knowledge_gap_score", "0.01")
    _ask("Wie melde ich mich krank?")
    assert _rows(KnowledgeGap) == []


def test_the_gap_list_can_be_switched_off(client):
    alice, _, _ = _setup(client)
    _note(client, alice)
    _set(client, "knowledge_gap_score", "0")
    _ask("Wie melde ich mich krank?")
    assert _rows(KnowledgeGap) == []


def test_an_empty_search_is_a_gap_unless_it_was_narrowed_or_meaningless(client):
    alice, _, _ = _setup(client)
    # An empty area: otherwise the test embedder always finds something via meaning.
    setup_collection(client, "leer")
    client.get(f"{NOTES}/search?collection=leer&q=Zinkdachrinne", headers=alice)
    client.get(f"{NOTES}/search?collection=leer&q=xy", headers=alice)
    client.get(f"{NOTES}/search?collection=leer&q=Blechdose&folder=Kunden", headers=alice)
    gaps = _rows(KnowledgeGap)
    assert [(g.kind, g.question) for g in gaps] == [("search", "zinkdachrinne")]


# --- Findings in the maintenance report --------------------------------------------------------


def test_often_cited_and_unconfirmed_replaces_the_plain_stale_finding(client):
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    _set(client, "knowledge_gap_score", "0.01")
    _set(client, "gardener_hot_citations", "2")
    _ask("Regiestunden Stundensatz")
    _ask("Regiestunden Stundensatz")
    report = client.get(GARDENING, headers=alice).json()
    kinds = {(f["kind"], f["note_id"]) for f in report["findings"]}
    assert ("hot_unreviewed", note["id"]) in kinds
    assert ("stale", note["id"]) not in kinds, "dieselbe Notiz nicht zweimal"
    assert report["counts"]["hot_unreviewed"] == 1
    hot = next(f for f in report["findings"] if f["kind"] == "hot_unreviewed")
    assert "Beleg einer Antwort" in hot["explanation"]
    # Confirmed: no finding anymore.
    client.post(f"{NOTES}/{note['id']}/review", headers=alice)
    report = client.get(GARDENING, headers=alice).json()
    assert report["counts"]["hot_unreviewed"] == 0


def test_a_thumbs_down_makes_the_note_disputed_until_it_is_confirmed(client):
    alice, _, key = _setup(client)
    note = _note(client, alice)
    client.post(f"{NOTES}/{note['id']}/review", headers=alice)
    client.post(
        f"{NOTES}/answer-feedback",
        headers=_as(key, "bob"),
        json={"rating": -1, "comment": "Satz veraltet", "document_id": note["id"]},
    )
    report = client.get(GARDENING, headers=alice).json()
    disputed = [f for f in report["findings"] if f["kind"] == "disputed"]
    assert [f["note_id"] for f in disputed] == [note["id"]]
    assert "„Satz veraltet“" in disputed[0]["explanation"]
    # Whoever confirms has seen the message.
    client.post(f"{NOTES}/{note['id']}/review", headers=alice)
    assert client.get(GARDENING, headers=alice).json()["counts"]["disputed"] == 0


def test_asked_twice_appears_once_dismissed_it_is_gone(client):
    alice, _, _ = _setup(client)
    _note(client, alice)
    _set(client, "knowledge_gap_score", "0.99")
    _ask("Wo liegt der Containerschlüssel?")
    report = client.get(GARDENING, headers=alice).json()
    assert report["counts"]["asked_unanswered"] == 0, "einmal gefragt ist kein Auftrag"
    _ask("Wo liegt der Containerschlüssel?")
    report = client.get(GARDENING, headers=alice).json()
    asked = [f for f in report["findings"] if f["kind"] == "asked_unanswered"]
    assert [f["title"] for f in asked] == ["Wo liegt der containerschlüssel?"]
    assert asked[0]["note_id"] == ""
    assert "2-mal gefragt" in asked[0]["explanation"]
    res = client.post(
        f"{NOTES}/gardening/dismiss",
        headers=alice,
        json={
            "collection": "docs",
            "kind": "asked_unanswered",
            "note_id": "",
            "other_key": asked[0]["other_key"],
        },
    )
    assert res.status_code == 201, res.text
    assert client.get(GARDENING, headers=alice).json()["counts"]["asked_unanswered"] == 0
    # Dismissed is not forgotten: still counted, just no longer in the report.
    assert _rows(KnowledgeGap)[0].dismissed_at is not None


def test_a_private_note_is_not_reported_to_others(client):
    alice, _, key = _setup(client)
    note = _note(client, alice, visibility="private")
    _set(client, "knowledge_gap_score", "0.01")
    _set(client, "gardener_hot_citations", "1")
    _ask("Regiestunden Stundensatz")
    report = client.get(GARDENING, headers=_as(key, "bob")).json()
    assert note["id"] not in {f["note_id"] for f in report["findings"]}


# --- Aufbewahrung ------------------------------------------------------------------------------


def test_old_signals_are_purged(client):
    alice, _, _ = _setup(client)
    _note(client, alice)
    _set(client, "knowledge_gap_score", "0.01")
    _ask("Regiestunden Stundensatz")
    _set(client, "knowledge_gap_score", "0.99")
    _ask("Wo liegt der Containerschlüssel?")
    assert _rows(NoteCitation) and _rows(KnowledgeGap)
    counts = asyncio.run(purge_old_signals(datetime.now(UTC) + timedelta(days=2)))
    assert counts["note_citations"] == 1 and counts["passage_citations"] >= 1
    assert counts["knowledge_gaps"] == 1
    assert _rows(NoteCitation) == [] and _rows(PassageCitation) == [] and _rows(KnowledgeGap) == []


def test_text_constant_is_still_the_shared_fixture():
    """The note from the proposal tests carries the words that are asked about here."""
    assert "Regiestunden" in TEXT and "Stundensatz" in TEXT
