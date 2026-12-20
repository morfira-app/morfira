"""Structure proposals: proposed, never directly (Core ADR-081).

The promise: **A model does not change existing data.**
What it
proposes is checked on filing (it also invents identifiers), and it is accepted item by
item via the normal paths. Every claim with a control check.
"""

import pytest

from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
SP = f"{NOTES}/structure-proposals"


@pytest.fixture()
def env(client):
    setup_collection(client)
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "struktur", "scopes": ["api", "act_as"]},
    ).json()["key"]
    anna = {"X-API-Key": key, "X-End-User": "anna"}
    chefin = {"X-API-Key": key, "X-End-User": "chefin", "X-End-User-Groups": "admin"}
    bert = {"X-API-Key": key, "X-End-User": "bert"}
    return client, anna, chefin, bert


def _note(client, headers, title, body="T", folder="Import/V", visibility="shared") -> str:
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


def _get(client, headers, note_id) -> dict:
    return client.get(f"{NOTES}/{note_id}", headers=headers).json()


def _propose(client, headers, items, folder="Import/V"):
    return client.post(
        SP, headers=headers, json={"collection": "docs", "folder": folder, "items": items}
    )


def test_der_stoff_zeigt_nur_sichtbares_im_ordner(env):
    client, anna, _, bert = env
    a = _note(client, anna, "Dach", "---\nstatus: offen\n---\n# Dach\nZiegel und Lattung.")
    _note(client, anna, "Draußen", folder="Anderswo")
    _note(client, bert, "Geheim", visibility="private")
    res = client.get(f"{NOTES}/structure/material?collection=docs&folder=Import/V", headers=anna)
    out = res.json()
    assert [n["title"] for n in out["notes"]] == ["Dach"]
    assert out["notes"][0]["id"] == a
    assert out["notes"][0]["excerpt"] == "# Dach Ziegel und Lattung."  # without header
    assert out["total"] == 1 and out["truncated"] is False


def test_was_nicht_passt_faellt_weg_und_wird_begruendet(env):
    client, anna, _, bert = env
    a = _note(client, anna, "A")
    b = _note(client, anna, "B")
    fremd = _note(client, bert, "Fremd", visibility="private")
    _note(client, anna, "Vergeben")
    res = _propose(
        client,
        anna,
        [
            {"kind": "move", "note_ids": [a, "erfunden"], "folder": "Import/V/Dach", "reason": "r"},
            {"kind": "move", "note_ids": [b], "folder": "Personal"},
            {"kind": "tag", "note_ids": [a, fremd], "tag": "123"},
            {"kind": "tag", "note_ids": [a, b], "tag": "dach"},
            {"kind": "overview", "note_ids": [a], "title": "Allein"},
            {"kind": "overview", "note_ids": [a, b], "title": "Vergeben"},
            {"kind": "overview", "note_ids": [a, b, fremd], "title": "Dächer", "intro": "Alles."},
            {"kind": "loeschen", "note_ids": [a]},
        ],
    )
    assert res.status_code == 201, res.text
    out = res.json()
    kinds = [(i["kind"], [n["id"] for n in i["notes"]]) for i in out["items"]]
    assert kinds == [("move", [a]), ("tag", [a, b]), ("overview", [a, b])]
    assert [i["index"] for i in out["items"]] == [0, 1, 2]
    assert len(out["dropped"]) == 5
    assert any("außerhalb" in d for d in out["dropped"])
    # Control check: nothing suitable → no proposal.
    keiner = _propose(client, anna, [{"kind": "move", "note_ids": ["erfunden"], "folder": "X"}])
    assert keiner.status_code == 422


