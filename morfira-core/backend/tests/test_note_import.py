"""Import for users: vault as ZIP, in the background, undoable (Core ADR-077).

Every claim has a **counter-check**: an import
that puts everything in the trash also satisfies “undo”; one that leaves nothing out does not
satisfy
“unpack safely”.
"""

import asyncio
import io
import json
import stat
import time
import zipfile

import pytest

from app.core.errors import ApiError
from app.knowledge import note_import
from app.knowledge.note_import import unpack
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
IMPORTS = f"{NOTES}/imports"
PNG = b"\x89PNG\r\n\x1a\nfake-bytes"


def _key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "import", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str) -> dict[str, str]:
    return {"X-API-Key": key, "X-End-User": user}


def _setting(client, key: str, value: str) -> None:
    res = client.put(f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value})
    assert res.status_code == 200, res.text


@pytest.fixture()
def env(client, tmp_path):
    setup_collection(client)
    _setting(client, "attachment_dir", str(tmp_path / "ablage"))
    _setting(client, "notes_import_dir", str(tmp_path / "imports"))
    key = _key(client)
    return client, _as(key, "anna"), _as(key, "bert"), tmp_path


def _zip(files: dict[str, bytes | str], symlinks: dict[str, str] | None = None) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data.encode() if isinstance(data, str) else data)
        for name, target in (symlinks or {}).items():
            info = zipfile.ZipInfo(name)
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            zf.writestr(info, target)
    return buffer.getvalue()


VAULT = {
    "Mein Vault/Start.md": "Siehe [[Projekt]] und ![[plan.png]] #wichtig\n",
    "Mein Vault/Arbeit/Projekt.md": "---\naliases: [P]\n---\nDas Projekt.\n",
    "Mein Vault/bilder/plan.png": PNG,
    "Mein Vault/.obsidian/app.json": "{}",
}


