"""Confirmed knowledge beats outdated knowledge (K9, §8 point 4) — as a **weight**, not as a filter.

The difference is the whole point: an unconfirmed note that answers exactly the question must
still be found. It should only yield precedence to an equivalent confirmed note.

The effect is **measured** here, not claimed: two notes with identical text — thus
identical hit quality — differ only in their confirmation state. If the
order shifts, the weight works; if it does not shift, it does not."""

from datetime import UTC, datetime, timedelta

from app.knowledge.rerank import rerank_hits
from app.knowledge.retriever import confirmation_weight
from app.knowledge.vector_store import SearchHit
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
RETRIEVAL = "/api/v1/admin/retrieval-test"

#: The same text in both notes — so the hit quality is identical and the only
#: difference is the upkeep state.
SAME_TEXT = "Der Urlaubsantrag geht an die Personalabteilung und braucht zwei Unterschriften."


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "gewicht", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str) -> dict[str, str]:
    return {"X-API-Key": key, "X-End-User": user}


def _setting(client, key: str, value: str) -> None:
    res = client.put(f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value})
    assert res.status_code == 200, res.text


def _ranking(client, query: str = "Urlaubsantrag") -> list[str]:
    body = client.post(
        RETRIEVAL, headers=ADMIN_HEADERS, json={"collection": "docs", "query": query}
    ).json()
    return [hit["title"] for hit in body["hits"]]


# --- The rule (pure) ---------------------------------------------------------------------------


def test_confirmed_counts_full_and_unconfirmed_counts_less():
    now = datetime.now(UTC)
    assert confirmation_weight(now - timedelta(days=1), now, 365, 0.9) == 1.0
    assert confirmation_weight(None, now, 365, 0.9) == 0.9


def test_a_confirmation_that_is_too_old_counts_like_none():
    """“Last confirmed four years ago" is no longer a confirmation."""
    now = datetime.now(UTC)
    assert confirmation_weight(now - timedelta(days=400), now, 365, 0.9) == 0.9


def test_the_weight_can_be_switched_off():
    """An operator who does not want this must be able to switch it off — without a code change."""
    now = datetime.now(UTC)
    assert confirmation_weight(None, now, 365, 1.0) == 1.0


# --- Measurement: does the weight shift the order? ---------------------------------------------


def _hit(title: str, weight: float) -> SearchHit:
    return SearchHit(
        content=SAME_TEXT, distance=0.2, weight=weight, title=title, uri=f"n://{title}"
    )


def test_the_weight_flips_the_order_of_two_equally_good_hits():
    """The actual measurement, at the level where the decision is made.

    Both hits have the same distance and the same text — without a weight, the
    input order decides. With the weight, the confirmed note wins."""
    unweighted = rerank_hits("Urlaubsantrag", [_hit("Unbestätigt", 1.0), _hit("Bestätigt", 1.0)], 2)
    assert [hit.title for hit in unweighted] == ["Unbestätigt", "Bestätigt"]

    weighted = rerank_hits("Urlaubsantrag", [_hit("Unbestätigt", 0.9), _hit("Bestätigt", 1.0)], 2)
    assert [hit.title for hit in weighted] == ["Bestätigt", "Unbestätigt"]


def test_a_clearly_better_unconfirmed_hit_still_wins():
    """No filter: whoever really answers the question is not displaced for lack of confirmation.
    Otherwise the knowledge base would answer worse in order to look better maintained."""
    besser = SearchHit(
        content=SAME_TEXT, distance=0.05, weight=0.9, title="Unbestätigt", uri="n://u"
    )
    schwächer = SearchHit(
        content="Etwas völlig anderes.", distance=0.6, weight=1.0, title="Bestätigt", uri="n://b"
    )
    assert [h.title for h in rerank_hits("Urlaubsantrag", [schwächer, besser], 2)] == [
        "Unbestätigt",
        "Bestätigt",
    ]


# --- Measurement end to end --------------------------------------------------------------------


def test_confirming_a_note_moves_it_up_in_real_retrieval(client):
    """The same measurement through the whole chain: two notes with the same text, one gets
    confirmed.

    Before/after on the same query — the “before" is explicitly checked too, otherwise the
    test could also be green with an order that was already like that beforehand."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Alt", "body_md": SAME_TEXT}
    )
    neu = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Neu", "body_md": SAME_TEXT}
    ).json()

    vorher = _ranking(client)
    assert vorher[:2] == ["Alt", "Neu"], vorher

    # Confirm only “Neu" — the only difference between two notes with the same text.
    client.post(f"{NOTES}/{neu['id']}/review", headers=alice)
    # A clear value, so the measurement is unambiguous and does not depend on rounding.
    _setting(client, "retriever_unconfirmed_weight", "0.5")

    nachher = _ranking(client)
    assert nachher[0] == "Neu", nachher


def test_switching_the_weight_off_restores_the_previous_order(client):
    """The counter-proof: without the weight the order is the old one again — so the shift really
    comes
    from the weight and not from the confirmation as a side effect."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Alt", "body_md": SAME_TEXT}
    )
    neu = client.post(
        NOTES, headers=alice, json={"collection": "docs", "title": "Neu", "body_md": SAME_TEXT}
    ).json()
    client.post(f"{NOTES}/{neu['id']}/review", headers=alice)

    _setting(client, "retriever_unconfirmed_weight", "0.5")
    assert _ranking(client)[0] == "Neu"

    _setting(client, "retriever_unconfirmed_weight", "1.0")
    assert _ranking(client)[0] == "Alt"


def test_a_naive_timestamp_from_sqlite_does_not_crash_the_comparison():
    """The dialect difference that struck during the build.

    PostgreSQL returns `timestamptz` **with** a time zone, SQLite the same value **without** — a
    comparison between the two throws `TypeError`. Without this normalization retrieval crashes on
    SQLite as soon as someone has confirmed a note for the first time. The same comparison sits in
    the
    gardener (`is_stale`), so it gets the same treatment there."""
    from app.knowledge.gardener import is_stale

    naiv = datetime.now(UTC).replace(tzinfo=None)
    now = datetime.now(UTC)
    assert confirmation_weight(naiv, now, 365, 0.9) == 1.0
    assert is_stale(naiv, now, 365) is False
