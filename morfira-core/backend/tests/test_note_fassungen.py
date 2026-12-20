"""Comparing versions and renaming with a heading (ADR-047).

From the visual check of the Knowledge app on 2026-10-04: the version list could only restore an
earlier
state, not show it — and after renaming, the old title still stood as the
heading in the text."""

from app.knowledge.notes import retitle_heading
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _headers(client) -> dict[str, str]:
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "fassungen", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return {"X-API-Key": key, "X-End-User": "alice"}


def test_retitle_heading_trifft_nur_die_titelzeile():
    assert retitle_heading("# Alt\n\nText", "Alt", "Neu") == "# Neu\n\nText"
    # Front matter is skipped, blank lines before it too.
    body = "---\nstatus: offen\n---\n\n# Alt\nText"
    assert retitle_heading(body, "Alt", "Neu") == "---\nstatus: offen\n---\n\n# Neu\nText"
    # A deliberately different heading, a later one or an H2 stay in place.
    assert retitle_heading("# Anders\n# Alt", "Alt", "Neu") == "# Anders\n# Alt"
    assert retitle_heading("Text\n# Alt", "Alt", "Neu") == "Text\n# Alt"
    assert retitle_heading("## Alt", "Alt", "Neu") == "## Alt"


def test_umbenennen_zieht_die_ueberschrift_mit(client):
    setup_collection(client)
    headers = _headers(client)
    note = client.post(
        NOTES,
        headers=headers,
        json={
            "collection": "docs",
            "title": "Kunde Schmidt",
            "body_md": "# Kunde Schmidt\n\nText.",
        },
    ).json()
    res = client.put(f"{NOTES}/{note['id']}", headers=headers, json={"title": "Kunde Schmidt GmbH"})
    assert res.status_code == 200, res.text
    assert res.json()["body_md"] == "# Kunde Schmidt GmbH\n\nText."


def test_umbenennen_mit_text_laesst_den_text_wie_geschickt(client):
    """Whoever sends text along gets exactly that text — the heading is adjusted only on a pure
    rename, never in a save that the editor itself is responsible for."""
    setup_collection(client)
    headers = _headers(client)
    note = client.post(
        NOTES, headers=headers, json={"collection": "docs", "title": "A", "body_md": "# A\n"}
    ).json()
    res = client.put(
        f"{NOTES}/{note['id']}", headers=headers, json={"title": "B", "body_md": "# A\nmehr"}
    )
    assert res.json()["body_md"] == "# A\nmehr"


def test_fassung_bringt_den_aktuellen_stand_mit(client):
    setup_collection(client)
    headers = _headers(client)
    note = client.post(
        NOTES, headers=headers, json={"collection": "docs", "title": "V", "body_md": "erst"}
    ).json()
    client.put(f"{NOTES}/{note['id']}", headers=headers, json={"body_md": "dann"})
    first = client.get(f"{NOTES}/{note['id']}/revisions", headers=headers).json()[-1]["version"]
    res = client.get(f"{NOTES}/{note['id']}/revisions/{first}", headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["body_md"] == "erst"
    assert body["current_body_md"] == "dann"
    assert body["current_version"] > first
    assert body["snapshot"]["body_md"] == "erst"  # the previous field stays
