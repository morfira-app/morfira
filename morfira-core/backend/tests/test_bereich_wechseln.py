"""Move a note to another area (Core ADR-080).

The promise: **The note moves, it is not copied —
and whatever points into the void at the area boundary is named, before and after.** Every claim
with a counter-check.
"""

import pytest

from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
PNG = b"\x89PNG\r\n\x1a\nfake-bytes"


@pytest.fixture()
def env(client, tmp_path):
    setup_collection(client)
    setup_collection(client, "ziel")
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path / "ablage")},
    )
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "bereich", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return (
        client,
        {"X-API-Key": key, "X-End-User": "anna"},
        {"X-API-Key": key, "X-End-User": "bert"},
        tmp_path,
    )


def _note(client, headers, title, body="T", collection="docs", visibility="shared") -> dict:
    res = client.post(
        NOTES,
        headers=headers,
        json={
            "collection": collection,
            "title": title,
            "body_md": body,
            "folder": "Ablage",
            "visibility": visibility,
        },
    )
    assert res.status_code == 201, res.text
    return res.json()


def _get(client, headers, note_id) -> dict:
    return client.get(f"{NOTES}/{note_id}", headers=headers).json()


def _titles(client, headers, collection) -> list[str]:
    rows = client.get(f"{NOTES}?collection={collection}", headers=headers).json()
    return sorted(r["title"] for r in rows)


def _gaps(client, headers, collection) -> list[str]:
    report = client.get(f"{NOTES}/gardening?collection={collection}", headers=headers).json()
    return sorted(f["detail"]["missing_title"] for f in report["findings"] if f["kind"] == "gap")


def _move(client, headers, note_id, **body):
    return client.post(f"{NOTES}/{note_id}/move-collection", headers=headers, json=body)


BODY = "---\naliases: [Kurz]\n---\nSiehe [[Da]] und [[Dort]].\n"


def _bestand(client, anna):
    """In the old area: the note, a target of its link, and a note that points to it.
    In the new one: the other target and a note that already named it before."""
    note = _note(client, anna, "Umzug", BODY)
    _note(client, anna, "Da")
    leser = _note(client, anna, "Leser", "Über [[Umzug]] und [[Kurz]].")
    _note(client, anna, "Dort", collection="ziel")
    wartet = _note(client, anna, "Wartet", "Bald [[Umzug]].", collection="ziel")
    return note, leser, wartet


def test_die_vorschau_nennt_was_ins_leere_zeigt_und_aendert_nichts(env):
    client, anna, _, _ = env
    note, leser, _ = _bestand(client, anna)
    res = _move(client, anna, note["id"], collection="ziel", preview=True)
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["incoming_left"] == [{"id": leser["id"], "title": "Leser"}]
    assert out["outgoing_unresolved"] == ["Da"]  # “Dort” exists in the target area
    assert (out["from"], out["to"], out["folder"]) == ("docs", "ziel", "Ablage")
    assert "Umzug" in _titles(client, anna, "docs")  # Gegenprobe: nichts geschehen


def test_die_notiz_zieht_um_mit_kennung_fassungen_anhang_und_verweisen(env):
    client, anna, _, tmp_path = env
    note, leser, wartet = _bestand(client, anna)
    res = client.post(
        f"{NOTES}/{note['id']}/attachments?filename=plan.png",
        headers={**anna, "Content-Type": "image/png"},
        content=PNG,
    )
    assert res.status_code == 201, res.text
    fassungen = len(client.get(f"{NOTES}/{note['id']}/revisions", headers=anna).json())

    res = _move(client, anna, note["id"], collection="ziel", folder="Neu")
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["attachments_moved"] == 1
    assert out["note"]["id"] == note["id"]
    assert out["note"]["folder"] == "Neu"

    assert "Umzug" not in _titles(client, anna, "docs")
    assert "Umzug" in _titles(client, anna, "ziel")
    assert len(client.get(f"{NOTES}/{note['id']}/revisions", headers=anna).json()) >= fassungen
    # The attachment now lies in the storage of the target area — and can be retrieved.
    files = client.get(f"{NOTES}/{note['id']}/attachments", headers=anna).json()
    data = client.get(f"{NOTES}/attachments/{files[0]['id']}/content", headers=anna)
    assert data.content == PNG
    assert not any((tmp_path / "ablage" / "docs").glob("*")), "alte Ablage nicht geräumt"

    # Links of the note: resolved in the target area for what exists there; the rest is open.
    links = {link["title"]: link["to_id"] for link in _get(client, anna, note["id"])["outlinks"]}
    assert links["Da"] is None and links["Dort"] is not None
    # In the target area, what was waiting for it closes — via title and alias.
    assert _get(client, anna, wartet["id"])["outlinks"][0]["to_id"] == note["id"]
    # In the old area, what pointed to it stays open — visible as a gap.
    assert [link["to_id"] for link in _get(client, anna, leser["id"])["outlinks"]] == [None, None]
    assert _gaps(client, anna, "docs") == ["Kurz", "Umzug"]
    assert "Umzug" not in _gaps(client, anna, "ziel")


def test_der_alias_zieht_mit_um(env):
    """An alias applies where the note is: in the target area `[[Kurz]]` hits it, in the old area
    a `[[Kurz]]` written later does not point across the boundary."""
    client, anna, _, _ = env
    note = _note(client, anna, "Umzug", BODY)
    wartet = _note(client, anna, "Wartet", "Bald [[Kurz]].", collection="ziel")
    assert _move(client, anna, note["id"], collection="ziel").status_code == 200
    assert _get(client, anna, wartet["id"])["outlinks"][0]["to_id"] == note["id"]
    spaeter = _note(client, anna, "Später", "Noch [[Kurz]].")
    assert _get(client, anna, spaeter["id"])["outlinks"][0]["to_id"] is None


def test_ein_vergebener_titel_im_ziel_wird_nicht_ueberschrieben(env):
    client, anna, _, _ = env
    note = _note(client, anna, "Doppelt", "Alt")
    _note(client, anna, "Doppelt", "Schon da", collection="ziel")
    res = _move(client, anna, note["id"], collection="ziel")
    assert res.status_code == 409 and res.json()["code"] == "NOTE_TITLE_TAKEN"
    assert _get(client, anna, note["id"])["body_md"] == "Alt"
    assert "Doppelt" in _titles(client, anna, "docs")


def test_rechte_ziel_und_fassung(env):
    client, anna, bert, _ = env
    fremd = _note(client, bert, "Fremd", visibility="private")
    assert _move(client, anna, fremd["id"], collection="ziel").status_code == 404
    eigen = _note(client, anna, "Eigen")
    assert _move(client, anna, eigen["id"], collection="docs").status_code == 400
    assert _move(client, anna, eigen["id"], collection="gibtsnicht").status_code == 404
    veraltet = _move(client, anna, eigen["id"], collection="ziel", version=99)
    assert veraltet.status_code == 409 and veraltet.json()["code"] == "NOTE_CHANGED"
    assert "Eigen" in _titles(client, anna, "docs")


def test_die_vorschau_verraet_keine_fremden_privaten_titel(env):
    client, anna, bert, _ = env
    note = _note(client, anna, "Umzug", "T")
    _note(client, bert, "Geheim", "Über [[Umzug]].", visibility="private")
    _note(client, anna, "Offen", "Über [[Umzug]].")
    out = _move(client, anna, note["id"], collection="ziel", preview=True).json()
    assert [n["title"] for n in out["incoming_left"]] == ["Offen"]
    assert out["incoming_hidden"] == 1
