"""Links with one click (Knowledge expansion M6, ADR-060).

The promise: **A link arises without anyone typing `[[`** — from a mention that is already
in the text, or as an entry under “Siehe auch” (See also). Code, existing links and embeddings are
no mentions, and links go only to notes that exist and that the caller sees."""

from app.knowledge.linking import append_see_also, count_mentions, link_first_mention
from tests.test_note_proposals import NOTES, _as, _note, _setup

# --- rein --------------------------------------------------------------------------------------


def test_mentions_are_counted_outside_code_links_and_frontmatter():
    body = (
        "---\nprojekt: Regiestunden\n---\n# Angebot\n\nWie bei regiestunden üblich.\n\n"
        "```\nRegiestunden im Codeblock\n```\n\n"
        "`Regiestunden` und [[Regiestunden]] und ![[Regiestunden.png]] und "
        "[Regiestunden](http://x/Regiestunden).\nRegiestundensatz zählt nicht.\n"
    )
    assert count_mentions(body, "Regiestunden") == 1


def test_short_titles_are_not_searched():
    """“Lager” (warehouse) would appear in every second text."""
    assert count_mentions("Das Lager ist voll.", "Lager") == 0


def test_the_first_free_mention_becomes_a_link_keeping_the_wording():
    body = "`Regiestunden` sind teuer. Bei regiestunden gilt: 55 €. Regiestunden!"
    assert link_first_mention(body, "Regiestunden") == (
        "`Regiestunden` sind teuer. Bei [[Regiestunden|regiestunden]] gilt: 55 €. Regiestunden!"
    )
    assert link_first_mention("Regiestunden.", "Regiestunden") == "[[Regiestunden]]."
    assert link_first_mention("Nichts davon.", "Regiestunden") is None


def test_see_also_is_created_or_extended():
    assert append_see_also("# A\n\nText.\n", "B") == "# A\n\nText.\n\n## Siehe auch\n\n- [[B]]\n"
    with_section = "# A\n\n## Siehe auch\n\n- [[B]]\n\n## Danach\n\nX\n"
    assert append_see_also(with_section, "C") == (
        "# A\n\n## Siehe auch\n\n- [[B]]\n- [[C]]\n\n## Danach\n\nX\n"
    )
    assert append_see_also("", "B") == "## Siehe auch\n\n- [[B]]\n"


# --- End to end --------------------------------------------------------------------------------


def test_an_unlinked_mention_is_offered_and_linked_with_one_click(client):
    alice, _, _ = _setup(client)
    _note(client, alice, title="Anfahrtspauschale", body="# Anfahrtspauschale\n\n30 €.\n")
    note = _note(client, alice, title="Angebot", body="# Angebot\n\nZzgl. Anfahrtspauschale.\n")
    offered = client.get(f"{NOTES}/{note['id']}/unlinked-mentions", headers=alice).json()
    assert [(m["title"], m["count"]) for m in offered] == [("Anfahrtspauschale", 1)]

    res = client.post(
        f"{NOTES}/{note['id']}/links",
        headers=alice,
        json={"title": "Anfahrtspauschale", "mode": "mention"},
    )
    assert res.status_code == 200, res.text
    assert "Zzgl. [[Anfahrtspauschale]]." in res.json()["body_md"]
    assert res.json()["version"] > note["version"]
    # Linked — so no mention anymore, and the edge is there.
    assert client.get(f"{NOTES}/{note['id']}/unlinked-mentions", headers=alice).json() == []
    assert [o["title"] for o in res.json()["outlinks"]] == ["Anfahrtspauschale"]


def test_a_related_note_lands_under_see_also(client):
    alice, _, _ = _setup(client)
    _note(client, alice, title="Dachrinnen", body="# Dachrinnen\n\nZink.\n")
    note = _note(client, alice)
    res = client.post(f"{NOTES}/{note['id']}/links", headers=alice, json={"title": "dachrinnen"})
    assert res.status_code == 200, res.text
    assert res.json()["body_md"].endswith("## Siehe auch\n\n- [[Dachrinnen]]\n")


def test_no_link_to_a_note_the_caller_cannot_see(client):
    alice, _, key = _setup(client)
    _note(client, alice, title="Gehaltsliste", body="# Gehaltsliste\n", visibility="private")
    bob = _as(key, "bob")
    note = _note(client, bob, title="Notiz von Bob", body="# Notiz\n\nSiehe Gehaltsliste.\n")
    assert client.get(f"{NOTES}/{note['id']}/unlinked-mentions", headers=bob).json() == []
    res = client.post(
        f"{NOTES}/{note['id']}/links",
        headers=bob,
        json={"title": "Gehaltsliste", "mode": "mention"},
    )
    assert res.status_code == 404


def test_a_vanished_mention_is_a_conflict_not_a_silent_append(client):
    alice, _, _ = _setup(client)
    _note(client, alice, title="Dachrinnen", body="# Dachrinnen\n")
    note = _note(client, alice)
    res = client.post(
        f"{NOTES}/{note['id']}/links",
        headers=alice,
        json={"title": "Dachrinnen", "mode": "mention"},
    )
    assert res.status_code == 409


def test_linking_needs_write_access(client):
    alice, _, key = _setup(client)
    _note(client, alice, title="Dachrinnen", body="# Dachrinnen\n")
    note = _note(client, alice, visibility="private")
    res = client.post(
        f"{NOTES}/{note['id']}/links", headers=_as(key, "bob"), json={"title": "Dachrinnen"}
    )
    assert res.status_code == 404
