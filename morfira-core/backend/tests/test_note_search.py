"""Note search (K4): fusion of three signals, filters, visibility.

The fusion is tested as a pure function — it is the actual decision and must not depend on a
dialect. The SQL signals themselves (tsvector, pg_trgm) only run on PostgreSQL; they are
deliberately **not** reimplemented here, see `test_note_search_postgres.py`."""

import uuid

from app.knowledge.note_search import (
    INTRODUCTION_FLOOR,
    SIGNAL_WEIGHTS,
    TRIGRAM_FLOOR,
    fuse,
    snippet_for,
)
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
SEARCH = f"{NOTES}/search"


def _id(n: int) -> uuid.UUID:
    return uuid.UUID(int=n)


# --- Verschmelzung (rein) ---------------------------------------------------------------------


def test_weights_sum_to_one():
    """Otherwise a hit's score would no longer be comparable with 1.0 and the display would lie."""
    assert abs(sum(SIGNAL_WEIGHTS.values()) - 1.0) < 1e-9


def test_agreement_beats_a_single_strong_signal():
    """The core of the fusion: agreement beats volume.

    A note that all three signals find mediocre ranks above one that only the full text
    finds perfectly — which is exactly why the signals are fetched separately instead of
    filtered."""
    ranked = fuse(
        {
            "fulltext": {_id(1): 1.0, _id(2): 0.6},
            "trigram": {_id(2): 0.6},
            "vector": {_id(2): 0.7},
        }
    )
    assert [m.document_id for m in ranked] == [_id(2), _id(1)]
    assert ranked[0].signals == {"fulltext": 0.6, "trigram": 0.6, "vector": 0.7}


def test_missing_signal_counts_as_zero_not_as_renormalised():
    """A missing signal must not extrapolate a hit upward — otherwise every note that is known to
    only a single signal would beat broadly supported hits."""
    only_fulltext = fuse({"fulltext": {_id(1): 1.0}})[0]
    assert abs(only_fulltext.score - SIGNAL_WEIGHTS["fulltext"]) < 1e-9


def test_scores_are_clamped_and_zero_is_dropped():
    ranked = fuse({"fulltext": {_id(1): 5.0, _id(2): 0.0, _id(3): -1.0}})
    assert [m.document_id for m in ranked] == [_id(1)]
    assert ranked[0].signals["fulltext"] == 1.0


def test_ranking_is_stable_for_equal_scores():
    """A tie must not come out the other way around on every call."""
    signals = {"fulltext": {_id(2): 0.5, _id(1): 0.5}}
    assert [m.document_id for m in fuse(signals)] == [m.document_id for m in fuse(signals)]


def test_unknown_signal_is_ignored():
    """A signal without weight must not secretly shift the result."""
    assert fuse({"telepathie": {_id(1): 1.0}}) == []


def test_a_weak_vector_alone_does_not_introduce_a_note():
    """The difference between search and retrieval.

    A weak vector signal is enough to recognize topically adjacent notes — but not to put them
    into a result list. Otherwise a search answers with half the collection, especially with a weak
    embedder."""
    assert fuse({"vector": {_id(1): 0.6}}) == []
    assert [m.document_id for m in fuse({"vector": {_id(1): 0.9}})] == [_id(1)]


def test_the_vector_floor_is_adjustable_because_embedders_differ():
    """How close "close" is depends on the embedder — which is why the threshold is a setting.

    Measured against the bundled `hash_embedder`, two completely unrelated German notes score about
    0.79: a search for a file number that appears nowhere still returns a hit. A deployment with a
    placeholder embedder must be able to raise the threshold without a deployment with a real
    model suffering for it."""
    noise = {"vector": {_id(1): 0.79}}
    assert [m.document_id for m in fuse(noise)] == [_id(1)]  # default 0.75 lets it through
    assert fuse(noise, {**INTRODUCTION_FLOOR, "vector": 0.9}) == []


def test_a_weak_vector_still_ranks_a_note_that_was_found_lexically():
    """Suppressing is not ignoring: whoever already has the hit may still rate it."""
    ranked = fuse({"fulltext": {_id(1): 0.5, _id(2): 0.5}, "vector": {_id(2): 0.6}})
    assert [m.document_id for m in ranked] == [_id(2), _id(1)]
    assert ranked[0].signals["vector"] == 0.6


