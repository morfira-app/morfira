"""Cleaning up after an import: managing tags, bulk actions (Core ADR-078).

The text remains the truth: renaming a tag
means changing the text of every note — and changing **only** the tag. Every claim
has a counter-check: a rename that rewrites the header also renames.
"""

import pytest

from app.core.errors import ApiError
from app.knowledge import tag_admin
from app.knowledge.tag_admin import (
    add_tag_in,
    remove_tag_in,
    rename_tag_in,
    set_frontmatter_tags,
    valid_tag,
)
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


# --- Regeln (rein) -------------------------------------------------------------------------------


KOPF = (
    "---\n"
    "# Kommentar bleibt\n"
    "status: offen\n"
    "tags:\n"
    "  - alt\n"
    "  - Projekt\n"
    "frist: 2027-01-01   # auch dieser\n"
    "---\n"
    "Text.\n"
)


def test_im_kopf_wird_nur_tags_neu_geschrieben():
    neu = set_frontmatter_tags(KOPF, ["x", "Projekt"])
    assert neu == (
        "---\n# Kommentar bleibt\nstatus: offen\ntags: [x, Projekt]\n"
        "frist: 2027-01-01   # auch dieser\n---\nText.\n"
    )
    # Without a header one is created — and without tags none is.
    assert set_frontmatter_tags("Text", ["a"]) == "---\ntags: [a]\n---\nText"
    assert set_frontmatter_tags("Text", []) == "Text"
    # Empty means: the entry is dropped, the rest stays.
    assert set_frontmatter_tags("---\na: 1\ntags: [x]\n---\nT", []) == "---\na: 1\n---\nT"


def test_was_sich_nicht_beweisen_laesst_wird_nicht_angefasst():
    """Counter-check to the proof: two `tags` keys (YAML takes the last) — replacing the
    first would not yield what is expected. Better not to touch it than to silently change something
    else."""
    doppelt = "---\ntags: [a]\ntags: [b]\n---\nT"
    with pytest.raises(ValueError):
        set_frontmatter_tags(doppelt, ["c"])


def test_umbenennen_im_kopf_und_im_text_verschachtelte_mit_code_nicht():
    body = (
        "---\ntags: [alt, alt/teil, anderes]\n---\n"
        "Zum #ALT und #alt/teil, nicht #altbau.\n```\n#alt im Codeblock\n```\n"
    )
    neu = rename_tag_in(body, "alt", "neu")
    assert neu == (
        "---\ntags: [neu, neu/teil, anderes]\n---\n"
        "Zum #neu und #neu/teil, nicht #altbau.\n```\n#alt im Codeblock\n```\n"
    )
    assert rename_tag_in("Nur #anderes", "alt", "neu") is None


def test_umbenennen_auf_ein_vorhandenes_fuehrt_zusammen():
    neu = rename_tag_in("---\ntags: [a, b]\n---\nT #a", "a", "b")
    assert neu == "---\ntags: [b]\n---\nT #b"


def test_entfernen_schlusszeile_weg_im_satz_bleibt_das_wort():
    body = (
        "---\ntags: [projekt, x]\n---\n"
        "Besprechung zum #projekt heute.\n\n#projekt #kunde\n#projekt\n"
    )
    neu = remove_tag_in(body, "Projekt")
    assert neu == "---\ntags: [x]\n---\nBesprechung zum projekt heute.\n\n#kunde\n"
    # Counter-check: a nested one is a different tag and stays.
    assert remove_tag_in("#projekt/alpha", "projekt") is None


def test_hinzufuegen_landet_im_kopf_und_nur_einmal():
    assert (
        add_tag_in("---\nstatus: offen\n---\nT", "neu") == "---\nstatus: offen\ntags: [neu]\n---\nT"
    )
    assert add_tag_in("Text mit #Neu", "neu") is None


def test_nur_was_auch_als_schlagwort_gelesen_wird():
    assert valid_tag("#kunde/meier") == "kunde/meier"
    for falsch in ("123", "a b", "fff", "", "#"):
        with pytest.raises(ApiError):
            valid_tag(falsch)


