"""Folders, stable renaming and the trash (K3).

Renaming is the risky one: it edits *other people's* notes, so the pure rewriter is tested on its
own edge cases and the end-to-end path proves that no incoming reference breaks."""

from app.knowledge.notes import rewrite_wikilinks
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _key(client) -> dict[str, str]:
    res = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "k", "scopes": ["api", "act_as"]},
    )
    return {"X-API-Key": res.json()["key"], "X-End-User": "alice"}


def _create(client, headers, title: str, body: str = "", folder: str | None = None) -> dict:
    payload = {"collection": "docs", "title": title, "body_md": body}
    if folder is not None:
        payload["folder"] = folder
    res = client.post(NOTES, headers=headers, json=payload)
    assert res.status_code == 201, res.text
    return res.json()


# --- pure rewriting --------------------------------------------------------------------------


def test_rewrite_wikilinks_targets_only_whole_links():
    body = "Siehe [[Projekt]] und [[Projektplan]] sowie das Wort Projekt im Fließtext."
    out = rewrite_wikilinks(body, "Projekt", "Vorhaben")
    assert "[[Vorhaben]]" in out
    assert "[[Projektplan]]" in out  # longer title untouched
    assert "Wort Projekt im" in out  # prose untouched


def test_rewrite_wikilinks_keeps_alias_and_handles_specials():
    assert rewrite_wikilinks("[[Alt|siehe hier]]", "Alt", "Neu") == "[[Neu|siehe hier]]"
    # Regex metacharacters in a title must not be interpreted.
    assert rewrite_wikilinks("[[A (b)]]", "A (b)", "C") == "[[C]]"
    assert rewrite_wikilinks("[[X]]", "X", "X") == "[[X]]"  # no-op rename
    assert rewrite_wikilinks("", "A", "B") == ""


# --- renaming end to end ---------------------------------------------------------------------


def test_rename_retargets_incoming_links(client):
    """The core promise of K3: renaming a note does not strand references to it."""
    setup_collection(client)
    headers = _key(client)
    target = _create(client, headers, "Zielnotiz", "Inhalt")
    body = "Verweis auf [[Zielnotiz]] und [[Zielnotiz|Alias]]."
    source = _create(client, headers, "Quelle", body)

    # The link resolved before the rename.
    assert client.get(f"{NOTES}/{target['id']}", headers=headers).json()["backlinks"]

    renamed = client.put(
        f"{NOTES}/{target['id']}",
        headers=headers,
        json={"body_md": "Inhalt", "title": "Neuer Name"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["id"] == target["id"]  # identity survived

    # The referencing note now names the new title — in both link forms.
    rewritten = client.get(f"{NOTES}/{source['id']}", headers=headers).json()["body_md"]
    assert "[[Neuer Name]]" in rewritten
    assert "[[Neuer Name|Alias]]" in rewritten
    assert "Zielnotiz" not in rewritten

    # And the edge is still resolved (not dangling).
    detail = client.get(f"{NOTES}/{target['id']}", headers=headers).json()
    assert [b["title"] for b in detail["backlinks"]] == ["Quelle"]
    outlinks = client.get(f"{NOTES}/{source['id']}", headers=headers).json()["outlinks"]
    assert all(link["to_id"] == target["id"] for link in outlinks)


# --- folders ---------------------------------------------------------------------------------


def test_folders_group_and_filter_notes(client):
    setup_collection(client)
    headers = _key(client)
    _create(client, headers, "A", folder="Projekte/2026")
    _create(client, headers, "B", folder="Projekte/2026")
    _create(client, headers, "C")  # root

    in_folder = client.get(f"{NOTES}?collection=docs&folder=Projekte/2026", headers=headers).json()
    assert {n["title"] for n in in_folder} == {"A", "B"}
    root = client.get(f"{NOTES}?collection=docs&folder=", headers=headers).json()
    assert {n["title"] for n in root} == {"C"}
    assert len(client.get(f"{NOTES}?collection=docs", headers=headers).json()) == 3


def test_moving_a_note_between_folders(client):
    setup_collection(client)
    headers = _key(client)
    note = _create(client, headers, "Wandernd", "x", folder="Alt")

    moved = client.put(
        f"{NOTES}/{note['id']}", headers=headers, json={"body_md": "x", "folder": "Neu/Unterordner"}
    )
    assert moved.json()["folder"] == "Neu/Unterordner"
    # Empty string moves it back to the root.
    back = client.put(f"{NOTES}/{note['id']}", headers=headers, json={"body_md": "x", "folder": ""})
    assert back.json()["folder"] is None


# --- trash -----------------------------------------------------------------------------------


def test_trash_hides_note_but_keeps_it_restorable(client):
    setup_collection(client)
    headers = _key(client)
    note = _create(client, headers, "Vergänglich", "Inhalt")

    assert client.delete(f"{NOTES}/{note['id']}", headers=headers).status_code == 204

    # Gone from the listing, and no longer retrievable (its chunks are dropped) …
    assert client.get(f"{NOTES}?collection=docs", headers=headers).json() == []
    assert client.get(f"{NOTES}/{note['id']}", headers=headers).json()["chunk_count"] == 0
    # … but visible in the bin and restorable.
    trash = client.get(f"{NOTES}/trash?collection=docs", headers=headers).json()
    assert [t["title"] for t in trash] == ["Vergänglich"]

    restored = client.post(f"{NOTES}/{note['id']}/restore", headers=headers)
    assert restored.status_code == 200, restored.text
    assert restored.json()["deleted"] is False
    assert restored.json()["chunk_count"] > 0  # retrievable again
    assert client.get(f"{NOTES}/trash?collection=docs", headers=headers).json() == []


def test_permanent_delete_removes_the_note(client):
    setup_collection(client)
    headers = _key(client)
    note = _create(client, headers, "Endgültig", "weg")

    res = client.delete(f"{NOTES}/{note['id']}?permanent=true", headers=headers)
    assert res.status_code == 204
    assert client.get(f"{NOTES}/{note['id']}", headers=headers).status_code == 404
    assert client.get(f"{NOTES}/trash?collection=docs", headers=headers).json() == []


def test_reusing_a_trashed_title_revives_the_note(client):
    """Writing a note whose title is in the bin must not collide with the deleted row."""
    setup_collection(client)
    headers = _key(client)
    note = _create(client, headers, "Wiederkehr", "alt")
    client.delete(f"{NOTES}/{note['id']}", headers=headers)

    again = _create(client, headers, "Wiederkehr", "neu")
    assert again["id"] == note["id"]  # same note, revived
    assert again["deleted"] is False
    assert again["body_md"] == "neu"


def test_list_carries_the_headings_of_each_note(client):
    """An editor completes `[[Titel#` from the list without loading every note individually."""
    setup_collection(client)
    headers = _key(client)
    _create(client, headers, "Handbuch", "# Personal\n\n## Urlaub\n\nText")
    _create(client, headers, "Ohne", "nur Text")
    rows = {
        r["title"]: r
        for r in client.get(NOTES, headers=headers, params={"collection": "docs"}).json()
    }
    assert rows["Handbuch"]["headings"] == ["Personal", "Urlaub"]
    assert rows["Ohne"]["headings"] == []
