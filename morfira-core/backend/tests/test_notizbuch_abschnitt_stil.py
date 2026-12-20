"""Color and icon of a section (ADR-091).

The promises: color (a palette key) and icon (`<set>:<name>` or a short emoji) apply to
everyone who uses the collection; both are always set, `null`/`""` deletes; if the row is missing,
it is created. Renaming takes it along, merging keeps the target's and fills in
field by field. The vault carries them as additional fields — an old vault without them stays
readable, an
import does not overwrite existing styling and silently discards invalid values.
"""

import asyncio
import json

import pytest

from app.core.errors import ApiError
from app.knowledge.note_structure import clean_color, clean_icon, valid_style
from tests.test_note_proposals import NOTES, _as, _setup
from tests.test_notizbuch_ordnung import _anlegen


def _stil(client, headers, path, color=None, icon=None):
    return client.put(
        f"{NOTES}/folders/style",
        headers=headers,
        json={"collection": "docs", "path": path, "color": color, "icon": icon},
    )


def _abschnitte(client, headers) -> dict[str, dict]:
    rows = client.get(f"{NOTES}/folders?collection=docs", headers=headers).json()
    return {f["path"]: f for f in rows}


# --- rein ----------------------------------------------------------------------------------------


@pytest.mark.parametrize("value", ["blau", "a", "dunkel-gruen", "grau2", "x" * 32])
def test_gute_farben(value):
    assert clean_color(value) == value


@pytest.mark.parametrize(
    "value",
    ["Blau", "1blau", "-blau", "blau grün", "blau\n", "#3366ff", "x" * 33, "grün", "rgb(0,0,0)"],
)
def test_schlechte_farben(value):
    with pytest.raises(ApiError) as err:
        clean_color(value)
    assert err.value.code == "INVALID_FOLDER_STYLE"


@pytest.mark.parametrize(
    "value",
    [
        "lucide:folder-open",
        "tabler:Folder_2",
        "mdi:a",
        "📁",
        "⭐",
        "👩‍💻",  # with joiner U+200D
        "❤️",  # with variation selector U+FE0F
        "🇩🇪",
        "§",
        "★" * 16,
    ],
)
def test_gute_icons(value):
    assert clean_icon(value) == value


@pytest.mark.parametrize(
    "value",
    [
        "Ordner",  # one word is not an icon
        "a",
        "7",
        "📁a",
        "📁 ",
        "📁\n",
        "\t",
        "\x00",
        "‮📁",  # Richtungsumkehr
        "★" * 17,
        "Lucide:folder",  # Satz klein
        "lucide:",
        ":folder",
        "lucide:folder open",
        "lucide:folder\n",
        "x" * 41 + ":folder",
        "lucide:" + "x" * 60,
    ],
)
def test_schlechte_icons(value):
    with pytest.raises(ApiError) as err:
        clean_icon(value)
    assert err.value.code == "INVALID_FOLDER_STYLE"


def test_leer_ist_loeschen_und_fremdes_faellt_still_weg():
    assert clean_color(None) is None and clean_color("") is None
    assert clean_icon(None) is None and clean_icon("") is None
    assert valid_style("blau", "📁") == ("blau", "📁")
    assert valid_style("Blau", "lucide:ok") == (None, "lucide:ok")
    assert valid_style(7, ["📁"]) == (None, None)


# --- set, delete, upsert -------------------------------------------------------------------------


