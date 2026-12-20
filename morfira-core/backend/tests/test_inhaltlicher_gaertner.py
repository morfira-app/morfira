"""The content gardener (Knowledge expansion M7, ADR-062).

The promise: **The gardener finds contradictions, changes nothing and reports the same thing on
every run.**
The prefilter deterministically chooses the pairs a model is to judge; the judgment is tied to the
content of both sections and applies to exactly these versions. Expired deadlines
it finds without a model."""

from datetime import date

from app.knowledge.contradiction_filter import (
    conflicts,
    expired_deadlines,
    facts,
    pair_key,
)
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
CANDIDATES = f"{NOTES}/contradiction-candidates?collection=docs"
CHECKS = f"{NOTES}/contradiction-checks"
REPORT = f"{NOTES}/gardening?collection=docs"

PREISE = "# Preise\n\nDer Stundensatz für einen Gesellen beträgt 58 € netto.\n"
KALKULATION = "# Kalkulation\n\nFür Angebote kalkulieren wir die Gesellenstunde mit 54 € netto.\n"


# --------------------------------------------------------------------------- reine Regeln


def test_values_are_recognised_where_v2_missed_them():
    """The errors the counter-check found in spike V2: amounts before a space, times
    with a colon, units with a hyphen."""
    found = {(f.kind, f.value) for f in facts("Geselle 58 € netto, ab 6:30 Uhr, 7-Kubikmeter.")}
    assert ("betrag", "58") in found
    assert ("uhrzeit", "6:30") in found
    assert ("mass", "7") in found


def test_identifiers_and_dates_are_not_values():
    found = facts("Siehe ADR 0345, Mig. 0051 und PR #477, Stand 2026-10-29, Port :5499.")
    assert found == []


def test_a_conflict_needs_a_shared_noun_and_different_values():
    assert [c.kind for c in conflicts(PREISE, KALKULATION)] == ["betrag"]
    # Different matter, no shared noun: no candidate.
    assert conflicts(PREISE, "Der Container für Bauschutt kostet 390 €.") == []
    # The same value is no contradiction.
    assert conflicts(PREISE, "Die Gesellenstunde kostet 58 € netto.") == []


def test_a_comparison_is_not_a_second_statement():
    """If the value on one side also appears on the other, they only compare — even if it
    appears there without a unit (as in the spike log from V2)."""
    a = "Ollama braucht 894,9 s je 100 Abschnitte, der Core-Prozess 142,1."
    b = "Der Core-Prozess braucht 142,1 s je 100 Abschnitte."
    assert conflicts(a, b) == []


def test_durations_are_compared_in_one_unit():
    a = "Unsere Angebote sind 30 Tage gültig."
    assert [c.kind for c in conflicts(a, "Jedes Angebot gilt 6 Wochen.")] == ["dauer"]
    assert (
        conflicts("Die Sitzung im Angebot hält 1 Tag.", "Die Sitzung im Angebot hält 24 h.") == []
    )


def test_pair_key_is_the_content_not_the_order():
    assert pair_key(PREISE, KALKULATION) == pair_key(KALKULATION, PREISE)
    assert pair_key(PREISE, KALKULATION) != pair_key(PREISE, KALKULATION + " ")


def test_expired_deadlines_skip_quotes_and_the_future():
    heute = date(2026, 10, 29)
    found = expired_deadlines("Der Rahmenvertrag gilt bis 31.12.2025.", heute)
    assert [(d.match, d.ended) for d in found] == [("gilt bis 31.12.2025", date(2025, 12, 31))]
    assert expired_deadlines("Der Rahmenvertrag gilt bis 31.12.2027.", heute) == []
    # A quotation is an example, not a deadline — the only hit in spike V2 was exactly that.
    assert expired_deadlines("Datumsangaben („gilt bis 2025“) als eigener Befund.", heute) == []
    # A year ends with its last day.
    assert expired_deadlines("Rabatt gültig bis 2026.", heute) == []


# --------------------------------------------------------------------------- via the API


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "gaertner", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str, groups: str = "") -> dict[str, str]:
    headers = {"X-API-Key": key, "X-End-User": user}
    if groups:
        headers["X-End-User-Groups"] = groups
    return headers


def _setup(client):
    setup_collection(client)
    # The test embedder maps letter frequencies — the threshold is calibrated to e5.
    client.put(
        "/api/v1/admin/settings/gardener_contradiction_similarity",
        headers=ADMIN_HEADERS,
        json={"value": "0.5"},
    )
    key = _act_as_key(client)
    return _as(key, "alice"), _as(key, "chef", "admin")


def _note(client, headers, title, body, visibility="shared"):
    res = client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": body, "visibility": visibility},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _report(client, headers):
    res = client.get(REPORT, headers=headers)
    assert res.status_code == 200, res.text
    return res.json()


