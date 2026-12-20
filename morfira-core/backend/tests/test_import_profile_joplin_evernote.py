"""Import profiles: Joplin (JEX) and Evernote (ENEX) (Core ADR-082, phase 6b).

Neither format is a Markdown folder: Joplin
exports single objects with identifiers (tar), Evernote XML with HTML and base64 attachments. The
exports
are reconstructed the way the tools write them. Every rule with a counter-check.
"""

import base64
import hashlib
import io
import pathlib
import tarfile

from app.knowledge.import_profiles import detect, normalize
from app.knowledge.note_import import unpack
from app.knowledge.notes import parse_frontmatter
from tests.test_note_import import IMPORTS, _notes, _wait, env  # noqa: F401 — Fixture

NOTES = "/api/v1/notes"
PNG = b"\x89PNG\r\n\x1a\nfake-bytes"


def _id(c: str) -> str:
    return c * 32


ORDNER, KUNDE, DACH, RINNE, KONFLIKT, DOPPELT, BILD, TAG, VERKNUEPFUNG = (
    _id(c) for c in "ab1234567"
)

JOPLIN: dict[str, str | bytes] = {
    f"{ORDNER}.md": f"Projekte\n\nid: {ORDNER}\nparent_id: \ntype_: 2",
    f"{KUNDE}.md": f"Kunde Meier\n\nid: {KUNDE}\nparent_id: {ORDNER}\ntype_: 2",
    f"{DACH}.md": (
        f"Dach\n\nSiehe [Rinne](:/{RINNE}) und ![Plan](:/{BILD})\n\nStatus: offen\n\n"
        f"id: {DACH}\nparent_id: {KUNDE}\nis_todo: 1\ntodo_completed: 0\n"
        "source_url: https://example.org/dach\ntype_: 1"
    ),
    f"{RINNE}.md": f"Rinne\n\nZink.\n\nid: {RINNE}\nparent_id: {ORDNER}\ntype_: 1",
    f"{KONFLIKT}.md": (
        f"Dach\n\nKonfliktfassung\n\nid: {KONFLIKT}\nparent_id: {KUNDE}\nis_conflict: 1\ntype_: 1"
    ),
    f"{DOPPELT}.md": f"Dach\n\nZweite gleichnamige\n\nid: {DOPPELT}\nparent_id: {KUNDE}\ntype_: 1",
    f"{BILD}.md": f"plan.png\n\nid: {BILD}\nmime: image/png\nfile_extension: png\ntype_: 4",
    f"resources/{BILD}.png": PNG,
    f"{TAG}.md": f"kunde\n\nid: {TAG}\ntype_: 5",
    f"{VERKNUEPFUNG}.md": f"id: {VERKNUEPFUNG}\nnote_id: {DACH}\ntag_id: {TAG}\ntype_: 6",
}


def _schreibe(base: pathlib.Path, files: dict[str, str | bytes]) -> None:
    for name, data in files.items():
        path = base / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(data, bytes):
            path.write_bytes(data)
        else:
            path.write_text(data, encoding="utf-8")


def _liste(base: pathlib.Path) -> list[str]:
    return sorted(p.relative_to(base).as_posix() for p in base.rglob("*") if p.is_file())


def _tar(files: dict[str, str | bytes], links: dict[str, str] | None = None) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tf:
        for name, data in files.items():
            raw = data.encode() if isinstance(data, str) else data
            info = tarfile.TarInfo(name)
            info.size = len(raw)
            tf.addfile(info, io.BytesIO(raw))
        for name, target in (links or {}).items():
            info = tarfile.TarInfo(name)
            info.type = tarfile.SYMTYPE
            info.linkname = target
            tf.addfile(info)
    return buffer.getvalue()


def test_joplin_notizbuecher_werden_ordner_kennungen_werden_verweise(tmp_path):
    _schreibe(tmp_path, JOPLIN)
    assert detect(tmp_path) == "joplin"
    out = normalize(tmp_path)
    assert _liste(tmp_path) == [
        "Projekte/Kunde Meier/Dach (2).md",
        "Projekte/Kunde Meier/Dach.md",
        "Projekte/Rinne.md",
        "_resources/plan.png",
    ]
    meta, body = parse_frontmatter((tmp_path / "Projekte/Kunde Meier/Dach.md").read_text())
    assert meta == {"tags": ["kunde"], "quelle": "https://example.org/dach", "aufgabe": "offen"}
    # “Status: offen” at the end of the text is text, not Joplin metadata (counter-check).
    assert body == (
        "Siehe [Rinne](../Rinne.md) und ![Plan](../../_resources/plan.png)\n\nStatus: offen\n"
    )
    assert any("1 Konflikt-Kopien" in n for n in out.notices)


STANDARD = '<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">\n'


def _enex(notes: str, doctype: str = STANDARD) -> bytes:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f"{doctype}"
        f'<en-export application="Evernote" version="10">{notes}</en-export>\n'
    ).encode()


