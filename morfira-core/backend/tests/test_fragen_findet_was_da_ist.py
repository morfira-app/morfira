"""“Fragen” (asking) finds what is there (ADR-043).

Measured on the instance (2026-10-02): the question about the first segment of the business idea
came back with
“keine Informationen” (no information), and the note “Geschaeftsidee” was not among the sources. The
retrieval fetched candidates **only** from the vector search — and with an embedder that finds
unrelated notes
0.92–0.95 similar, the nearest vectors are arbitrary. In addition, the instance's E5 model never got
the prefixes
it was trained with, and the time zone of the daily note was accepted as
free text."""

import asyncio
from types import SimpleNamespace
from typing import Any

from app.knowledge.embeddings import EmbeddingService, plugin_options, with_prefix
from app.knowledge.retriever import merge_hits, retrieve
from app.knowledge.vector_store import SearchHit, lexical_overlap, lexical_terms
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
FRAGE = "Welche Zielgruppe nennt die Geschäftsidee als erstes Segment?"


def _set(client, key: str, value: str) -> int:
    return client.put(
        f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value}
    ).status_code


def _note(client, title: str, body: str) -> None:
    res = client.post(
        NOTES, headers=API_HEADERS, json={"collection": "docs", "title": title, "body_md": body}
    )
    assert res.status_code == 201, res.text


def _bestand(client) -> None:
    setup_collection(client)
    _note(
        client,
        "Geschaeftsidee",
        "# Geschäftsidee\n\nDie Zielgruppen in Reihenfolge: Segment 0 sind Handwerksbetriebe "
        "und Kleinbetriebe, Segment A Kanzleien.",
    )
    _note(client, "Kantine", "Mittags von elf bis vierzehn Uhr gibt es warmes Essen.")
    _note(client, "Urlaub", "Anträge bitte zwei Wochen vorher stellen.")
    _note(client, "Parken", "Die Stellplätze hinter dem Haus sind für Gäste reserviert.")


def _titles(result: Any) -> list[str]:
    return [source["title"] for source in result.sources]


# --- rein ----------------------------------------------------------------------------------------


def test_the_words_of_a_question_carry_the_lexical_channel():
    assert lexical_terms(FRAGE) == [
        "welche",
        "zielgruppe",
        "nennt",
        "die",
        "geschäftsidee",
        "als",
        "erstes",
        "segment",
    ]
    assert lexical_terms("Wie war 2026?") == ["wie", "war"]


def test_umlauts_and_word_beginnings_match():
    """“Zielgruppe” matches “Zielgruppen”, “Geschäftsidee” matches “Geschaeftsidee”."""
    text = "Geschaeftsidee: die Zielgruppen"
    assert lexical_overlap(["zielgruppe", "geschäftsidee"], text) == 1.0
    assert lexical_overlap(["kantine"], text) == 0.0
    # Short words only exactly — “die” must not match “dienstag”.
    assert lexical_overlap(["die"], "dienstag") == 0.0


def test_merging_keeps_the_vector_hits_first_and_drops_repeats():
    a = SearchHit(content="x", distance=0.1, weight=1.0, title="A", uri="u", document_id="1")
    b = SearchHit(content="y", distance=0.9, weight=1.0, title="B", uri="u", document_id="2")
    same_as_a = SearchHit(
        content="x", distance=0.1, weight=1.0, title="A", uri="u", document_id="1"
    )
    assert merge_hits([a], [same_as_a, b]) == [a, b]


def test_prefixes_go_to_the_text_not_to_the_plugin():
    options = {"model": "e5", "query_prefix": "query: ", "document_prefix": "passage: "}
    assert with_prefix(options, ["Frage"], "query") == ["query: Frage"]
    assert with_prefix(options, ["Abschnitt"], "document") == ["passage: Abschnitt"]
    assert with_prefix({"model": "x"}, ["Text"], "query") == ["Text"]
    assert plugin_options(options) == {"model": "e5"}


def test_the_embedding_service_prefixes_by_purpose():
    received: list[tuple[list[str], dict[str, Any]]] = []

    class Recorder:
        async def embed(self, texts: list[str], options: dict[str, Any]) -> list[list[float]]:
            received.append((texts, options))
            return [[1.0, 0.0] for _ in texts]

    service = EmbeddingService(capacity=10)
    service._plugin = lambda _collection: Recorder()  # type: ignore[method-assign,assignment,return-value]
    collection = SimpleNamespace(
        name="c",
        embedder_plugin="p",
        embedding_dim=2,
        embedder_options={"model": "e5", "query_prefix": "query: ", "document_prefix": "passage: "},
    )
    asyncio.run(service.embed_query(collection, "Frage"))  # type: ignore[arg-type]
    asyncio.run(service.embed_texts(collection, ["Abschnitt"]))  # type: ignore[arg-type]
    assert received == [
        (["query: Frage"], {"model": "e5"}),
        (["passage: Abschnitt"], {"model": "e5"}),
    ]


# --- end to end -----------------------------------------------------------------------------------


def test_a_question_finds_the_note_that_carries_its_words(client):
    """The vector search delivers nothing here (distance so tight that no candidate gets through) —
    the
    words of the question still bring the note into the sources."""
    _bestand(client)
    assert _set(client, "retriever_max_distance", "0.0001") == 200

    result = asyncio.run(retrieve("docs", FRAGE))
    assert "Geschaeftsidee" in _titles(result)
    assert "Kantine" not in _titles(result)


def test_without_the_lexical_channel_the_question_found_nothing(client):
    """The counter-check — this is how it stood on the instance."""
    _bestand(client)
    assert _set(client, "retriever_max_distance", "0.0001") == 200
    assert _set(client, "retriever_hybrid", "false") == 200

    result = asyncio.run(retrieve("docs", FRAGE))
    assert "Geschaeftsidee" not in _titles(result)


def test_an_unknown_time_zone_is_rejected_when_set_not_when_used(client):
    assert _set(client, "notes_daily_timezone", "Europe/Berlin") == 200
    assert _set(client, "notes_daily_timezone", "Europa/Berlin") == 400