def _verdict(candidate, verdict, **extra):
    return {
        "pair_key": candidate["pair_key"],
        "chunk_a": candidate["a"]["chunk_id"],
        "chunk_b": candidate["b"]["chunk_id"],
        "verdict": verdict,
        "subject": "Stundensatz Geselle",
        "reason": "A nennt 58 €, B 54 € für dieselbe Gesellenstunde.",
        "confidence": "hoch",
        "model": "@test/modell",
        **extra,
    }


def test_only_the_approver_group_may_ask_and_store(client):
    alice, chef = _setup(client)
    _note(client, alice, "Preise", PREISE)
    _note(client, alice, "Kalkulation", KALKULATION)
    res = client.get(CANDIDATES, headers=alice)
    assert res.status_code == 403
    assert res.json()["code"] == "CONTRADICTION_CHECK_FORBIDDEN"
    candidate = client.get(CANDIDATES, headers=chef).json()["candidates"][0]
    res = client.post(
        CHECKS,
        headers=alice,
        json={"collection": "docs", "results": [_verdict(candidate, "contradiction")]},
    )
    assert res.status_code == 403


def test_candidate_carries_both_sections_their_surroundings_and_the_values(client):
    alice, chef = _setup(client)
    _note(client, alice, "Preise", PREISE)
    _note(client, alice, "Kalkulation", KALKULATION)
    body = client.get(CANDIDATES, headers=chef).json()
    assert body["open"] == 1 and body["checked"] == 0
    candidate = body["candidates"][0]
    assert {candidate["a"]["title"], candidate["b"]["title"]} == {"Preise", "Kalkulation"}
    assert candidate["conflicts"][0]["kind"] == "betrag"
    assert "58 €" in candidate["a"]["text"] + candidate["b"]["text"]
    assert "context" in candidate["a"]
    # No judgment yet: no finding, but the report says that a pair is unchecked.
    report = _report(client, chef)
    assert report["counts"]["contradiction"] == 0
    assert report["counts"]["contradiction_open"] == 1


def test_a_verdict_becomes_a_finding_with_its_reason(client):
    alice, chef = _setup(client)
    _note(client, alice, "Preise", PREISE)
    _note(client, alice, "Kalkulation", KALKULATION)
    candidate = client.get(CANDIDATES, headers=chef).json()["candidates"][0]
    res = client.post(
        CHECKS,
        headers=chef,
        json={"collection": "docs", "results": [_verdict(candidate, "contradiction")]},
    )
    assert res.json() == {"stored": 1, "stale": 0}
    report = _report(client, alice)  # visible to everyone who sees both notes
    finding = next(f for f in report["findings"] if f["kind"] == "contradiction")
    assert finding["explanation"].startswith("Widerspricht „")
    assert "58 €" in finding["explanation"]
    assert finding["detail"]["model"] == "@test/modell"
    assert finding["other_key"] == candidate["pair_key"]
    # Flat on the finding, because row tokens do not read nested fields (walkthrough M7).
    assert finding["other_id"] == finding["detail"]["other_id"]
    assert report["counts"]["contradiction"] == 1
    assert report["counts"]["contradiction_open"] == 0
    # A second run reports the same — and does not ask again.
    assert _report(client, alice)["findings"] == report["findings"]
    assert client.get(CANDIDATES, headers=chef).json()["candidates"] == []


def test_a_verdict_holds_only_for_these_texts(client):
    alice, chef = _setup(client)
    _note(client, alice, "Preise", PREISE)
    kalkulation = _note(client, alice, "Kalkulation", KALKULATION)
    candidate = client.get(CANDIDATES, headers=chef).json()["candidates"][0]
    client.post(
        CHECKS,
        headers=chef,
        json={"collection": "docs", "results": [_verdict(candidate, "contradiction")]},
    )
    res = client.put(
        f"{NOTES}/{kalkulation['id']}",
        headers=alice,
        json={"body_md": KALKULATION.replace("54 €", "56 €"), "base_version": 1},
    )
    assert res.status_code == 200, res.text
    report = _report(client, chef)
    assert report["counts"]["contradiction"] == 0
    assert report["counts"]["contradiction_open"] == 1
    # The old judgment on the old text is discarded on saving, not silently carried over.
    res = client.post(
        CHECKS,
        headers=chef,
        json={"collection": "docs", "results": [_verdict(candidate, "contradiction")]},
    )
    assert res.json() == {"stored": 0, "stale": 1}


