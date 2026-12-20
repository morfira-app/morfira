"""Merging and moving a section out (Core ADR-079).

The promise: **No reference is lost, nothing is
permanently deleted.** Every claim with a control check — a merge that only copies the text
would leave dead references behind; one that rewrites everything, other people's anchors too.
"""

import pytest

from app.core.errors import ApiError
from app.knowledge.restructure import extract_section, merged_body
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
PNG = b"\x89PNG\r\n\x1a\nfake-bytes"


# --- Regeln (rein) -------------------------------------------------------------------------------


def test_zusammengefuehrt_wird_text_aliase_und_schlagworte_der_rest_wird_genannt():
    ziel = "---\n# bleibt\nstatus: offen\ntags: [a]\n---\nZiel-Text.\n"
    quelle = (
        "---\nstatus: erledigt\nfrist: 2027-01-01\ntags: [b]\naliases: [Q2]\n---\nQuell-Text.\n"
    )
    body, dropped = merged_body(ziel, "Ziel", "Quelle", quelle)
    assert body == (
        "---\n# bleibt\nstatus: offen\ntags: [a, b]\naliases: [Quelle, Q2]\n---\n"
        "Ziel-Text.\n\n## Quelle\n\nQuell-Text.\n"
    )
    # Control check: differing properties of the resolved ones do not silently come along — they
    # stand there.
    assert dropped == ["frist", "status"]


def test_ohne_kopf_entsteht_einer_nur_mit_dem_alias():
    body, dropped = merged_body("Ziel.", "Ziel", "Quelle", "Quell-Text")
    assert body == "---\naliases: [Quelle]\n---\nZiel.\n\n## Quelle\n\nQuell-Text\n"
    assert dropped == []


ABSCHNITTE = (
    "---\nstatus: offen\n---\n"
    "Einleitung.\n\n"
    "## Kapitel\n"
    "Text ![[bild.png]]\n"
    "```\n## kein Kapitel im Code\n```\n"
    "### Unter\n"
    "mehr\n\n"
    "## Weiter\n"
    "Rest.\n"
)


def test_ein_abschnitt_reicht_bis_zur_naechsten_gleichen_ebene():
    source, new, anchors = extract_section(ABSCHNITTE, "Kapitel", 0, "Kapitel")
    assert new == "Text ![[bild.png]]\n```\n## kein Kapitel im Code\n```\n## Unter\nmehr\n"
    assert source == "---\nstatus: offen\n---\nEinleitung.\n\n[[Kapitel]]\n\n## Weiter\nRest.\n"
    assert anchors == ["Kapitel", "Unter"]


def test_der_richtige_von_zwei_gleichen_und_ein_fehlender():
    body = "## A\neins\n## A\nzwei\n"
    source, new, _ = extract_section(body, "a", 1, "Zwei")
    assert (source, new) == ("## A\neins\n[[Zwei]]", "zwei\n")
    with pytest.raises(ApiError) as caught:
        extract_section(body, "B", 0, "X")
    assert caught.value.code == "HEADING_NOT_FOUND"


# --- Via the API ---------------------------------------------------------------------------------


@pytest.fixture()
def env(client, tmp_path):
    setup_collection(client)
    client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path / "ablage")},
    )
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "umbau", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return (
        client,
        {"X-API-Key": key, "X-End-User": "anna"},
        {"X-API-Key": key, "X-End-User": "bert"},
    )


def _note(client, headers, title, body="T", folder="Wissen", visibility="shared") -> dict:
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
    return res.json()


def _get(client, headers, note_id) -> dict:
    return client.get(f"{NOTES}/{note_id}", headers=headers).json()


def _attach(client, headers, note_id, name, data=PNG) -> None:
    res = client.post(
        f"{NOTES}/{note_id}/attachments?filename={name}",
        headers={**headers, "Content-Type": "image/png"},
        content=data,
    )
    assert res.status_code == 201, res.text


def _files(client, headers, note_id) -> list[str]:
    return [
        a["filename"] for a in client.get(f"{NOTES}/{note_id}/attachments", headers=headers).json()
    ]


def test_zusammenfuehren_nimmt_text_verweise_und_anhaenge_mit(env):
    client, anna, _ = env
    a = _note(client, anna, "A", "Text A ![[gleich.png]]")
    b = _note(client, anna, "B", "---\ntags: [b]\n---\nText B ![[plan.png]]\n")
    _attach(client, anna, a["id"], "gleich.png")
    _attach(client, anna, b["id"], "plan.png")
    _attach(client, anna, b["id"], "gleich.png", b"\x89PNG\r\n\x1a\nandere")
    c = _note(client, anna, "C", "Siehe [[B]] und [[B#Text|dort]].")

    res = client.post(f"{NOTES}/{a['id']}/merge", headers=anna, json={"source_id": b["id"]})
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["moved_attachments"] == 1
    assert out["kept_attachments"] == ["gleich.png"]  # control check: no second gleich.png
    assert out["source_in_trash"] == "B (zusammengeführt in A)"

    merged = _get(client, anna, a["id"])
    assert merged["body_md"].endswith("Text A ![[gleich.png]]\n\n## B\n\nText B ![[plan.png]]\n")
    assert merged["aliases"] == ["B"]
    assert merged["tags"] == ["b"]
    assert sorted(_files(client, anna, a["id"])) == ["gleich.png", "plan.png"]
    assert _get(client, anna, c["id"])["body_md"] == "Siehe [[A]] und [[A#Text|dort]]."

    trash = client.get(f"{NOTES}/trash?collection=docs", headers=anna).json()
    assert [t["title"] for t in trash] == ["B (zusammengeführt in A)"]
    # A later-written [[B]] hits the remaining one — the title in the trash is free.
    neu = _note(client, anna, "Neu", "Wie [[B]].")
    assert _get(client, anna, neu["id"])["outlinks"] == [{"title": "B", "to_id": a["id"]}]


