"""Filtered retrieval and section-precise citations (K7).

Two of the four retrieval levers: **filtering** ("answer only from
personnel knowledge") and **evidencing** (the citation names the location, not just the
document)."""

from app.knowledge.retriever import deduplicate_sources, format_context, matches_filter
from app.knowledge.vector_store import SearchHit
from tests.conftest import API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _hit(title: str, heading: str = "", distance: float = 0.1, uri: str = "note://x") -> SearchHit:
    return SearchHit(
        content=f"Inhalt von {heading or title}",
        distance=distance,
        weight=1.0,
        title=title,
        uri=uri,
        meta={"heading": heading} if heading else {},
    )


# --- Filterregel (rein) ------------------------------------------------------------------------


def test_folder_filter_includes_the_subtree():
    """“From personnel knowledge” must not stop at the top level."""
    assert matches_filter("Personal", None, "Personal", None) is True
    assert matches_filter("Personal", None, "Personal/Formulare", None) is True
    assert matches_filter("Personal", None, "Finanzen", None) is False
    assert matches_filter("Personal", None, None, None) is False


def test_folder_filter_does_not_match_a_similar_name():
    """“Personal” is not “Personalrat” — a pure prefix comparison would have confused them."""
    assert matches_filter("Personal", None, "Personalrat", None) is False


def test_tags_are_or_joined():
    """Whoever names two tags almost always means "any of them"; an AND would silently
    yield an empty answer."""
    tags = frozenset({"urlaub", "antrag"})
    assert matches_filter(None, tags, None, ["antrag"]) is True
    assert matches_filter(None, tags, None, ["urlaub", "sonstiges"]) is True
    assert matches_filter(None, tags, None, ["kantine"]) is False
    assert matches_filter(None, tags, None, None) is False


def test_no_filter_lets_everything_through():
    assert matches_filter(None, None, None, None) is True
    assert matches_filter(None, frozenset(), "egal", None) is True


def test_folder_and_tag_are_and_joined():
    """AND applies between the criteria — otherwise "in folder X with tag Y" could not be
    expressed."""
    assert matches_filter("Personal", frozenset({"antrag"}), "Personal", ["antrag"]) is True
    assert matches_filter("Personal", frozenset({"antrag"}), "Finanzen", ["antrag"]) is False


# --- Zitate ------------------------------------------------------------------------------------


def test_context_names_the_passage():
    """The model can only cite what is in the context."""
    context = format_context([_hit("Handbuch", "Personal › Urlaub")])
    assert "[1] Handbuch › Personal › Urlaub:" in context


def test_context_without_structure_stays_as_before():
    """Ingested PDFs and mails have no headings — their line must not change."""
    assert format_context([_hit("Rechnung.pdf")]).startswith("[1] Rechnung.pdf:")


def test_two_passages_of_one_note_are_two_sources():
    """They are two different places to look things up. Collapsing them to the document
    would throw away exactly the precision that K7 adds."""
    sources = deduplicate_sources(
        [_hit("Handbuch", "Urlaub", 0.1), _hit("Handbuch", "Krankmeldung", 0.2)]
    )
    assert {s["heading"] for s in sources} == {"Urlaub", "Krankmeldung"}


def test_the_same_passage_twice_stays_one_source():
    sources = deduplicate_sources(
        [_hit("Handbuch", "Urlaub", 0.3), _hit("Handbuch", "Urlaub", 0.1)]
    )
    assert len(sources) == 1
    assert sources[0]["distance"] == 0.1  # the better hit wins


def test_sources_without_structure_carry_no_heading_field():
    """An empty field would be a statement that is not true."""
    assert "heading" not in deduplicate_sources([_hit("Rechnung.pdf")])[0]


def test_context_and_sources_count_alike():
    """The `[n]` of an answer is the nth entry of the findings (knowledge expansion M2). Before, the
    context counted per hit, the list per finding: two hits from "Urlaub" pushed
    "Krankmeldung" to [3] in the context, while in the list it stood in second place."""
    hits = [
        _hit("Handbuch", "Urlaub", 0.1),
        _hit("Handbuch", "Urlaub", 0.2),
        _hit("Handbuch", "Krankmeldung", 0.3),
    ]
    context = format_context(hits)
    assert context.count("[1] Handbuch › Urlaub:") == 2
    assert "[2] Handbuch › Krankmeldung:" in context
    assert "[3]" not in context
    sources = deduplicate_sources(hits)
    assert [(s["ref"], s["heading"]) for s in sources] == [(1, "Urlaub"), (2, "Krankmeldung")]


# --- End to end --------------------------------------------------------------------------------


def _chunk_meta(document_id: str) -> list[dict]:
    """The metadata of a note's sections, straight from the database."""
    import asyncio
    import uuid as _uuid

    async def run() -> list[dict]:
        from sqlalchemy import select

        from app.db.database import get_session_factory
        from app.db.models import Chunk

        async with get_session_factory()() as session:
            rows = (
                (
                    await session.execute(
                        select(Chunk)
                        .where(Chunk.document_id == _uuid.UUID(document_id))
                        .order_by(Chunk.position)
                    )
                )
                .scalars()
                .all()
            )
        return [row.meta or {} for row in rows]

    return asyncio.run(run())


def test_a_saved_note_stores_its_heading_path(client):
    """The path must arrive at the **stored section** — a correct decomposition that loses its
    provenance on the way is of no use to the citation."""
    setup_collection(client)
    created = client.post(
        NOTES,
        headers=API_HEADERS,
        json={
            "collection": "docs",
            "title": "Handbuch",
            "body_md": (
                "# Personal\n\n## Urlaub\n\nAnträge gehen an die Personalabteilung.\n\n"
                "## Krankmeldung\n\nAb dem dritten Tag.\n"
            ),
        },
    )
    assert created.status_code == 201, created.text

    metas = _chunk_meta(created.json()["id"])
    assert [m.get("heading") for m in metas] == ["Personal › Urlaub", "Personal › Krankmeldung"]
    assert metas[0]["heading_path"] == ["Personal", "Urlaub"]


def test_note_tags_travel_to_the_chunk(client):
    """Without a tag on the section a filter below document level cannot take effect."""
    setup_collection(client)
    created = client.post(
        NOTES,
        headers=API_HEADERS,
        json={
            "collection": "docs",
            "title": "Antrag",
            "body_md": "---\ntags: [urlaub, formular]\n---\n\n# Ablauf\n\nFormular ausfüllen.\n",
        },
    )
    assert created.status_code == 201, created.text
    assert _chunk_meta(created.json()["id"])[0]["tags"] == ["urlaub", "formular"]