def test_a_key_that_does_not_match_the_texts_is_not_stored(client):
    """The key must match today's content of the named sections — an arbitrary
    key on real sections would otherwise remain as a judgment that belongs to no text."""
    alice, chef = _setup(client)
    _note(client, alice, "Preise", PREISE)
    _note(client, alice, "Kalkulation", KALKULATION)
    candidate = client.get(CANDIDATES, headers=chef).json()["candidates"][0]
    forged = {**_verdict(candidate, "contradiction"), "pair_key": "0" * 64}
    res = client.post(CHECKS, headers=chef, json={"collection": "docs", "results": [forged]})
    assert res.json() == {"stored": 0, "stale": 1}


def test_outdated_names_the_old_side_and_none_is_quiet(client):
    alice, chef = _setup(client)
    preise = _note(client, alice, "Preise", PREISE)
    _note(client, alice, "Kalkulation", KALKULATION)
    candidate = client.get(CANDIDATES, headers=chef).json()["candidates"][0]
    side = "a" if candidate["a"]["note_id"] == preise["id"] else "b"
    client.post(
        CHECKS,
        headers=chef,
        json={"collection": "docs", "results": [_verdict(candidate, "outdated", outdated=side)]},
    )
    finding = next(f for f in _report(client, chef)["findings"] if f["kind"] == "outdated")
    assert finding["note_id"] == preise["id"]
    # The section carries only the main heading — it is not repeated next to the title.
    assert finding["explanation"].startswith("Vermutlich veraltet — „Kalkulation“ sagt es anders")
    client.post(
        CHECKS, headers=chef, json={"collection": "docs", "results": [_verdict(candidate, "none")]}
    )
    report = _report(client, chef)
    assert report["counts"]["outdated"] == report["counts"]["contradiction"] == 0
    assert report["counts"]["contradiction_open"] == 0


def test_a_dismissed_contradiction_stays_dismissed(client):
    alice, chef = _setup(client)
    _note(client, alice, "Preise", PREISE)
    _note(client, alice, "Kalkulation", KALKULATION)
    candidate = client.get(CANDIDATES, headers=chef).json()["candidates"][0]
    client.post(
        CHECKS,
        headers=chef,
        json={"collection": "docs", "results": [_verdict(candidate, "contradiction")]},
    )
    finding = next(f for f in _report(client, alice)["findings"] if f["kind"] == "contradiction")
    res = client.post(
        f"{NOTES}/gardening/dismiss",
        headers=alice,
        json={
            "collection": "docs",
            "kind": "contradiction",
            "note_id": finding["note_id"],
            "other_key": finding["other_key"],
        },
    )
    assert res.status_code == 201, res.text
    report = _report(client, alice)
    assert report["counts"]["contradiction"] == 0
    assert report["dismissed"] == 1


def test_a_private_note_never_becomes_a_candidate_for_someone_else(client):
    alice, chef = _setup(client)
    _note(client, alice, "Preise", PREISE, visibility="private")
    _note(client, alice, "Kalkulation", KALKULATION)
    assert client.get(CANDIDATES, headers=chef).json()["open"] == 0


def test_neighbouring_sections_of_one_note_overlap_and_are_skipped(client):
    alice, chef = _setup(client)
    _note(
        client,
        alice,
        "Stundensätze",
        "## Geselle\n\nDer Stundensatz für einen Gesellen beträgt 58 € netto.\n\n"
        "## Kalkulation\n\nFür Angebote kalkulieren wir die Gesellenstunde mit 54 € netto.\n",
    )
    assert client.get(CANDIDATES, headers=chef).json()["open"] == 0
    _note(
        client,
        alice,
        "Handbuch",
        "## Geselle\n\nDer Stundensatz für einen Gesellen beträgt 58 € netto.\n\n"
        "## Werkzeug\n\nDie Bohrmaschine liegt im Lager im Regal links.\n\n"
        "## Kalkulation\n\nFür Angebote kalkulieren wir die Gesellenstunde mit 54 € netto.\n",
    )
    pairs = client.get(CANDIDATES, headers=chef).json()["candidates"]
    assert any(c["a"]["title"] == c["b"]["title"] == "Handbuch" for c in pairs)


def test_an_expired_deadline_is_a_finding_without_a_model(client):
    alice, chef = _setup(client)
    note = _note(
        client, alice, "Rahmenvertrag", "# Rahmenvertrag\n\nDer Vertrag gilt bis 31.12.2025.\n"
    )
    report = _report(client, alice)
    finding = next(f for f in report["findings"] if f["kind"] == "expired")
    assert finding["note_id"] == note["id"]
    assert "31.12.2025" in finding["explanation"]
    res = client.post(
        f"{NOTES}/gardening/dismiss",
        headers=alice,
        json={
            "collection": "docs",
            "kind": "expired",
            "note_id": note["id"],
            "other_key": finding["other_key"],
        },
    )
    assert res.status_code == 201, res.text
    assert _report(client, alice)["counts"]["expired"] == 0