def _wait(timeout: float = 15.0) -> None:
    """Wait for the task, not for the row — SQLite shares one connection in tests, and
    querying during the run could roll back its writing (as with the embedder migration)."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not note_import._tasks:
            return
        time.sleep(0.05)
    raise AssertionError("Import nicht beendet")


def _upload(client, headers, data: bytes, name: str = "Mein Vault", part: int = 1 << 20, **extra):
    res = client.post(IMPORTS, headers=headers, json={"collection": "docs", "name": name, **extra})
    assert res.status_code == 201, res.text
    run = res.json()
    for index, offset in enumerate(range(0, len(data), part)):
        res = client.post(
            f"{IMPORTS}/{run['id']}/parts?index={index}",
            headers={**headers, "Content-Type": "application/octet-stream"},
            content=data[offset : offset + part],
        )
        assert res.status_code == 200, res.text
    return run["id"]


def _prepared(client, headers, data: bytes, **extra) -> dict:
    import_id = _upload(client, headers, data, **extra)
    assert client.post(f"{IMPORTS}/{import_id}/prepare", headers=headers).status_code == 200
    _wait()
    return client.get(f"{IMPORTS}/{import_id}", headers=headers).json()


def _imported(client, headers, data: bytes, **extra) -> dict:
    run = _prepared(client, headers, data, **extra)
    assert run["status"] == "ready", run
    assert client.post(f"{IMPORTS}/{run['id']}/start", headers=headers).status_code == 200
    _wait()
    return client.get(f"{IMPORTS}/{run['id']}", headers=headers).json()


def _notes(client, headers) -> dict[str, dict]:
    return {n["title"]: n for n in client.get(f"{NOTES}?collection=docs", headers=headers).json()}


# --- Entpacken (rein) ----------------------------------------------------------------------------


def test_entpacken_laesst_ausbrueche_und_symlinks_aus_und_nennt_sie(tmp_path):
    archive = tmp_path / "a.zip"
    archive.write_bytes(
        _zip(
            {
                "V/Notiz.md": "x",
                "V/../../flucht.md": "boese",
                "__MACOSX/V/._Notiz.md": "mac",
            },
            symlinks={"V/link.md": "/etc/passwd"},
        )
    )
    skipped = unpack(archive, tmp_path / "out", 1 << 20)
    assert sorted(p.name for p in (tmp_path / "out").rglob("*")) == ["Notiz.md"]
    assert not (tmp_path / "flucht.md").exists()
    assert any("flucht.md" in s and "hinaus" in s for s in skipped)
    assert any("link.md" in s and "Symlink" in s for s in skipped)
    # The Mac extras are no finding but noise — they silently drop out.
    assert not any("MACOSX" in s for s in skipped)


def test_ein_gemeinsamer_oberster_ordner_faellt_weg_sonst_nicht(tmp_path):
    archive = tmp_path / "a.zip"
    archive.write_bytes(_zip({"Vault/A.md": "a", "Vault/Sub/B.md": "b"}))
    unpack(archive, tmp_path / "eins", 1 << 20)
    assert (tmp_path / "eins" / "A.md").is_file()
    assert (tmp_path / "eins" / "Sub" / "B.md").is_file()
    # Counter-check: two roots are content, not a packaging folder.
    archive.write_bytes(_zip({"Vault/A.md": "a", "B.md": "b"}))
    unpack(archive, tmp_path / "zwei", 1 << 20)
    assert (tmp_path / "zwei" / "Vault" / "A.md").is_file()


def test_eine_zip_bombe_scheitert_an_den_geschriebenen_bytes(tmp_path):
    archive = tmp_path / "a.zip"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("V/gross.md", "0" * 3_000_000)
    archive.write_bytes(buffer.getvalue())
    assert archive.stat().st_size < 100_000
    with pytest.raises(ApiError) as caught:
        unpack(archive, tmp_path / "out", 1_000_000)
    assert caught.value.code == "IMPORT_TOO_LARGE_UNPACKED"
    # Counter-check: below the limit the same file arrives.
    unpack(archive, tmp_path / "ok", 4_000_000)
    assert (tmp_path / "ok" / "gross.md").stat().st_size == 3_000_000


# --- Flow via the API ----------------------------------------------------------------------------


def test_ein_vault_kommt_als_zip_unter_der_identitaet_im_zielordner_an(env):
    client, anna, _, _ = env
    data = _zip(VAULT)
    run = _prepared(client, anna, data, part=len(data) // 2 + 1)  # two pieces
    assert run["parts"] == 2
    assert run["preview"]["notes"] == 2
    assert run["preview"]["attachments"] == 1
    assert run["preview"]["folder"] == "Import/Mein Vault"

    assert client.post(f"{IMPORTS}/{run['id']}/start", headers=anna).status_code == 200
    _wait()
    run = client.get(f"{IMPORTS}/{run['id']}", headers=anna).json()
    assert run["status"] == "done", run
    assert run["report"]["imported"] == 2
    assert run["done"] == run["total"] == 2

    notes = _notes(client, anna)
    start, projekt = notes["Start"], notes["Projekt"]
    assert start["folder"] == "Import/Mein Vault"
    assert projekt["folder"] == "Import/Mein Vault/Arbeit"
    detail = client.get(f"{NOTES}/{start['id']}", headers=anna).json()
    assert detail["owner"] == "anna"  # the identity applies in the background too
    assert detail["outlinks"] == [{"title": "Projekt", "to_id": projekt["id"]}]
    assert detail["tags"] == ["wichtig"]
    files = client.get(f"{NOTES}/{start['id']}/attachments", headers=anna).json()
    assert [f["filename"] for f in files] == ["plan.png"]


def test_der_import_legt_nur_neu_an_und_ueberschreibt_nie(env):
    """Counter-check to E6 in its first version: an existing note with the same title — here
    one belonging to someone else — stays as it was. The imported one gets a free title, and the
    link in the vault follows."""
    client, anna, bert, _ = env
    res = client.post(
        NOTES, headers=bert, json={"collection": "docs", "title": "Projekt", "body_md": "Berts"}
    )
    berts = res.json()
    run = _imported(client, anna, _zip(VAULT))
    assert run["report"]["renamed"] == ["Arbeit/Projekt.md → Projekt (Arbeit)"]

    assert client.get(f"{NOTES}/{berts['id']}", headers=bert).json()["body_md"] == "Berts"
    notes = _notes(client, anna)
    detail = client.get(f"{NOTES}/{notes['Start']['id']}", headers=anna).json()
    assert detail["body_md"].startswith("Siehe [[Projekt (Arbeit)]]")
    assert detail["outlinks"][0]["to_id"] == notes["Projekt (Arbeit)"]["id"]


def test_rueckgaengig_trifft_genau_die_notizen_des_laufs(env):
    client, anna, _, _ = env
    eigene = client.post(
        NOTES,
        headers=anna,
        json={"collection": "docs", "title": "Eigenes", "folder": "Import/Mein Vault"},
    ).json()
    run = _imported(client, anna, _zip(VAULT))

    res = client.post(f"{IMPORTS}/{run['id']}/undo", headers=anna)
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "undone"
    assert res.json()["report"]["undo"] == {"trashed": 2, "kept": []}
    assert set(_notes(client, anna)) == {"Eigenes"}  # counter-check: what is her own stays
    trash = client.get(f"{NOTES}/trash?collection=docs", headers=anna).json()
    assert {t["title"] for t in trash} == {"Start", "Projekt"}
    # Individually restorable from the trash.
    start = next(t for t in trash if t["title"] == "Start")
    assert client.post(f"{NOTES}/{start['id']}/restore", headers=anna).status_code == 200
    assert eigene["id"] in {n["id"] for n in _notes(client, anna).values()}
    # There is no second undo.
    assert client.post(f"{IMPORTS}/{run['id']}/undo", headers=anna).status_code == 409


def test_ein_lauf_gehoert_dem_der_ihn_angelegt_hat(env):
    client, anna, bert, _ = env
    import_id = _upload(client, anna, _zip(VAULT))
    assert client.get(f"{IMPORTS}/{import_id}", headers=bert).status_code == 404
    assert client.post(f"{IMPORTS}/{import_id}/prepare", headers=bert).status_code == 404
    assert client.get(f"{IMPORTS}?collection=docs", headers=bert).json() == []
    # Counter-check: the owner sees it.
    assert [r["id"] for r in client.get(f"{IMPORTS}?collection=docs", headers=anna).json()] == [
        import_id
    ]


def test_privat_importierte_notizen_sieht_nur_der_importeur(env):
    client, anna, bert, _ = env
    _imported(client, anna, _zip(VAULT), visibility="private")
    assert set(_notes(client, anna)) == {"Start", "Projekt"}
    assert _notes(client, bert) == {}


def test_stuecke_nur_in_reihenfolge_und_bis_zur_grenze(env):
    client, anna, _, _ = env
    run = client.post(IMPORTS, headers=anna, json={"collection": "docs", "name": "V"}).json()
    raw = {**anna, "Content-Type": "application/octet-stream"}
    res = client.post(f"{IMPORTS}/{run['id']}/parts?index=1", headers=raw, content=b"x")
    assert res.status_code == 409 and res.json()["code"] == "IMPORT_PART_ORDER"
    assert client.post(f"{IMPORTS}/{run['id']}/parts?index=0", headers=raw, content=b"x").is_success

    _setting(client, "notes_import_max_mb", "1")
    res = client.post(f"{IMPORTS}/{run['id']}/parts?index=1", headers=raw, content=b"x" * (1 << 20))
    assert res.status_code == 413 and res.json()["code"] == "IMPORT_TOO_LARGE"


def test_kein_zip_scheitert_mit_meldung_und_raeumt_auf(env):
    client, anna, _, tmp_path = env
    run = _prepared(client, anna, b"kein archiv")
    assert run["status"] == "failed"
    assert "ZIP" in run["error"]
    assert not (tmp_path / "imports" / run["id"]).exists()


def test_ein_lauf_ohne_aufgabe_gilt_als_unterbrochen(env):
    """A restart ends the task. The next look records that — otherwise the run would stay
    on “running” forever, and “undo” would remain locked."""
    client, anna, _, _ = env
    import_id = _upload(client, anna, _zip(VAULT))

    async def mark_running() -> None:
        import uuid

        from app.db.database import get_session_factory
        from app.db.models import NoteImport

        async with get_session_factory()() as session:
            row = await session.get(NoteImport, uuid.UUID(import_id))
            row.status = "running"
            await session.commit()

    asyncio.run(mark_running())
    run = client.get(f"{IMPORTS}/{import_id}", headers=anna).json()
    assert run["status"] == "interrupted"
    assert client.post(f"{IMPORTS}/{import_id}/undo", headers=anna).status_code == 200


def test_abbrechen_haelt_an_und_das_geschriebene_ist_zuruecknehmbar(env, monkeypatch):
    client, anna, _, _ = env
    from app.knowledge import embeddings

    service = embeddings.get_embedding_service()
    original = service.embed_texts

    async def slow(collection, texts):
        await asyncio.sleep(0.3)
        return await original(collection, texts)

    monkeypatch.setattr(service, "embed_texts", slow)
    vault = {f"V/Notiz {i}.md": f"Inhalt {i}" for i in range(12)}
    run = _prepared(client, anna, _zip(vault))
    assert client.post(f"{IMPORTS}/{run['id']}/start", headers=anna).status_code == 200
    time.sleep(0.5)
    assert client.post(f"{IMPORTS}/{run['id']}/cancel", headers=anna).status_code == 200
    _wait()
    run = client.get(f"{IMPORTS}/{run['id']}", headers=anna).json()
    assert run["status"] == "cancelled"
    assert 0 < run["report"]["imported"] < 12
    undone = client.post(f"{IMPORTS}/{run['id']}/undo", headers=anna).json()
    assert undone["report"]["undo"]["trashed"] == run["report"]["imported"]
    assert _notes(client, anna) == {}


def test_reihenfolge_und_leere_abschnitte_landen_unter_dem_zielordner(env):
    client, anna, _, _ = env
    order = {"folders": [{"path": "Leer", "position": 0}], "notes": []}
    vault = {"V/A.md": "a", "V/.morfira/ordnung.json": json.dumps(order)}
    _imported(client, anna, _zip(vault), name="V")
    rows = client.get(f"{NOTES}/folders?collection=docs", headers=anna).json()
    folders = [f["path"] for f in rows]
    assert "Import/V/Leer" in folders
    assert "Leer" not in folders  # counter-check: not at the root of the area