def test_the_compound_case_survives_the_floor():
    """The case K4 has three signals for in the first place: "Rechnung" finds "Rechnungsnummer" only
    via the trigram (V6: 0.47) — this hit must **not** be cut off, even though it is weak and even
    though a strong full-text hit stands next to it."""
    ranked = fuse({"fulltext": {_id(1): 1.0}, "trigram": {_id(2): 0.47}})
    assert [m.document_id for m in ranked] == [_id(1), _id(2)]


def test_trigram_floor_is_below_the_measured_compound_case():
    """V6 measured 0.47 for "Rechnungsnummer" ↔ "Rechnung" — the threshold must lie below that,
    otherwise exactly the case this signal exists for drops out."""
    assert TRIGRAM_FLOOR < 0.47
    assert INTRODUCTION_FLOOR["trigram"] <= TRIGRAM_FLOOR


# --- Ausschnitt -------------------------------------------------------------------------------


def test_snippet_shows_the_match():
    body = "Vorspann " * 40 + "das Aktenzeichen AZ-2026-4711 gilt " + "Nachspann " * 40
    snippet = snippet_for(body, "AZ-2026-4711")
    assert "AZ-2026-4711" in snippet
    assert snippet.startswith("…") and snippet.endswith("…")


def test_snippet_without_a_hit_falls_back_to_the_beginning():
    assert snippet_for("Kurzer Text ohne Treffer", "unauffindbar").startswith("Kurzer Text")


def test_snippet_of_an_empty_note_is_empty():
    assert snippet_for("", "egal") == ""


# --- API --------------------------------------------------------------------------------------


def _act_as_key(client) -> str:
    res = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "suche", "scopes": ["api", "act_as"]},
    )
    return res.json()["key"]


def _as(key: str, user: str) -> dict[str, str]:
    return {"X-API-Key": key, "X-End-User": user}


def _note(client, headers, title: str, body: str, **extra) -> str:
    res = client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": body, **extra},
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


def test_search_ranks_the_matching_note_first_and_explains_why(client):
    """What is checked is the **ranking**, not the exclusion — and there is a reason for that.

    The test embedder is a letter histogram: it considers "Der Antrag geht an die
    Personalabteilung." and "Das Essen ist mittags von 11 bis 14 Uhr." to be 94 % similar (measured
    0.9447 against 0.9968). A vector signal without meaning cannot be sensibly filtered by any
    threshold; anyone who tested for exclusion here would calibrate `INTRODUCTION_FLOOR` against a
    dummy instead of real embeddings. The exclusion rule itself is therefore covered by the pure
    fusion tests, and the real behavior by `test_note_search_postgres.py`."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Urlaubsantrag", "Der Antrag geht an die Personalabteilung.")
    _note(client, alice, "Kantine", "Das Essen ist mittags von 11 bis 14 Uhr.")

    found = client.get(f"{SEARCH}?collection=docs&q=Personalabteilung", headers=alice)
    assert found.status_code == 200, found.text
    results = found.json()
    assert results[0]["title"] == "Urlaubsantrag"
    assert results[0]["score"] > results[-1]["score"]
    assert "fulltext" in results[0]["signals"], "der Treffer muss lexikalisch belegt sein"
    assert "Personalabteilung" in results[0]["snippet"]


def test_search_is_not_swallowed_by_the_id_route(client):
    """`/notes/search` must take effect before `/notes/{id}` — the same mistake as with `/graph`."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    assert client.get(f"{SEARCH}?collection=docs&q=x", headers=alice).status_code == 200


def test_search_hides_other_peoples_private_notes(client):
    """Otherwise a hit would reveal the title *and*, via the snippet, the content of someone else's
    note."""
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    _note(client, alice, "Gehalt", "Die Gehaltsverhandlung läuft.", visibility="private")
    _note(client, bob, "Gehaltsrunde offen", "Die Gehaltsverhandlung läuft auch hier.")

    titles = [
        r["title"] for r in client.get(f"{SEARCH}?collection=docs&q=Gehalt", headers=bob).json()
    ]
    assert titles == ["Gehaltsrunde offen"]
    # The owner still finds her note.
    owner_titles = {
        r["title"] for r in client.get(f"{SEARCH}?collection=docs&q=Gehalt", headers=alice).json()
    }
    assert owner_titles == {"Gehalt", "Gehaltsrunde offen"}


