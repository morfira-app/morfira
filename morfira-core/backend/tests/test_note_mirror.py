"""Switchable mirroring (K12).

The mirror is not a second store but an output: the database stays authoritative, the directory is
its readable version. Three statements are pinned down here — **off means off** · a renamed note
exists **once** in the mirror · a broken mirror does **not** prevent saving."""

import asyncio

from app.knowledge.mirror import mirror_note
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"

PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000a49444154789c6360000002000100ffff0300000600"
    "0557bfabd40000000049454e44ae426082"
)


def _set(client, key: str, value: str) -> None:
    response = client.put(
        f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value}
    )
    assert response.status_code == 200, response.text


def _mirror_to(client, path) -> None:
    _set(client, "notes_mirror_dir", str(path))
    _set(client, "notes_mirror_enabled", "true")


def _off(client) -> None:
    _set(client, "notes_mirror_enabled", "false")


def _note(client, title: str, body: str, folder: str | None = None) -> dict:
    payload = {"collection": "docs", "title": title, "body_md": body}
    if folder is not None:
        payload["folder"] = folder
    response = client.post(NOTES, headers=API_HEADERS, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_switched_off_nothing_is_written(client, tmp_path):
    """The default. An optional output that creates files even when switched off would not be
    one."""
    setup_collection(client)
    _set(client, "notes_mirror_dir", str(tmp_path / "spiegel"))
    _set(client, "notes_mirror_enabled", "false")
    _note(client, "Handbuch", "Text\n")
    assert not (tmp_path / "spiegel").exists()


def test_a_saved_note_appears_as_a_file(client, tmp_path):
    setup_collection(client)
    _mirror_to(client, tmp_path / "spiegel")
    try:
        _note(client, "Handbuch", "# Handbuch\n\nText.\n", "Personal/Formulare")
        datei = tmp_path / "spiegel" / "Personal" / "Formulare" / "Handbuch.md"
        assert datei.read_text(encoding="utf-8") == "# Handbuch\n\nText.\n"
    finally:
        _off(client)


def test_renaming_moves_the_file_instead_of_leaving_two(client, tmp_path):
    """**The core of mirroring.** If the old file stayed behind, the existing data would hold the
    note
    twice — and a re-import would turn that into two notes."""
    setup_collection(client)
    _mirror_to(client, tmp_path / "spiegel")
    try:
        note = _note(client, "Alt", "Inhalt\n", "Projekte")
        assert (tmp_path / "spiegel" / "Projekte" / "Alt.md").is_file()

        client.put(
            f"{NOTES}/{note['id']}",
            headers=API_HEADERS,
            json={"body_md": "Inhalt\n", "title": "Neu", "folder": "Archiv"},
        )
        assert not (tmp_path / "spiegel" / "Projekte" / "Alt.md").exists()
        assert (tmp_path / "spiegel" / "Archiv" / "Neu.md").is_file()
    finally:
        _off(client)


def test_deleting_takes_the_note_out_of_the_mirror(client, tmp_path):
    """The trash too: the mirror holds the visible existing data, and deleted things should not keep
    showing up in Obsidian."""
    setup_collection(client)
    _mirror_to(client, tmp_path / "spiegel")
    try:
        note = _note(client, "Vergänglich", "Text\n")
        assert (tmp_path / "spiegel" / "Vergänglich.md").is_file()

        client.delete(f"{NOTES}/{note['id']}", headers=API_HEADERS)
        assert not (tmp_path / "spiegel" / "Vergänglich.md").exists()

        client.post(f"{NOTES}/{note['id']}/restore", headers=API_HEADERS)
        assert (tmp_path / "spiegel" / "Vergänglich.md").is_file(), (
            "Wiederherstellen schreibt zurück"
        )
    finally:
        _off(client)


def test_an_attachment_travels_with_the_note(client, tmp_path):
    setup_collection(client)
    _mirror_to(client, tmp_path / "spiegel")
    _set(client, "attachment_dir", str(tmp_path / "ablage"))
    try:
        note = _note(client, "Skizze", "![[bild.png]]\n")
        response = client.post(
            f"{NOTES}/{note['id']}/attachments?filename=bild.png",
            headers={**API_HEADERS, "Content-Type": "image/png"},
            content=PNG,
        )
        assert response.status_code == 201, response.text
        assert (tmp_path / "spiegel" / "_attachments" / "skizze" / "bild.png").read_bytes() == PNG
    finally:
        _off(client)


def test_a_broken_mirror_does_not_break_saving(client, tmp_path, caplog):
    """**The most important promise.** The mirror is a convenience; if a full file system were a
    reason not to save a note, it would have been turned into an operational hazard."""
    setup_collection(client)
    blockiert = tmp_path / "blockiert"
    blockiert.write_text("keine Datei, sondern ein Verzeichnis-Platzhalter", encoding="utf-8")
    _mirror_to(client, blockiert)  # file instead of directory → every write fails
    try:
        with caplog.at_level("ERROR", logger="app.knowledge.mirror"):
            note = _note(client, "Trotzdem", "Der Text ist gespeichert.\n")
        gelesen = client.get(f"{NOTES}/{note['id']}", headers=API_HEADERS).json()
        assert gelesen["body_md"] == "Der Text ist gespeichert.\n"
        # Control check: the mirror **tried** and failed — without this line the test would also be
        # green if nothing had been mirrored at all.
        assert any("mirroring note" in record.message for record in caplog.records)
    finally:
        _off(client)


def test_without_a_directory_the_mirror_stays_quiet(client, tmp_path):
    """Switched on without a target is a misconfiguration — it is logged, not raised."""

    setup_collection(client)
    _set(client, "notes_mirror_dir", "")
    _set(client, "notes_mirror_enabled", "true")
    try:
        note = _note(client, "Ohne Ziel", "Text\n")
        asyncio.run(mirror_note({"id": note["id"], "title": "Ohne Ziel", "body_md": "x"}))
    finally:
        _off(client)