def test_zusammenfuehren_prueft_fassungen_rechte_und_sich_selbst(env):
    client, anna, bert = env
    a = _note(client, anna, "A")
    b = _note(client, anna, "B", "Text B")
    stale = client.post(
        f"{NOTES}/{a['id']}/merge",
        headers=anna,
        json={"source_id": b["id"], "source_version": 99},
    )
    assert stale.status_code == 409 and stale.json()["code"] == "NOTE_CHANGED"
    assert _get(client, anna, b["id"])["body_md"] == "Text B"  # nothing changed

    fremd = _note(client, bert, "Fremd", "privat", visibility="private")
    res = client.post(f"{NOTES}/{a['id']}/merge", headers=anna, json={"source_id": fremd["id"]})
    assert res.status_code == 404
    selbst = client.post(f"{NOTES}/{a['id']}/merge", headers=anna, json={"source_id": a["id"]})
    assert selbst.status_code == 400


def test_auslagern_mit_verweis_ankern_und_anhang(env):
    client, anna, _ = env
    s = _note(client, anna, "Quelle", ABSCHNITTE, folder="Projekte")
    _attach(client, anna, s["id"], "bild.png")
    c = _note(
        client,
        anna,
        "Leser",
        "[[Quelle#Kapitel]], [[Quelle#Unter|u]], [[Quelle#Weiter]], [[Quelle]].",
    )

    res = client.post(f"{NOTES}/{s['id']}/extract", headers=anna, json={"heading": "Kapitel"})
    assert res.status_code == 201, res.text
    out = res.json()
    neu = out["note"]
    assert (neu["title"], neu["folder"], neu["visibility"]) == ("Kapitel", "Projekte", "shared")
    assert neu["body_md"].startswith("Text ![[bild.png]]")
    assert _files(client, anna, neu["id"]) == ["bild.png"]
    assert out["attachments_copied"] == 1
    quelle = _get(client, anna, s["id"])
    assert "[[Kapitel]]" in quelle["body_md"] and "## Weiter" in quelle["body_md"]
    assert {"title": "Kapitel", "to_id": neu["id"]} in quelle["outlinks"]
    # Jumps into the section follow it; the others stay (control check).
    assert _get(client, anna, c["id"])["body_md"] == (
        "[[Kapitel]], [[Kapitel#Unter|u]], [[Quelle#Weiter]], [[Quelle]]."
    )
    assert out["retargeted"] == 1


def test_auslagern_unter_vergebenem_titel_aendert_nichts(env):
    client, anna, _ = env
    s = _note(client, anna, "Quelle", ABSCHNITTE)
    _note(client, anna, "Kapitel")
    res = client.post(f"{NOTES}/{s['id']}/extract", headers=anna, json={"heading": "Kapitel"})
    assert res.status_code == 409
    assert _get(client, anna, s["id"])["body_md"] == ABSCHNITTE
    fehlt = client.post(
        f"{NOTES}/{s['id']}/extract", headers=anna, json={"heading": "Gibt es nicht"}
    )
    assert fehlt.status_code == 404 and fehlt.json()["code"] == "HEADING_NOT_FOUND"


def test_scheitert_die_quelle_verschwindet_die_neue_notiz_wieder(env, monkeypatch):
    """Between creating the new one and saving the source, somebody may have changed the source.
    Then no half-done move-out may be left standing — the section would be there twice."""
    from app.knowledge import restructure

    client, anna, _ = env
    s = _note(client, anna, "Quelle", ABSCHNITTE)

    async def conflict(*_args, **_kwargs):
        raise ApiError(409, "NOTE_VERSION_CONFLICT", "changed meanwhile")

    monkeypatch.setattr(restructure, "update_note", conflict)
    res = client.post(f"{NOTES}/{s['id']}/extract", headers=anna, json={"heading": "Kapitel"})
    assert res.status_code == 409
    titles = [n["title"] for n in client.get(f"{NOTES}?collection=docs", headers=anna).json()]
    assert titles == ["Quelle"]
    trash = client.get(f"{NOTES}/trash?collection=docs", headers=anna).json()
    assert trash == []  # gone for good, not in the trash