def test_setzen_und_loeschen(client):
    alice, _, _ = _setup(client)
    client.post(f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Ideen"})
    assert _abschnitte(client, alice)["Ideen"] == {
        "path": "Ideen",
        "position": None,
        "color": None,
        "icon": None,
    }

    res = _stil(client, alice, " /Ideen/ ", "blau", "lucide:lightbulb")
    assert res.status_code == 200, res.text
    assert res.json() == {"path": "Ideen", "color": "blau", "icon": "lucide:lightbulb"}
    ideen = _abschnitte(client, alice)["Ideen"]
    assert (ideen["color"], ideen["icon"]) == ("blau", "lucide:lightbulb")

    # Both fields are always set: swapping only the icon means sending the color along.
    assert _stil(client, alice, "Ideen", "blau", "💡").json()["icon"] == "💡"
    # `null` deletes, and so does `""`
    assert _stil(client, alice, "Ideen", None, "💡").json() == {
        "path": "Ideen",
        "color": None,
        "icon": "💡",
    }
    assert _stil(client, alice, "Ideen", "", "").json() == {
        "path": "Ideen",
        "color": None,
        "icon": None,
    }
    ideen = _abschnitte(client, alice)["Ideen"]
    assert (ideen["color"], ideen["icon"]) == (None, None)


def test_ein_abgeleiteter_abschnitt_bekommt_seine_zeile(client):
    alice, _, _ = _setup(client)
    _anlegen(client, alice, "Dach Meier", "Kunden/Meier")
    assert _abschnitte(client, alice) == {}, "Gegenprobe: abgeleitet, ohne Zeile"
    res = _stil(client, alice, "Kunden/Meier", "gruen", "🏠")
    assert res.status_code == 200, res.text
    meier = _abschnitte(client, alice)["Kunden/Meier"]
    assert (meier["color"], meier["icon"], meier["position"]) == ("gruen", "🏠", None)
    # The row does not make the section undeletable — it stays one with a note.
    res = client.delete(f"{NOTES}/folders?collection=docs&path=Kunden/Meier", headers=alice)
    assert res.json()["code"] == "FOLDER_NOT_EMPTY"


def test_stil_gilt_fuer_alle_die_die_sammlung_nutzen(client):
    alice, _, key = _setup(client)
    bob = _as(key, "bob")
    assert _stil(client, alice, "Team", "rot", "⭐").status_code == 200
    team = _abschnitte(client, bob)["Team"]
    assert (team["color"], team["icon"]) == ("rot", "⭐")
    assert _stil(client, bob, "Team", "lila", "⭐").status_code == 200
    assert _abschnitte(client, alice)["Team"]["color"] == "lila"


def test_ungueltiges_wird_abgewiesen_und_aendert_nichts(client):
    alice, _, _ = _setup(client)
    _stil(client, alice, "Ideen", "blau", "💡")
    for color, icon in [
        ("#3366ff", None),
        ("Blau", None),
        ("x" * 200, None),
        (None, "Ideen"),
        (None, "💡 💡"),
        (None, "x" * 500),
    ]:
        res = _stil(client, alice, "Ideen", color, icon)
        assert res.status_code == 400, (color, icon, res.text)
        assert res.json()["code"] == "INVALID_FOLDER_STYLE"
    ideen = _abschnitte(client, alice)["Ideen"]
    assert (ideen["color"], ideen["icon"]) == ("blau", "💡")


@pytest.mark.parametrize("path", ["", " / ", "/"])
def test_ohne_pfad_kein_stil(client, path):
    alice, _, _ = _setup(client)
    res = _stil(client, alice, path, "blau", None)
    assert res.status_code == 400
    assert res.json()["code"] == "INVALID_FOLDER"
    assert _abschnitte(client, alice) == {}


def test_punkte_im_pfad_bleiben_ungueltig(client):
    alice, _, _ = _setup(client)
    res = _stil(client, alice, "Kunden/../Personal", "blau", None)
    assert res.status_code == 400
    assert res.json()["code"] == "INVALID_FOLDER"


# --- Renaming and merging ------------------------------------------------------------------------


def _umbenennen(client, headers, old, new):
    res = client.post(
        f"{NOTES}/folders/rename",
        headers=headers,
        json={"collection": "docs", "old": old, "new": new},
    )
    assert res.status_code == 200, res.text


def test_umbenennen_nimmt_farbe_und_icon_mit(client):
    alice, _, _ = _setup(client)
    _anlegen(client, alice, "Dach Meier", "Kunden/Meier")
    _stil(client, alice, "Kunden", "blau", "lucide:users")
    _stil(client, alice, "Kunden/Meier", None, "🏠")
    _umbenennen(client, alice, "Kunden", "Auftraggeber")
    abschnitte = _abschnitte(client, alice)
    assert "Kunden" not in abschnitte and "Kunden/Meier" not in abschnitte
    assert (abschnitte["Auftraggeber"]["color"], abschnitte["Auftraggeber"]["icon"]) == (
        "blau",
        "lucide:users",
    )
    meier = abschnitte["Auftraggeber/Meier"]
    assert (meier["color"], meier["icon"]) == (None, "🏠")


def test_zusammenfuehren_behaelt_das_ziel_und_fuellt_feldweise_auf(client):
    alice, _, _ = _setup(client)
    _stil(client, alice, "Alt", "rot", "lucide:archive")
    _stil(client, alice, "Neu", None, "📁")
    _stil(client, alice, "Alt/Unter", "gelb", "⭐")
    client.post(f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Neu/Unter"})
    _umbenennen(client, alice, "Alt", "Neu")
    abschnitte = _abschnitte(client, alice)
    assert set(abschnitte) == {"Neu", "Neu/Unter"}
    # Target had an icon but no color: icon stays, color comes from the source.
    assert (abschnitte["Neu"]["color"], abschnitte["Neu"]["icon"]) == ("rot", "📁")
    # Target with neither: takes both.
    assert (abschnitte["Neu/Unter"]["color"], abschnitte["Neu/Unter"]["icon"]) == ("gelb", "⭐")


def test_zusammenfuehren_ueberschreibt_kein_gesetztes_ziel(client):
    alice, _, _ = _setup(client)
    _stil(client, alice, "Alt", "rot", "lucide:archive")
    _stil(client, alice, "Neu", "blau", "📁")
    _umbenennen(client, alice, "Alt", "Neu")
    neu = _abschnitte(client, alice)["Neu"]
    assert (neu["color"], neu["icon"]) == ("blau", "📁")


def test_hochziehen_in_den_elternabschnitt_verliert_keine_zeile(client):
    """Kunden/Meier → Kunden, with Kunden/Meier/Meier moving along: the target Kunden/Meier is the
    row that is just moving itself, not an existing section — nothing is merged."""
    alice, _, _ = _setup(client)
    _stil(client, alice, "Kunden/Meier", "blau", None)
    _stil(client, alice, "Kunden/Meier/Meier", "rot", None)
    _umbenennen(client, alice, "Kunden/Meier", "Kunden")
    abschnitte = _abschnitte(client, alice)
    assert abschnitte["Kunden"]["color"] == "blau"
    assert abschnitte["Kunden/Meier"]["color"] == "rot"


# --- Vault ---------------------------------------------------------------------------------------


def _leeren(client, headers) -> None:
    for n in client.get(f"{NOTES}?collection=docs", headers=headers).json():
        client.delete(f"{NOTES}/{n['id']}?permanent=true", headers=headers)
    for path in list(_abschnitte(client, headers)):
        client.delete(f"{NOTES}/folders?collection=docs&path={path}", headers=headers)
    assert _abschnitte(client, headers) == {}


def test_vault_rundreise_behaelt_farbe_und_icon(client, tmp_path):
    from app.knowledge.notes_vault import export_vault, import_vault

    alice, _, _ = _setup(client)
    _anlegen(client, alice, "A", "Projekt")
    _stil(client, alice, "Projekt", "blau", "lucide:briefcase")
    _stil(client, alice, "Leer", None, "💡")
    client.post(f"{NOTES}/folders", headers=alice, json={"collection": "docs", "path": "Schlicht"})

    vault = tmp_path / "vault"
    asyncio.run(export_vault("docs", str(vault)))
    ordnung = json.loads((vault / ".morfira" / "ordnung.json").read_text(encoding="utf-8"))
    eintraege = {f["path"]: f for f in ordnung["folders"]}
    assert eintraege["Projekt"] == {
        "path": "Projekt",
        "position": None,
        "color": "blau",
        "icon": "lucide:briefcase",
    }
    assert eintraege["Leer"] == {"path": "Leer", "position": None, "icon": "💡"}
    # Without styling the entry stays in the old form — the new fields are additional.
    assert eintraege["Schlicht"] == {"path": "Schlicht", "position": None}

    _leeren(client, alice)
    asyncio.run(import_vault("docs", str(vault)))
    abschnitte = _abschnitte(client, alice)
    assert (abschnitte["Projekt"]["color"], abschnitte["Projekt"]["icon"]) == (
        "blau",
        "lucide:briefcase",
    )
    assert (abschnitte["Leer"]["color"], abschnitte["Leer"]["icon"]) == (None, "💡")
    assert (abschnitte["Schlicht"]["color"], abschnitte["Schlicht"]["icon"]) == (None, None)


def _vault(tmp_path, folders) -> str:
    root = tmp_path / "v"
    (root / ".morfira").mkdir(parents=True)
    (root / "Z.md").write_text("z", encoding="utf-8")
    (root / ".morfira" / "ordnung.json").write_text(
        json.dumps({"folders": folders, "notes": []}), encoding="utf-8"
    )
    return str(root)


def test_ein_alter_vault_ohne_farbe_und_icon_bleibt_lesbar(client, tmp_path):
    from app.knowledge.notes_vault import import_vault

    alice, _, _ = _setup(client)
    vault = _vault(tmp_path, [{"path": "Leer", "position": 0}, {"path": "Zwei", "position": 1}])
    assert asyncio.run(import_vault("docs", vault))["imported"] == 1
    abschnitte = _abschnitte(client, alice)
    assert [abschnitte[p]["position"] for p in ("Leer", "Zwei")] == [0.0, 1.0]
    assert all(f["color"] is None and f["icon"] is None for f in abschnitte.values())


def test_import_ueberschreibt_keine_vorhandene_gestaltung(client, tmp_path):
    from app.knowledge.notes_vault import import_vault

    alice, _, _ = _setup(client)
    _stil(client, alice, "Projekt", "gruen", None)
    vault = _vault(
        tmp_path,
        [
            {"path": "Projekt", "position": None, "color": "rot", "icon": "📁"},
            {"path": "Neu", "position": None, "color": "lila", "icon": "lucide:star"},
        ],
    )
    asyncio.run(import_vault("docs", vault))
    abschnitte = _abschnitte(client, alice)
    # field by field: own color stays, the missing icon is added
    assert (abschnitte["Projekt"]["color"], abschnitte["Projekt"]["icon"]) == ("gruen", "📁")
    assert (abschnitte["Neu"]["color"], abschnitte["Neu"]["icon"]) == ("lila", "lucide:star")


def test_import_verwirft_ungueltiges_still(client, tmp_path):
    from app.knowledge.notes_vault import import_vault

    alice, _, _ = _setup(client)
    vault = _vault(
        tmp_path,
        [
            {"path": "Eins", "color": "#ff0000", "icon": "lucide:ok"},
            {"path": "Zwei", "color": "blau", "icon": "<script>alert(1)</script>"},
            {"path": "Drei", "color": 7, "icon": ["📁"]},
            {"path": "Vier", "color": "x" * 500, "icon": None},
        ],
    )
    assert asyncio.run(import_vault("docs", vault))["imported"] == 1
    abschnitte = _abschnitte(client, alice)
    assert (abschnitte["Eins"]["color"], abschnitte["Eins"]["icon"]) == (None, "lucide:ok")
    assert (abschnitte["Zwei"]["color"], abschnitte["Zwei"]["icon"]) == ("blau", None)
    assert (abschnitte["Drei"]["color"], abschnitte["Drei"]["icon"]) == (None, None)
    assert (abschnitte["Vier"]["color"], abschnitte["Vier"]["icon"]) == (None, None)


def test_anwender_import_gestaltet_unter_dem_zielordner(client, tmp_path):
    """The user import (ADR-077) creates the sections under `Import/<Name>` — there, not at
    the root, color and icon end up too."""
    from tests.test_knowledge_api import setup_collection
    from tests.test_note_import import _imported, _key, _setting, _zip

    setup_collection(client)
    _setting(client, "attachment_dir", str(tmp_path / "ablage"))
    _setting(client, "notes_import_dir", str(tmp_path / "imports"))
    anna = _as(_key(client), "anna")
    _stil(client, anna, "Leer", "gruen", None)  # Gegenprobe: gleichnamig an der Wurzel
    order = {
        "folders": [{"path": "Leer", "position": 0, "color": "rot", "icon": "📁"}],
        "notes": [],
    }
    files = {"V/A.md": "a", "V/.morfira/ordnung.json": json.dumps(order)}
    _imported(client, anna, _zip(files), name="V")
    abschnitte = _abschnitte(client, anna)
    unter = abschnitte["Import/V/Leer"]
    assert (unter["color"], unter["icon"]) == ("rot", "📁")
    assert (abschnitte["Leer"]["color"], abschnitte["Leer"]["icon"]) == ("gruen", None)
