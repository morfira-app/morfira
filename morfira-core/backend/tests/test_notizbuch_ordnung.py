"""Order in the notebook (ADR-067): empty sections, sequence, subpages, renaming.

The promises: a section can be empty; sequence and indentation are presentation (no new
version); renaming takes notes, subsections and folder defaults along — but only if the
caller could change every note in it; deleting works only when empty.
"""

import pytest

from app.core.errors import ApiError
from app.knowledge.note_structure import clean_path, moved, under
from tests.test_note_proposals import NOTES, _note, _setup


def _anlegen(client, headers, title, folder, visibility="shared") -> dict:
    note = _note(client, headers, title=title, body=f"# {title}\n\nText.\n", visibility=visibility)
    if folder:
        res = client.put(f"{NOTES}/{note['id']}", headers=headers, json={"folder": folder})
        assert res.status_code == 200, res.text
    return note


def _liste(client, headers) -> dict[str, dict]:
    return {n["title"]: n for n in client.get(f"{NOTES}?collection=docs", headers=headers).json()}


# --- rein ----------------------------------------------------------------------------------------


def test_pfade_werden_aufgeraeumt_und_springen_nicht():
    assert clean_path(" /Kunden / Meier/ ") == "Kunden/Meier"
    assert clean_path("") == ""
    with pytest.raises(ApiError):
        clean_path("Kunden/../Personal")
    assert under("Kunden/Meier", "Kunden") and under("Kunden", "Kunden")
    assert not under("Kundenservice", "Kunden")
    assert moved("Kunden/Meier", "Kunden", "Auftraggeber") == "Auftraggeber/Meier"


# --- Abschnitte ----------------------------------------------------------------------------------


def test_ein_abschnitt_kann_leer_sein_und_leer_geloescht_werden(client):
    alice, _, _ = _setup(client)
    res = client.post(
        f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Ideen"}
    )
    assert res.status_code == 201
    # creating twice is not an error
    assert (
        client.post(
            f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Ideen"}
        ).status_code
        == 201
    )
    pfade = [
        f["path"] for f in client.get(f"{NOTES}/folders?collection=docs", headers=alice).json()
    ]
    assert pfade == ["Ideen"]
    assert (
        client.delete(f"{NOTES}/folders?collection=docs&path=Ideen", headers=alice).status_code
        == 204
    )
    assert client.get(f"{NOTES}/folders?collection=docs", headers=alice).json() == []


