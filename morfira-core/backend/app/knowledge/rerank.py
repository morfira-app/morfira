"""Hybrid reranking of retrieval candidates (dependency-free).

The vector store returns the nearest chunks by embedding distance alone. That single signal can
mis-rank when several chunks are semantically close but only some actually contain the query's
terms. We therefore over-fetch candidates and re-order them by a transparent weighted fusion of
two signals — embedding similarity and lexical term overlap — then keep the top_k. The per-chunk
ingestion ``weight`` scales the fused score so curated/boosted chunks surface earlier.

The fusion is a plain weighted sum (not RRF) on purpose: it stays decisive and explainable on the
small candidate sets retrieval produces, where rank-only fusion ties on swapped adjacent pairs.
Pure and deterministic: no I/O, no model — cheap to run and easy to test."""

import re
from collections.abc import Sequence

from app.knowledge.vector_store import SearchHit, lexical_overlap

# Share of the fused score driven by lexical overlap; the rest is embedding similarity.
_LEXICAL_WEIGHT = 0.4
_WORD_RE = re.compile(r"\w+", re.UNICODE)

# Filler words of a question carry no meaning but counted as hits (ADR-048): "Welche … hat
# das …" made every section with "das" and "hat" a half hit. Deliberately short and only
# function words — dropping a content word would be worse than keeping a filler word.
_STOPWORDS = frozenset(
    """aber alle allem allen aller alles als also am an ans auch auf aus bei beim bin bis bist da
    damit dann das dass dein deine dem den der des dessen dich die dies diese diesem diesen dieser
    dieses dir doch dort du durch ein eine einem einen einer eines er es etwas euch euer für gegen
    gibt hab habe haben hat hatte hier hin ich ihr ihre im in ins ist ja jede jedem jeden jeder
    jedes kann kein keine können man mein meine mich mir mit muss nach nicht noch nun nur ob oder
    ohne sein seine sich sie sind so soll sollen über um und uns unser unsere unter viel vom von
    vor war waren warum was weil welche welchem welchen welcher welches wenn wer werden wie wieder
    wir wird wo wurde zu zum zur
    the a an and or of to in on at for is are was were be by with what which who how""".split()
)


def _terms(text: str) -> set[str]:
    return {t for t in _WORD_RE.findall(text.lower()) if len(t) > 1 and t not in _STOPWORDS}


def _searchable_text(hit: SearchHit) -> str:
    """What the word match reads: title and heading path **and** text of the section.

    A section under "## Anforderungen" mostly does not contain the word itself — it is in the
    heading (chunker K7). Asked "Welche Anforderungen hat das Kundenprojekt …", the word channel
    found the section, the reranking threw it out again (visual check 2026-10-05). The word
    channel itself already counts the title; the reranking has to see the same."""
    heading = hit.meta.get("heading") if isinstance(hit.meta, dict) else None
    return " ".join(
        part
        for part in (hit.title, heading if isinstance(heading, str) else "", hit.content)
        if part
    )


def _vector_similarity(distance: float) -> float:
    """Map cosine distance (0–2) to a [0, 1] similarity — higher means closer."""
    return 1.0 - min(max(distance, 0.0), 2.0) / 2.0


def _lexical_score(query_terms: set[str], content: str) -> float:
    """Fraction of distinct query terms that appear in the chunk — in [0, 1].

    Umlauts normalized and, from five characters on, also as a word start (ADR-043): "Zielgruppe"
    matches "Zielgruppen", "Geschäftsidee" matches "Geschaeftsidee". Exact hits count as before."""
    if not query_terms:
        return 0.0
    return lexical_overlap(sorted(query_terms), content)


def _match(query_terms: set[str], hit: SearchHit) -> float:
    """How well a section fits the question — meaning and wording, **without** weight."""
    return (1.0 - _LEXICAL_WEIGHT) * _vector_similarity(hit.distance) + (
        _LEXICAL_WEIGHT * _lexical_score(query_terms, _searchable_text(hit))
    )


def match_scores(query: str, hits: Sequence[SearchHit]) -> list[float]:
    """The match score per section, in the order of the hits (M3, ADR-059).

    Without the weight of the confirmation (`hit.weight`): whether the knowledge **fits** the
    question is a different question from whether it is maintained — otherwise every question on
    unconfirmed knowledge would show up as a gap. Spike V3 measured the value in exactly this
    form; the vector distance alone did not separate answerable from unanswerable questions (e5
    puts almost everything between 0.1 and 0.25)."""
    query_terms = _terms(query)
    return [_match(query_terms, hit) for hit in hits]


def rerank_hits(query: str, hits: Sequence[SearchHit], top_k: int) -> list[SearchHit]:
    """Re-order candidate hits by fused vector + lexical score, return at most top_k.

    Behaviour-preserving on already-good orderings: when lexical overlap agrees with embedding
    distance the order is kept. Stable — ties fall back to the incoming (vector-distance) order."""
    if not hits:
        return []
    query_terms = _terms(query)

    def fused(hit: SearchHit) -> float:
        return max(hit.weight, 0.0) * _match(query_terms, hit)

    indexed = list(enumerate(hits))
    ranked = sorted(indexed, key=lambda pair: (-fused(pair[1]), pair[0]))
    return [hit for _, hit in ranked[:top_k]]