# --- Via the API ---------------------------------------------------------------------------------


def _key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "aufraeumen", "scopes": ["api", "act_as"]},
    ).json()["key"]


@pytest.fixture()
def env(client):
    setup_collection(client)
    key = _key(client)
    return (
        client,
        {"X-API-Key": key, "X-End-User": "anna"},
        {"X-API-Key": key, "X-End-User": "bert"},
    )


def _note(client, headers, title, body, folder="Import/V", visibility="shared") -> str:
    res = client.post(
        NOTES,
        headers=headers,
        json={
            "collection": "docs",
            "title": title,
            "body_md": body,
            "folder": folder,
            "visibility": visibility,
        },
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _body(client, headers, note_id) -> str:
    return client.get(f"{NOTES}/{note_id}", headers=headers).json()["body_md"]


def test_die_uebersicht_zaehlt_sichtbares_im_ordner(env):
    client, anna, bert = env
    _note(client, anna, "A", "#projekt #idee")
    _note(client, anna, "B", "---\ntags: [Projekt]\n---\nB")
    _note(client, anna, "C", "#projekt", folder="Anderswo")
    _note(client, bert, "D", "#projekt #geheim", visibility="private")
    res = client.get(f"{NOTES}/tags?collection=docs&folder=Import", headers=anna)
    assert res.json() == [{"tag": "idee", "count": 1}, {"tag": "projekt", "count": 2}]
    # Counter-check: without a folder “Anderswo” counts too — Bert's private note never does.
    alle = client.get(f"{NOTES}/tags?collection=docs", headers=anna).json()
    assert {t["tag"]: t["count"] for t in alle} == {"idee": 1, "projekt": 3}


def test_umbenennen_in_portionen_bis_nichts_mehr_uebrig_ist(env, monkeypatch):
    client, anna, _ = env
    monkeypatch.setattr(tag_admin, "BATCH", 2)
    ids = [_note(client, anna, f"N{i}", f"Text #alt {i}") for i in range(5)]
    draussen = _note(client, anna, "Draußen", "Auch #alt", folder="Privat")
    body = {"collection": "docs", "old": "alt", "new": "neu", "folder": "Import"}

    first = client.post(f"{NOTES}/tags/rename", headers=anna, json=body).json()
    assert first == {"changed": 2, "failed": [], "remaining": 3}
    runden = 1
    while client.post(f"{NOTES}/tags/rename", headers=anna, json=body).json()["remaining"]:
        runden += 1
        assert runden < 10
    assert all(_body(client, anna, i).startswith("Text #neu") for i in ids)
    assert _body(client, anna, draussen) == "Auch #alt"  # counter-check: outside the folder
    # Via the normal route: one new version per note.
    revs = client.get(f"{NOTES}/{ids[0]}/revisions", headers=anna).json()
    assert len(revs) == 2
    tags = client.get(f"{NOTES}/tags?collection=docs&folder=Import", headers=anna).json()
    assert tags == [{"tag": "neu", "count": 5}]


def test_eine_nicht_beweisbare_notiz_bleibt_und_wird_genannt(env):
    client, anna, _ = env
    krumm = _note(client, anna, "Krumm", "---\ntags: [alt]\ntags: [alt]\n---\nT")
    glatt = _note(client, anna, "Glatt", "#alt")
    res = client.post(
        f"{NOTES}/tags/rename",
        headers=anna,
        json={"collection": "docs", "old": "alt", "new": "neu"},
    ).json()
    assert res["changed"] == 1 and res["remaining"] == 0
    assert [(f["title"], f["code"]) for f in res["failed"]] == [("Krumm", "TAG_UNPROVEN")]
    assert _body(client, anna, krumm) == "---\ntags: [alt]\ntags: [alt]\n---\nT"
    assert _body(client, anna, glatt) == "#neu"


def test_entfernen_ueber_den_bereich(env):
    client, anna, _ = env
    a = _note(client, anna, "A", "Zum #weg.\n\n#weg #bleibt")
    res = client.post(
        f"{NOTES}/tags/remove", headers=anna, json={"collection": "docs", "tag": "weg"}
    ).json()
    assert res["changed"] == 1
    assert _body(client, anna, a) == "Zum weg.\n\n#bleibt"


def test_massenaktionen_jede_notiz_mit_eigener_pruefung(env):
    client, anna, bert = env
    eigen = [_note(client, anna, f"E{i}", "Text") for i in range(3)]
    fremd = _note(client, bert, "Fremd", "Privat", visibility="private")

    def bulk(**body):
        res = client.post(f"{NOTES}/bulk", headers=anna, json=body)
        assert res.status_code == 200, res.text
        return res.json()

    moved = bulk(ids=[*eigen, fremd], action="move", folder="Sortiert")
    assert moved["done"] == eigen
    assert [f["id"] for f in moved["failed"]] == [fremd]  # counter-check: not the foreign one
    assert {client.get(f"{NOTES}/{i}", headers=anna).json()["folder"] for i in eigen} == {
        "Sortiert"
    }

    assert bulk(ids=eigen[:2], action="tag_add", tag="kunde")["done"] == eigen[:2]
    rows = client.get(f"{NOTES}?collection=docs&tag=kunde", headers=anna).json()
    assert sorted(r["title"] for r in rows) == ["E0", "E1"]
    assert bulk(ids=eigen[:1], action="tag_remove", tag="kunde")["failed"] == []
    rows = client.get(f"{NOTES}?collection=docs&tag=kunde", headers=anna).json()
    assert [r["title"] for r in rows] == ["E1"]

    steward = bulk(ids=eigen, action="steward", steward_user="anna")
    assert steward["failed"] == []
    assert client.get(f"{NOTES}/{eigen[0]}", headers=anna).json()["steward"] == "user:anna"

    assert bulk(ids=eigen, action="delete")["done"] == eigen
    assert client.get(f"{NOTES}?collection=docs", headers=anna).json() == []
    trash = client.get(f"{NOTES}/trash?collection=docs", headers=anna).json()
    assert {t["id"] for t in trash} == set(eigen)


def test_massenaktion_braucht_eine_gueltige_auswahl(env):
    client, anna, _ = env
    note = _note(client, anna, "A", "T")
    assert (
        client.post(f"{NOTES}/bulk", headers=anna, json={"ids": [], "action": "delete"}).status_code
        == 422
    )
    res = client.post(f"{NOTES}/bulk", headers=anna, json={"ids": [note], "action": "move"})
    assert res.status_code == 400 and res.json()["code"] == "FOLDER_REQUIRED"
    res = client.post(
        f"{NOTES}/bulk", headers=anna, json={"ids": [note], "action": "tag_add", "tag": "1"}
    )
    assert res.status_code == 400 and res.json()["code"] == "INVALID_TAG"


def test_mit_bereich_bleibt_alles_ausserhalb_unberuehrt(env):
    """The scope of a notebook also applies by identifier: a note outside it is not
    touched, and things are only moved into it."""
    client, anna, _ = env
    drin = _note(client, anna, "Drin", "T", folder="Kunden/A")
    draussen = _note(client, anna, "Draußen", "T", folder="Personal")
    res = client.post(
        f"{NOTES}/bulk",
        headers=anna,
        json={"ids": [drin, draussen], "action": "tag_add", "tag": "x", "scope": "Kunden"},
    ).json()
    assert res["done"] == [drin]
    assert [(f["title"], f["code"]) for f in res["failed"]] == [("Draußen", "NOT_IN_SCOPE")]
    assert _body(client, anna, draussen) == "T"
    raus = client.post(
        f"{NOTES}/bulk",
        headers=anna,
        json={"ids": [drin], "action": "move", "folder": "Personal", "scope": "Kunden"},
    )
    assert raus.status_code == 400 and raus.json()["code"] == "NOT_IN_SCOPE"