def test_uebernehmen_laeuft_ueber_die_normalen_wege(env):
    client, anna, chefin, _ = env
    a = _note(client, anna, "A")
    b = _note(client, anna, "B")
    out = _propose(
        client,
        anna,
        [
            {"kind": "move", "note_ids": [a], "folder": "Import/V/Dach"},
            {"kind": "tag", "note_ids": [a, b], "tag": "dach"},
            {"kind": "overview", "note_ids": [a, b], "title": "Dächer", "intro": "Überblick."},
        ],
    ).json()
    pid = out["id"]

    moved = client.post(f"{SP}/{pid}/items/0/accept", headers=anna).json()
    assert moved["items"][0]["status"] == "accepted"
    assert moved["items"][0]["result"] == {"done": [a], "failed": []}
    assert _get(client, anna, a)["folder"] == "Import/V/Dach"

    client.post(f"{SP}/{pid}/items/1/accept", headers=anna)
    assert _get(client, anna, b)["body_md"].startswith("---\ntags: [dach]\n---\n")

    # An overview carries text from the model: accepting is an approval.
    ohne = client.post(f"{SP}/{pid}/items/2/accept", headers=anna)
    assert ohne.status_code == 403
    offen = client.get(f"{SP}/{pid}", headers=anna).json()
    assert offen["items"][2]["status"] == "open"  # control check: stays decidable
    mit = client.post(f"{SP}/{pid}/items/2/accept", headers=chefin).json()
    note = _get(client, chefin, mit["items"][2]["result"]["note_id"])
    assert note["body_md"] == "Überblick.\n\n- [[A]]\n- [[B]]\n"
    assert note["origin"] == "agent"
    assert note["folder"] == "Import/V"
    assert mit["status"] == "closed"


def test_ein_posten_wird_nur_einmal_entschieden(env):
    client, anna, _, _ = env
    a = _note(client, anna, "A")
    pid = _propose(client, anna, [{"kind": "tag", "note_ids": [a], "tag": "x"}]).json()["id"]
    assert client.post(f"{SP}/{pid}/items/0/reject", headers=anna).status_code == 200
    again = client.post(f"{SP}/{pid}/items/0/accept", headers=anna)
    assert again.status_code == 409
    assert _get(client, anna, a)["tags"] == []  # control check: rejected means nothing happened
    assert client.post(f"{SP}/{pid}/items/5/accept", headers=anna).status_code == 404


def test_was_eine_notiz_nicht_mehr_erlaubt_steht_im_ergebnis(env):
    client, anna, _, _ = env
    a = _note(client, anna, "A")
    b = _note(client, anna, "B")
    pid = _propose(client, anna, [{"kind": "tag", "note_ids": [a, b], "tag": "x"}]).json()["id"]
    client.delete(f"{NOTES}/{b}", headers=anna)  # meanwhile in the trash
    out = client.post(f"{SP}/{pid}/items/0/accept", headers=anna).json()
    result = out["items"][0]["result"]
    assert result["done"] == [a]
    assert [f["id"] for f in result["failed"]] == [b]


def test_fremde_sehen_keine_titel_die_sie_nicht_sehen_duerfen(env):
    client, anna, _, bert = env
    a = _note(client, anna, "Offen")
    privat = _note(client, anna, "Privat", visibility="private")
    pid = _propose(client, anna, [{"kind": "tag", "note_ids": [a, privat], "tag": "x"}]).json()[
        "id"
    ]
    sicht = client.get(f"{SP}/{pid}", headers=bert).json()
    assert [n["title"] for n in sicht["items"][0]["notes"]] == ["Offen"]
    assert sicht["items"][0]["hidden"] == 1


def test_die_liste_nach_ordner_und_stand(env):
    client, anna, _, _ = env
    a = _note(client, anna, "A")
    c = _note(client, anna, "C", folder="Anderswo")
    _propose(client, anna, [{"kind": "tag", "note_ids": [a], "tag": "x"}])
    _propose(client, anna, [{"kind": "tag", "note_ids": [c], "tag": "x"}], folder="Anderswo")
    hier = client.get(f"{SP}?collection=docs&folder=Import", headers=anna).json()
    assert [p["folder"] for p in hier] == ["Import/V"]
    alle = client.get(f"{SP}?collection=docs", headers=anna).json()
    assert len(alle) == 2
