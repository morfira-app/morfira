"""Unit tests for hybrid retrieval reranking (pure, no DB / model)."""

from app.knowledge.rerank import rerank_hits
from app.knowledge.vector_store import SearchHit


def _hit(content: str, distance: float, *, uri: str, weight: float = 1.0) -> SearchHit:
    return SearchHit(content=content, distance=distance, weight=weight, title=uri, uri=uri)


def test_lexical_match_overtakes_marginally_closer_vector_hit():
    # 'b' is a hair closer by embedding, but only 'a' actually contains the query terms.
    hits = [
        _hit("the quick brown fox jumps over", distance=0.18, uri="a"),
        _hit("an unrelated paragraph of prose", distance=0.16, uri="b"),
    ]
    ranked = rerank_hits("quick brown fox", hits, top_k=2)
    assert [h.uri for h in ranked] == ["a", "b"]


def test_order_is_preserved_when_signals_agree():
    hits = [
        _hit("alpha alpha alpha", distance=0.10, uri="a"),
        _hit("beta beta beta", distance=0.50, uri="b"),
    ]
    ranked = rerank_hits("alpha", hits, top_k=2)
    assert [h.uri for h in ranked] == ["a", "b"]


def test_truncates_to_top_k():
    hits = [_hit(f"doc {i}", distance=0.1 * i, uri=f"u{i}") for i in range(5)]
    ranked = rerank_hits("doc", hits, top_k=2)
    assert len(ranked) == 2


def test_weight_boosts_a_curated_chunk():
    # Same text/distance; the heavier-weighted chunk must come first.
    hits = [
        _hit("policy text", distance=0.20, uri="light", weight=1.0),
        _hit("policy text", distance=0.20, uri="curated", weight=5.0),
    ]
    ranked = rerank_hits("policy", hits, top_k=2)
    assert ranked[0].uri == "curated"


def test_empty_input_returns_empty():
    assert rerank_hits("anything", [], top_k=3) == []


def test_heading_and_title_count_for_the_lexical_signal():
    """ADR-048: The word is in the heading, not in the section — measured on the instance
    (`## Anforderungen` under "Kundenprojekt Bäckerei Schmidt")."""
    question = "Welche Anforderungen hat das Kundenprojekt Bäckerei Schmidt?"
    hits = [
        SearchHit(
            content="Wir zählen nicht Logos, wir verbinden Systeme.",
            distance=0.17,
            weight=1.0,
            title="Marketing",
            uri="m",
            meta={"heading": "Marketing › Einwandbehandlung"},
        ),
        SearchHit(
            content="- Bestellannahme per Telefon digitalisieren\n- Tagesumsatz je Filiale",
            distance=0.19,
            weight=1.0,
            title="Kundenprojekt Bäckerei Schmidt GmbH",
            uri="k",
            meta={"heading": "Kundenprojekt Bäckerei Schmidt › Anforderungen"},
        ),
    ]
    assert rerank_hits(question, hits, top_k=1)[0].uri == "k"


def test_function_words_do_not_count_as_matches():
    """“das”, “hat”, “welche” appear almost everywhere — they must not pull any section to the
    front."""
    hits = [
        _hit("das hat welche und die der", distance=0.18, uri="fuellwoerter"),
        _hit("inhaltlich passend: Pakete der Agentur", distance=0.20, uri="pakete"),
    ]
    ranked = rerank_hits("Welche Pakete hat das Angebot?", hits, top_k=2)
    assert ranked[0].uri == "pakete"
