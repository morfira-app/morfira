"""Typed properties and views (K11).

Tags say **what** a note is about; properties say **where it stands**. Only with both can the
question "which decisions are still open" be answered — and from the very note in which the
decision is recorded anyway, without maintaining a second list alongside it.

The three statements this module records: values keep their type · the frontmatter is data and not
control · an incompletely specified filter is not a filter."""

import asyncio
from datetime import date, datetime

from app.knowledge.notes import parse_property_filters, properties_from
from app.knowledge.retriever import matches_filter, property_matches, retrieve
from tests.conftest import API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


# --- Werte lesen (rein) ------------------------------------------------------------------------


def test_frontmatter_values_keep_their_type():
    """Turning everything into strings would be simpler — and would make every later comparison
    and every sort a guessing game again."""
    props = properties_from(
        {"status": "offen", "betrag": 1200, "geprueft": True, "bereiche": ["personal", "finanzen"]}
    )
    assert props == {
        "status": "offen",
        "betrag": 1200,
        "geprueft": True,
        "bereiche": ["personal", "finanzen"],
    }


def test_dates_become_iso_strings():
    """JSON has no dates. Without this normalization, saving would fail first — at a place that has
    nothing to do with frontmatter."""
    props = properties_from({"frist": date(2027, 3, 1), "zuletzt": datetime(2026, 7, 30, 8, 15)})
    assert props["frist"] == "2027-03-01"
    assert props["zuletzt"].startswith("2026-07-30T08:15")


def test_tags_stay_out_of_the_properties():
    """`tags` has had its own column since W5. Two truths about the same piece of information are
    worse than an incomplete one."""
    props = properties_from({"tags": ["urlaub"], "status": "offen"})
    assert props == {"status": "offen"}


def test_an_empty_key_is_no_property():
    assert properties_from({"": "x", "  ": "y", "status": "offen"}) == {"status": "offen"}


# --- Filter lesen (rein) -----------------------------------------------------------------------


def test_an_incomplete_filter_is_no_filter():
    """`?property=status=` means "I forgot the value", not "value is empty" — otherwise a half-typed
    filter would silently return an empty view."""
    assert parse_property_filters(["status=offen", "bereich=personal"]) == {
        "status": "offen",
        "bereich": "personal",
    }
    assert parse_property_filters(["status=", "=offen", "  ", "kaputt"]) == {}
    assert parse_property_filters(None) == {}


def test_a_value_may_contain_the_separator():
    """“2027-03-01=x” would be contrived, “note://a=b” would not — splitting happens at the
    **first** character."""
    assert parse_property_filters(["quelle=a=b"]) == {"quelle": "a=b"}


# --- Vergleichen (rein) ------------------------------------------------------------------------


def test_property_criteria_are_and_joined():
    """Unlike tags: two properties narrow things down — "open **and** personnel"."""
    have = {"status": "offen", "bereich": "personal"}
    assert property_matches(have, {"status": "offen", "bereich": "personal"}) is True
    assert property_matches(have, {"status": "offen", "bereich": "finanzen"}) is False


def test_a_missing_property_never_matches():
    """No value is not the empty value — otherwise every note without `status` would count as
    "open"."""
    assert property_matches({"bereich": "personal"}, {"status": "offen"}) is False
    assert property_matches(None, {"status": "offen"}) is False


def test_a_list_value_matches_any_entry():
    """`bereiche: [personal, finanzen]` belongs to both views."""
    have = {"bereiche": ["personal", "finanzen"]}
    assert property_matches(have, {"bereiche": "finanzen"}) is True
    assert property_matches(have, {"bereiche": "einkauf"}) is False


def test_values_compare_by_meaning_not_by_spelling():
    """The filter comes from an address, where everything is text. If the caller had to guess the
    YAML
    type that someone else once wrote, the view would be unusable."""
    assert property_matches({"betrag": 1200}, {"betrag": "1200.0"}) is True
    assert property_matches({"geprueft": True}, {"geprueft": "true"}) is True
    assert property_matches({"status": "Offen"}, {"status": "offen"}) is True
    assert property_matches({"betrag": 1200}, {"betrag": "zwölfhundert"}) is False


def test_no_property_filter_lets_everything_through():
    """Additive like the other criteria — without a filter, retrieval behaves as before."""
    assert matches_filter(None, None, None, None, properties=None, document_properties={}) is True
    assert matches_filter(None, None, None, None, properties={}, document_properties=None) is True