def test_ein_abschnitt_mit_notiz_wird_nicht_geloescht(client):
    alice, _, _ = _setup(client)
    _anlegen(client, alice, "Dach Meier", "Kunden")
    client.post(f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Kunden"})
    res = client.delete(f"{NOTES}/folders?collection=docs&path=Kunden", headers=alice)
    assert res.status_code == 409
    assert res.json()["code"] == "FOLDER_NOT_EMPTY"


def test_umbenennen_zieht_notizen_unterabschnitte_und_vorgaben_mit(client):
    alice, _, _ = _setup(client)
    meier = _anlegen(client, alice, "Dach Meier", "Kunden/Meier")
    _anlegen(client, alice, "Bäckerei Hahn", "Kunden")
    client.post(
        f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Kunden/Leer"}
    )
    vorher = client.get(f"{NOTES}/{meier['id']}", headers=alice).json()["version"]

    res = client.post(
        f"{NOTES}/folders/rename",
        headers=alice,
        json={"collection": "docs", "old": "Kunden", "new": "Auftraggeber"},
    )
    assert res.status_code == 200, res.text
    assert res.json() == {"path": "Auftraggeber", "notes": 2}
    liste = _liste(client, alice)
    assert liste["Dach Meier"]["folder"] == "Auftraggeber/Meier"
    assert liste["Bäckerei Hahn"]["folder"] == "Auftraggeber"
    pfade = [
        f["path"] for f in client.get(f"{NOTES}/folders?collection=docs", headers=alice).json()
    ]
    assert pfade == ["Auftraggeber/Leer"]
    # Order is not a version
    assert client.get(f"{NOTES}/{meier['id']}", headers=alice).json()["version"] == vorher


def test_umbenennen_mit_fremder_privater_notiz_bewegt_nichts(client):
    alice, _, key = _setup(client)
    from tests.test_note_proposals import _as

    bob = _as(key, "bob")
    _anlegen(client, alice, "Dach Meier", "Kunden")
    _anlegen(client, bob, "Bobs Gehalt", "Kunden", visibility="private")
    res = client.post(
        f"{NOTES}/folders/rename",
        headers=alice,
        json={"collection": "docs", "old": "Kunden", "new": "Auftraggeber"},
    )
    assert res.status_code == 403
    assert res.json()["code"] == "FOLDER_HAS_FOREIGN_NOTES"
    assert _liste(client, alice)["Dach Meier"]["folder"] == "Kunden"
    assert _liste(client, bob)["Bobs Gehalt"]["folder"] == "Kunden"


def test_kein_umzug_in_sich_selbst(client):
    alice, _, _ = _setup(client)
    _anlegen(client, alice, "Dach Meier", "Kunden")
    res = client.post(
        f"{NOTES}/folders/rename",
        headers=alice,
        json={"collection": "docs", "old": "Kunden", "new": "Kunden/Alt"},
    )
    assert res.status_code == 400


def test_reihenfolge_der_abschnitte(client):
    alice, _, _ = _setup(client)
    res = client.put(
        f"{NOTES}/folders/order",
        headers=alice,
        json={"collection": "docs", "paths": ["Zuletzt", "Anfang"]},
    )
    assert res.status_code == 200
    folders = {
        f["path"]: f["position"]
        for f in client.get(f"{NOTES}/folders?collection=docs", headers=alice).json()
    }
    assert folders == {"Anfang": 1.0, "Zuletzt": 0.0}


# --- Seiten --------------------------------------------------------------------------------------


def test_reihenfolge_und_unterseiten_ohne_neue_fassung(client):
    alice, _, _ = _setup(client)
    a = _anlegen(client, alice, "A", "Projekt")
    b = _anlegen(client, alice, "B", "Projekt")
    c = _anlegen(client, alice, "C", "Projekt")
    vorher = client.get(f"{NOTES}/{b['id']}", headers=alice).json()["version"]

    res = client.put(
        f"{NOTES}/order",
        headers=alice,
        json={
            "collection": "docs",
            "folder": "Projekt",
            "items": [{"id": c["id"], "indent": 1}, {"id": a["id"]}, {"id": b["id"], "indent": 1}],
        },
    )
    assert res.status_code == 200, res.text
    liste = _liste(client, alice)
    assert [liste[t]["position"] for t in ("C", "A", "B")] == [0.0, 1.0, 2.0]
    # The first page cannot be a subpage; B is a subpage of A.
    assert (liste["C"]["indent"], liste["A"]["indent"], liste["B"]["indent"]) == (0, 0, 1)
    assert client.get(f"{NOTES}/{b['id']}", headers=alice).json()["version"] == vorher


def test_ordnen_nur_im_eigenen_abschnitt_und_nur_sichtbares(client):
    alice, _, key = _setup(client)
    from tests.test_note_proposals import _as

    bob = _as(key, "bob")
    a = _anlegen(client, alice, "A", "Projekt")
    anderswo = _anlegen(client, alice, "X", "Anderswo")
    privat = _anlegen(client, bob, "Bobs", "Projekt", visibility="private")
    for fremd in (anderswo, privat):
        res = client.put(
            f"{NOTES}/order",
            headers=alice,
            json={
                "collection": "docs",
                "folder": "Projekt",
                "items": [{"id": a["id"]}, {"id": fremd["id"]}],
            },
        )
        assert res.status_code == 404


def test_verschieben_setzt_platz_und_einrueckung_zurueck(client):
    alice, _, _ = _setup(client)
    a = _anlegen(client, alice, "A", "Projekt")
    b = _anlegen(client, alice, "B", "Projekt")
    client.put(
        f"{NOTES}/order",
        headers=alice,
        json={
            "collection": "docs",
            "folder": "Projekt",
            "items": [{"id": a["id"]}, {"id": b["id"], "indent": 1}],
        },
    )
    client.put(f"{NOTES}/{b['id']}", headers=alice, json={"folder": "Archiv"})
    eintrag = _liste(client, alice)["B"]
    assert (eintrag["folder"], eintrag["position"], eintrag["indent"]) == ("Archiv", None, 0)


def test_unterstrich_im_namen_ist_kein_platzhalter(client):
    alice, _, _ = _setup(client)
    _anlegen(client, alice, "Fremd", "KundenXA/Unter")
    client.post(f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Kunden_A"})
    # "Kunden_A/%" as a LIKE would match "KundenXA/Unter" — but the section is empty.
    res = client.delete(f"{NOTES}/folders?collection=docs&path=Kunden_A", headers=alice)
    assert res.status_code == 204


def test_vault_rundreise_behaelt_ordnung_und_leere_abschnitte(client, tmp_path):
    """Spike V4: export and import lose neither sequence, indentation nor empty sections."""
    import asyncio

    from app.knowledge.notes_vault import export_vault, import_vault

    alice, _, _ = _setup(client)
    a = _anlegen(client, alice, "A", "Projekt")
    b = _anlegen(client, alice, "B", "Projekt")
    client.post(
        f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Leer/Unter"}
    )
    client.put(
        f"{NOTES}/order",
        headers=alice,
        json={
            "collection": "docs",
            "folder": "Projekt",
            "items": [{"id": b["id"]}, {"id": a["id"], "indent": 1}],
        },
    )
    vault = tmp_path / "vault"
    asyncio.run(export_vault("docs", str(vault)))
    assert (vault / "Leer" / "Unter").is_dir(), "leere Abschnitte reisen als Ordner"
    assert (vault / ".morfira" / "ordnung.json").is_file()

    for n in client.get(f"{NOTES}?collection=docs", headers=alice).json():
        client.delete(f"{NOTES}/{n['id']}?permanent=true", headers=alice)
    client.delete(f"{NOTES}/folders?collection=docs&path=Leer", headers=alice)
    assert client.get(f"{NOTES}/folders?collection=docs", headers=alice).json() == []

    back = asyncio.run(import_vault("docs", str(vault)))
    assert back["imported"] == 2, "die Ordnungsdatei wird nicht als Notiz eingelesen"
    liste = _liste(client, alice)
    assert (liste["B"]["position"], liste["A"]["position"], liste["A"]["indent"]) == (0.0, 1.0, 1)
    pfade = {
        f["path"] for f in client.get(f"{NOTES}/folders?collection=docs", headers=alice).json()
    }
    assert "Leer/Unter" in pfade


def test_ein_vault_ohne_ordnungsdatei_bleibt_nach_titel(client, tmp_path):
    import asyncio

    from app.knowledge.notes_vault import import_vault

    alice, _, _ = _setup(client)
    (tmp_path / "v").mkdir()
    (tmp_path / "v" / "Z.md").write_text("z", encoding="utf-8")
    (tmp_path / "v" / ".morfira").mkdir()
    (tmp_path / "v" / ".morfira" / "ordnung.json").write_text("{kaputt", encoding="utf-8")
    assert asyncio.run(import_vault("docs", str(tmp_path / "v")))["imported"] == 1
    assert _liste(client, alice)["Z"]["position"] is None


# --- Block verschieben (ADR-089) -----------------------------------------------------------------


def _ordnen(client, headers, folder, items) -> None:
    res = client.put(
        f"{NOTES}/order",
        headers=headers,
        json={"collection": "docs", "folder": folder, "items": items},
    )
    assert res.status_code == 200, res.text


def test_drei_ebenen_unterseiten(client):
    alice, _, _ = _setup(client)
    seiten = [_anlegen(client, alice, t, "Projekt") for t in ("P", "U1", "U2", "U3")]
    _ordnen(
        client,
        alice,
        "Projekt",
        [{"id": s["id"], "indent": i} for i, s in enumerate(seiten)],
    )
    liste = _liste(client, alice)
    assert [liste[t]["indent"] for t in ("P", "U1", "U2", "U3")] == [0, 1, 2, 3]
    res = client.put(
        f"{NOTES}/order",
        headers=alice,
        json={
            "collection": "docs",
            "folder": "Projekt",
            "items": [{"id": seiten[0]["id"]}, {"id": seiten[1]["id"], "indent": 4}],
        },
    )
    assert res.status_code == 422


def test_block_wandert_samt_platz_und_einrueckung(client):
    alice, _, _ = _setup(client)
    p, u1, u2 = (_anlegen(client, alice, t, "Projekt") for t in ("P", "U1", "U2"))
    _ordnen(
        client,
        alice,
        "Projekt",
        [{"id": p["id"]}, {"id": u1["id"], "indent": 1}, {"id": u2["id"], "indent": 2}],
    )
    x = _anlegen(client, alice, "X", "Archiv")
    y = _anlegen(client, alice, "Y", "Archiv")
    vorher = client.get(f"{NOTES}/{u2['id']}", headers=alice).json()["version"]

    res = client.post(
        f"{NOTES}/move-block",
        headers=alice,
        json={
            "collection": "docs",
            "folder": "Archiv",
            "ids": [p["id"], u1["id"], u2["id"]],
            "items": [
                {"id": x["id"]},
                {"id": p["id"], "indent": 1},
                {"id": u1["id"], "indent": 2},
                {"id": u2["id"], "indent": 3},
                {"id": y["id"]},
            ],
        },
    )
    assert res.status_code == 200, res.text
    antwort = res.json()
    assert (antwort["moved"], antwort["ordered"]) == (3, 5)
    assert set(antwort["versions"]) == {p["id"], u1["id"], u2["id"]}
    liste = _liste(client, alice)
    assert [(liste[t]["folder"], liste[t]["position"], liste[t]["indent"]) for t in "XY"] == [
        ("Archiv", 0.0, 0),
        ("Archiv", 4.0, 0),
    ]
    assert [(liste[t]["folder"], liste[t]["indent"]) for t in ("P", "U1", "U2")] == [
        ("Archiv", 1),
        ("Archiv", 2),
        ("Archiv", 3),
    ]
    # A section change is a version, as with moving a single note; the answer names it.
    jetzt = client.get(f"{NOTES}/{u2['id']}", headers=alice).json()["version"]
    assert jetzt > vorher
    assert antwort["versions"][u2["id"]] == jetzt


def test_block_mit_fremder_seite_bewegt_nichts(client):
    alice, _, key = _setup(client)
    from tests.test_note_proposals import _as

    bob = _as(key, "bob")
    p = _anlegen(client, alice, "P", "Projekt")
    fremd = _anlegen(client, bob, "Bobs", "Projekt", visibility="private")
    res = client.post(
        f"{NOTES}/move-block",
        headers=alice,
        json={
            "collection": "docs",
            "folder": "Archiv",
            "ids": [p["id"], fremd["id"]],
            "items": [{"id": p["id"]}, {"id": fremd["id"], "indent": 1}],
        },
    )
    assert res.status_code == 404
    assert _liste(client, alice)["P"]["folder"] == "Projekt"
    assert _liste(client, bob)["Bobs"]["folder"] == "Projekt"


def test_block_ordnung_muss_jede_wandernde_seite_nennen(client):
    alice, _, _ = _setup(client)
    p = _anlegen(client, alice, "P", "Projekt")
    u = _anlegen(client, alice, "U", "Projekt")
    anderswo = _anlegen(client, alice, "Z", "Woanders")
    for items, code in (
        ([{"id": p["id"]}], 400),  # U is missing from the order
        ([{"id": p["id"]}, {"id": u["id"]}, {"id": p["id"]}], 400),  # duplicate
        ([{"id": anderswo["id"]}, {"id": p["id"]}, {"id": u["id"]}], 404),  # foreign section
    ):
        res = client.post(
            f"{NOTES}/move-block",
            headers=alice,
            json={
                "collection": "docs",
                "folder": "Archiv",
                "ids": [p["id"], u["id"]],
                "items": items,
            },
        )
        assert res.status_code == code, res.text
    assert _liste(client, alice)["P"]["folder"] == "Projekt"


def test_block_nur_im_bereich_des_notizbuchs(client):
    alice, _, _ = _setup(client)
    p = _anlegen(client, alice, "P", "Kunden/Meier")
    draussen = _anlegen(client, alice, "D", "Personal")
    for folder, ids, code in (
        ("Personal", [p["id"]], 400),  # target outside
        ("Kunden", [draussen["id"]], 404),  # page outside
    ):
        res = client.post(
            f"{NOTES}/move-block",
            headers=alice,
            json={
                "collection": "docs",
                "folder": folder,
                "ids": ids,
                "items": [{"id": i} for i in ids],
                "scope": "Kunden",
            },
        )
        assert res.status_code == code, res.text
    liste = _liste(client, alice)
    assert (liste["P"]["folder"], liste["D"]["folder"]) == ("Kunden/Meier", "Personal")
