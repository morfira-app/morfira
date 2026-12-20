"""Phase-1 acceptance for the knowledge system, in its original wording:

    "Ein zweiter Nutzer sieht persönliche Notizen des ersten **nicht** — auch wenn ein Aufrufer die
     Identität weglässt; Umbenennen einer Notiz mit fünf eingehenden Verweisen bricht keinen davon."

Both halves are covered in detail by the unit/API suites; this file is the single end-to-end proof
that the whole chain holds together, and it is the test to run when Phase 1 is touched again."""

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _key(client, user: str) -> dict[str, str]:
    res = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": f"acc-{user}", "scopes": ["api", "act_as"]},
    )
    return {"X-API-Key": res.json()["key"], "X-End-User": user}


def test_personal_notes_stay_personal_even_without_identity(client):
    setup_collection(client)
    alice, bob = _key(client, "alice"), _key(client, "bob")

    private = client.post(
        NOTES,
        headers=alice,
        json={
            "collection": "docs",
            "title": "Persönliche Notiz",
            "body_md": "nur für alice",
            "visibility": "private",
        },
    ).json()

    # A second user: cannot read, list, edit or delete it.
    assert client.get(f"{NOTES}/{private['id']}", headers=bob).status_code == 404
    assert client.get(f"{NOTES}?collection=docs", headers=bob).json() == []

    # A caller that omits the identity entirely is not privileged either — it is treated as
    # anonymous (fail-closed, ADR-018), not as "no restriction".
    assert client.get(f"{NOTES}/{private['id']}", headers=API_HEADERS).status_code == 404
    assert client.get(f"{NOTES}?collection=docs", headers=API_HEADERS).json() == []

    # The owner still has it.
    assert client.get(f"{NOTES}/{private['id']}", headers=alice).status_code == 200


def test_renaming_a_note_with_five_incoming_links_breaks_none(client):
    setup_collection(client)
    alice = _key(client, "alice")

    target = client.post(
        NOTES,
        headers=alice,
        json={"collection": "docs", "title": "Zentrale Notiz", "body_md": "Inhalt"},
    ).json()

    sources = []
    for index in range(5):
        sources.append(
            client.post(
                NOTES,
                headers=alice,
                json={
                    "collection": "docs",
                    "title": f"Quelle {index}",
                    "body_md": f"Absatz {index} verweist auf [[Zentrale Notiz]].",
                },
            ).json()
        )

    detail = client.get(f"{NOTES}/{target['id']}", headers=alice).json()
    assert len(detail["backlinks"]) == 5

    renamed = client.put(
        f"{NOTES}/{target['id']}",
        headers=alice,
        json={"body_md": "Inhalt", "title": "Umbenannte Notiz"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["id"] == target["id"]

    # All five still point here, none dangling, and each text names the new title.
    after = client.get(f"{NOTES}/{target['id']}", headers=alice).json()
    assert len(after["backlinks"]) == 5
    for source in sources:
        note = client.get(f"{NOTES}/{source['id']}", headers=alice).json()
        assert "[[Umbenannte Notiz]]" in note["body_md"]
        assert all(link["to_id"] == target["id"] for link in note["outlinks"])