def test_properties_combine_with_the_other_criteria():
    assert (
        matches_filter(
            "Personal",
            None,
            "Personal/Vertraege",
            None,
            properties={"status": "offen"},
            document_properties={"status": "offen"},
        )
        is True
    )
    assert (
        matches_filter(
            "Personal",
            None,
            "Finanzen",
            None,
            properties={"status": "offen"},
            document_properties={"status": "offen"},
        )
        is False
    )


# --- On the stored existing data ---------------------------------------------------------------


def _create(client, title: str, body: str, folder: str | None = None) -> dict:
    payload = {"collection": "docs", "title": title, "body_md": body}
    if folder:
        payload["folder"] = folder
    response = client.post(NOTES, headers=API_HEADERS, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_a_saved_note_carries_its_properties(client):
    setup_collection(client)
    note = _create(
        client,
        "Vertrag Muster GmbH",
        "---\nstatus: offen\nfrist: 2027-03-01\nbetrag: 1200\ntags: [vertrag]\n---\n\nText.\n",
    )
    assert note["properties"] == {"status": "offen", "frist": "2027-03-01", "betrag": 1200}
    assert note["tags"] == ["vertrag"]

    fetched = client.get(f"{NOTES}/{note['id']}", headers=API_HEADERS).json()
    assert fetched["properties"]["frist"] == "2027-03-01"


def test_frontmatter_title_is_data_not_a_rename(client):
    """A frontmatter field that secretly changes the identity of a note would be the most unpleasant
    kind of surprise — `title:` ends up in the properties, not on the record."""
    setup_collection(client)
    note = _create(client, "Echter Titel", "---\ntitle: Anderer Titel\n---\n\nText.\n")
    assert note["title"] == "Echter Titel"
    assert note["properties"] == {"title": "Anderer Titel"}


def test_editing_removes_a_property_that_is_gone(client):
    """Properties are **replaced**, not added to: someone who removes `status` from the frontmatter
    does not expect the note to remain in the "all open" view."""
    setup_collection(client)
    note = _create(client, "Aufgabe", "---\nstatus: offen\nbereich: personal\n---\n\nText.\n")
    updated = client.put(
        f"{NOTES}/{note['id']}",
        headers=API_HEADERS,
        json={"body_md": "---\nbereich: personal\n---\n\nText.\n"},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["properties"] == {"bereich": "personal"}


def test_the_listing_becomes_a_view(client):
    """The core of K11: the same list, narrowed to one property."""
    setup_collection(client)
    _create(client, "Offen A", "---\nstatus: offen\nbereich: personal\n---\n\na\n")
    _create(client, "Offen B", "---\nstatus: offen\nbereich: finanzen\n---\n\nb\n")
    _create(client, "Erledigt", "---\nstatus: erledigt\nbereich: personal\n---\n\nc\n")
    _create(client, "Ohne Angabe", "Kein Frontmatter.\n")

    offen = client.get(f"{NOTES}?collection=docs&property=status=offen", headers=API_HEADERS).json()
    assert sorted(n["title"] for n in offen) == ["Offen A", "Offen B"]

    beides = client.get(
        f"{NOTES}?collection=docs&property=status=offen&property=bereich=personal",
        headers=API_HEADERS,
    ).json()
    assert [n["title"] for n in beides] == ["Offen A"]


def test_retrieval_can_be_narrowed_to_a_property(client):
    """The view affects not only the list but also the answer: "answer only from the open items"
    is the same filter."""
    setup_collection(client)
    _create(client, "Offener Punkt", "---\nstatus: offen\n---\n\nThema Verlaengerung.\n")
    _create(client, "Abgeschlossen", "---\nstatus: erledigt\n---\n\nThema Verlaengerung.\n")

    async def titles(properties: dict[str, str] | None) -> list[str]:
        result = await retrieve(
            "docs", "Thema Verlaengerung", top_k=10, max_distance=2.0, properties=properties
        )
        return sorted(hit.title for hit in result.hits)

    # Control check first: without a filter both notes find the same topic. Without this line the
    # test would also be green if the second note failed to show up for a completely different
    # reason.
    assert asyncio.run(titles(None)) == ["Abgeschlossen", "Offener Punkt"]
    assert asyncio.run(titles({"status": "offen"})) == ["Offener Punkt"]