def test_deleted_notes_are_not_searchable(client):
    """What is in the trash counts as deleted for search — otherwise the trash would be
    ineffective, just as is already regulated for retrieval."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    note_id = _note(client, alice, "Wegwerf", "Ein eindeutiges Stichwort: Zwiebelfisch.")
    assert client.get(f"{SEARCH}?collection=docs&q=Zwiebelfisch", headers=alice).json() != []

    client.delete(f"{NOTES}/{note_id}", headers=alice)
    assert client.get(f"{SEARCH}?collection=docs&q=Zwiebelfisch", headers=alice).json() == []


def test_folder_filter_includes_subfolders(client):
    """A folder filter means the subtree — anything else contradicts the tree next to it."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Antrag A", "Formular", folder="Personal")
    _note(client, alice, "Antrag B", "Formular", folder="Personal/Formulare")
    _note(client, alice, "Antrag C", "Formular", folder="Finanzen")

    titles = {
        r["title"]
        for r in client.get(
            f"{SEARCH}?collection=docs&q=Formular&folder=Personal", headers=alice
        ).json()
    }
    assert titles == {"Antrag A", "Antrag B"}


def test_empty_query_returns_nothing(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Irgendwas", "Inhalt")
    assert client.get(f"{SEARCH}?collection=docs&q=%20", headers=alice).json() == []


# --- Cross-area (K13) ----------------------------------------------------------------------


def test_search_spans_several_collections(client):
    """**Knowledge does not end at the collection boundary** (L12/K13). Only the signals do: each
    collection brings its own embedder and its own vector dimension, so the search runs per
    area and the results are merged via the common score."""
    setup_collection(client, "docs")
    setup_collection(client, "projekte")
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Urlaubsantrag", "Zwiebelfisch im Personalwissen")
    client.post(
        NOTES,
        headers=alice,
        json={
            "collection": "projekte",
            "title": "Projektakte",
            "body_md": "Zwiebelfisch im Projekt",
        },
    )

    nur_docs = client.get(f"{SEARCH}?collection=docs&q=Zwiebelfisch", headers=alice).json()
    assert [r["title"] for r in nur_docs] == ["Urlaubsantrag"]

    beide = client.get(
        f"{SEARCH}?collection=docs&collection=projekte&q=Zwiebelfisch", headers=alice
    ).json()
    assert sorted(r["title"] for r in beide) == ["Projektakte", "Urlaubsantrag"]


def test_every_hit_names_its_collection(client):
    """Without the area on the hit, a cross-area list would be unreadable — two notes with the
    same name from two areas could not be told apart."""
    setup_collection(client, "docs")
    setup_collection(client, "projekte")
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Ablage", "Aktenzeichen AZ-2026-4711")
    client.post(
        NOTES,
        headers=alice,
        json={"collection": "projekte", "title": "Ablage", "body_md": "Aktenzeichen AZ-2026-4711"},
    )

    treffer = client.get(
        f"{SEARCH}?collection=docs&collection=projekte&q=AZ-2026-4711", headers=alice
    ).json()
    assert sorted(r["collection"] for r in treffer) == ["docs", "projekte"]


def test_the_result_limit_holds_across_collections(client):
    """Otherwise the cross-area search would return a multiple of the requested amount."""

    setup_collection(client, "docs")
    setup_collection(client, "projekte")
    alice = _as(_act_as_key(client), "alice")
    for i in range(3):
        _note(client, alice, f"A{i}", "Kennwort Zwiebelfisch")
        client.post(
            NOTES,
            headers=alice,
            json={"collection": "projekte", "title": f"B{i}", "body_md": "Kennwort Zwiebelfisch"},
        )

    treffer = client.get(
        f"{SEARCH}?collection=docs&collection=projekte&q=Zwiebelfisch&limit=4", headers=alice
    ).json()
    assert len(treffer) == 4
