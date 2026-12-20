"""Search explains itself, the list knows the time, properties are findable (ADR-044).

Measured on the instance (2026-10-02): the column "Gefunden über" ("Found via") showed
`fulltext: 0.4444 · trigram: 1 · vector: 0.9139`, the finding carried `**` and `[[…]]` literally,
the column "Vorgeschlagen" ("Proposed") in the inbox stayed empty (the list delivered no
timestamps), and a
view required knowing the name of a frontmatter property."""

from app.knowledge.note_search import matched_by, plain_text, query_terms
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _act_as(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "suche", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str) -> dict[str, str]:
    return {"X-API-Key": key, "X-End-User": user}


def _note(client, headers, title: str, body: str, **extra) -> dict:
    res = client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": body, **extra},
    )
    assert res.status_code == 201, res.text
    return res.json()


# --- rein ----------------------------------------------------------------------------------------


def test_a_passage_is_text_not_markup():
    md = "# Titel\n\n**Fett** und [[Ziel|Anzeige]], [Link](https://x.de) und ![[bild.png]]\n- Punkt"
    assert plain_text(md) == "Titel Fett und Anzeige, Link und Punkt"


def test_meaning_counts_only_above_its_floor():
    """With a weak embedder every hit is "close" — below the threshold "also via
    meaning" would be a lie for every hit."""
    assert matched_by({"fulltext": 0.4, "trigram": 1.0, "vector": 0.7}, 0.75) == [
        "fulltext",
        "trigram",
    ]
    assert matched_by({"vector": 0.9}, 0.75) == ["vector"]


def test_terms_are_what_a_list_can_mark():
    assert query_terms("Rechnung prüfen, Rechnung!") == ["rechnung", "prüfen"]


# --- end to end -----------------------------------------------------------------------------


def test_a_hit_says_why_and_shows_readable_text(client):
    setup_collection(client)
    alice = _as(_act_as(client), "alice")
    _note(client, alice, "Rechnungen", "Die **Rechnungsprüfung** läuft über [[Buchhaltung]].")

    [hit] = client.get(f"{NOTES}/search?q=Rechnungsprüfung&collection=docs", headers=alice).json()
    assert hit["matched_by"][0] == "fulltext"
    assert hit["terms"] == ["rechnungsprüfung"]
    assert "**" not in hit["snippet"] and "[[" not in hit["snippet"]
    assert "Rechnungsprüfung läuft über Buchhaltung" in hit["snippet"]


def test_the_list_knows_when_and_can_show_the_latest_first(client):
    setup_collection(client)
    alice = _as(_act_as(client), "alice")
    first = _note(client, alice, "A alt", "eins")
    _note(client, alice, "B neu", "zwei")
    client.put(f"{NOTES}/{first['id']}", headers=alice, json={"body_md": "eins, geändert"})

    rows = client.get(f"{NOTES}?collection=docs&sort=updated&limit=1", headers=alice).json()
    assert [r["title"] for r in rows] == ["A alt"]
    assert rows[0]["created_at"] and rows[0]["updated_at"]

    by_title = client.get(f"{NOTES}?collection=docs", headers=alice).json()
    assert [r["title"] for r in by_title] == ["A alt", "B neu"], "ohne Angabe wie bisher"
    assert client.get(f"{NOTES}?collection=docs&sort=quatsch", headers=alice).status_code == 400


def test_properties_are_listed_with_their_values_but_not_from_foreign_private_notes(client):
    setup_collection(client)
    key = _act_as(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    _note(client, alice, "Eins", "---\nstatus: offen\nbereich: personal\n---\nText")
    _note(client, alice, "Zwei", "---\nstatus: offen\n---\nText")
    _note(client, alice, "Drei", "---\nstatus: erledigt\n---\nText")
    _note(client, bob, "Geheim", "---\ngehalt: 5000\n---\nText", visibility="private")

    props = client.get(f"{NOTES}/properties?collection=docs", headers=alice).json()
    by_key = {p["key"]: p for p in props}
    assert set(by_key) == {"status", "bereich"}, "Bobs private Eigenschaft bleibt verborgen"
    assert by_key["status"]["values"] == [
        {"value": "offen", "count": 2},
        {"value": "erledigt", "count": 1},
    ]


def test_with_a_key_only_its_values_are_listed(client):
    setup_collection(client)
    alice = _as(_act_as(client), "alice")
    _note(client, alice, "Eins", "---\nstatus: offen\n---\nText")
    _note(client, alice, "Zwei", "---\nstatus: erledigt\n---\nText")
    werte = client.get(f"{NOTES}/properties?collection=docs&key=status", headers=alice).json()
    assert werte == [{"value": "erledigt", "count": 1}, {"value": "offen", "count": 1}]
    leer = client.get(f"{NOTES}/properties?collection=docs&key=", headers=alice).json()
    assert [p["key"] for p in leer] == ["status"], "leeres key= ist kein Filter"