MD5 = hashlib.md5(PNG, usedforsecurity=False).hexdigest()
NOTIZ = (
    "<note><title>Dach</title>"
    '<content><![CDATA[<?xml version="1.0"?><en-note><div>Ein <b>wichtiger</b> Punkt</div>'
    f'<div><en-todo checked="true"/>Gerüst</div><en-media hash="{MD5}" type="image/png"/>'
    "</en-note>]]></content>"
    "<created>20261101T080000Z</created><tag>kunde</tag><tag>dach</tag>"
    "<note-attributes><source-url>https://example.org</source-url></note-attributes>"
    f'<resource><data encoding="base64">{base64.b64encode(PNG).decode()}</data>'
    "<mime>image/png</mime><resource-attributes><file-name>plan.png</file-name>"
    "</resource-attributes></resource></note>"
    "<note><title>Rinne</title><content><![CDATA[<en-note><p>Zink</p></en-note>]]></content></note>"
)


def test_evernote_enml_wird_markdown_anhaenge_werden_dateien(tmp_path):
    (tmp_path / "Baustelle.enex").write_bytes(_enex(NOTIZ))
    assert detect(tmp_path) == "evernote"
    out = normalize(tmp_path)
    assert _liste(tmp_path) == [
        "Baustelle/Dach.md",
        "Baustelle/Rinne.md",
        "_resources/Baustelle/plan.png",
    ]
    assert (tmp_path / "_resources/Baustelle/plan.png").read_bytes() == PNG
    meta, body = parse_frontmatter((tmp_path / "Baustelle/Dach.md").read_text())
    assert meta == {
        "tags": ["kunde", "dach"],
        "erstellt": "2026-11-01",
        "quelle": "https://example.org",
    }
    assert body == "Ein **wichtiger** Punkt\n- [x] Gerüst\n![[plan.png]]\n"
    assert any("2 Notizen, 1 Anhänge" in n for n in out.notices)


def test_eine_enex_mit_entity_deklarationen_wird_abgewiesen(tmp_path):
    # Otherwise well-formed — without the rejection the parser would read the file (counter-check in
    # the run).
    bombe = '<!DOCTYPE en-export [<!ENTITY a "aaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]>\n'
    (tmp_path / "Boese.enex").write_bytes(_enex(NOTIZ, doctype=bombe))
    out = normalize(tmp_path, "evernote")
    assert _liste(tmp_path) == []
    assert any("nicht lesbar" in n for n in out.notices)


def test_ein_tar_wird_entpackt_verknuepfungen_nicht(tmp_path):
    archive = tmp_path / "a.jex"
    archive.write_bytes(_tar({"x.md": "x"}, links={"boese.md": "/etc/passwd"}))
    skipped = unpack(archive, tmp_path / "out", 1 << 20)
    assert _liste(tmp_path / "out") == ["x.md"]
    assert any("boese.md" in s for s in skipped)


def test_eine_einzelne_enex_wird_unter_dem_namen_des_laufs_abgelegt(tmp_path):
    archive = tmp_path / "upload"
    archive.write_bytes(_enex(NOTIZ))
    unpack(archive, tmp_path / "out", 1 << 20, name="Baustelle")
    assert _liste(tmp_path / "out") == ["Baustelle.enex"]


# --- Via the API ---------------------------------------------------------------------------------


def _import(client, headers, data: bytes, name: str) -> dict:
    res = client.post(IMPORTS, headers=headers, json={"collection": "docs", "name": name})
    run = res.json()
    raw = {**headers, "Content-Type": "application/octet-stream"}
    assert client.post(f"{IMPORTS}/{run['id']}/parts?index=0", headers=raw, content=data).is_success
    client.post(f"{IMPORTS}/{run['id']}/prepare", headers=headers)
    _wait()
    assert client.get(f"{IMPORTS}/{run['id']}", headers=headers).json()["status"] == "ready"
    client.post(f"{IMPORTS}/{run['id']}/start", headers=headers)
    _wait()
    return client.get(f"{IMPORTS}/{run['id']}", headers=headers).json()


def test_ein_jex_kommt_ueber_den_import_an(env):  # noqa: F811
    client, anna, _, _ = env
    run = _import(client, anna, _tar(JOPLIN), "Joplin")
    assert run["report"]["profile"] == "joplin"
    notes = _notes(client, anna)
    dach = client.get(f"{NOTES}/{notes['Dach']['id']}", headers=anna).json()
    assert dach["folder"] == "Import/Joplin/Projekte/Kunde Meier"
    assert dach["tags"] == ["kunde"]
    assert {"title": "Rinne", "to_id": notes["Rinne"]["id"]} in dach["outlinks"]
    files = client.get(f"{NOTES}/{dach['id']}/attachments", headers=anna).json()
    assert [f["filename"] for f in files] == ["plan.png"]


def test_eine_enex_kommt_ohne_zip_ueber_den_import_an(env):  # noqa: F811
    client, anna, _, _ = env
    run = _import(client, anna, _enex(NOTIZ), "Baustelle")
    assert run["report"]["profile"] == "evernote"
    notes = _notes(client, anna)
    dach = client.get(f"{NOTES}/{notes['Dach']['id']}", headers=anna).json()
    assert dach["folder"] == "Import/Baustelle/Baustelle"
    assert dach["properties"]["erstellt"] == "2026-11-01"
    files = client.get(f"{NOTES}/{dach['id']}/attachments", headers=anna).json()
    assert [f["filename"] for f in files] == ["plan.png"]
