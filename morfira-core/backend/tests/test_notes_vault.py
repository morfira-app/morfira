"""Vault exchange: the existing data as a folder of ordinary .md files (W6, extended into K12).

The exchange format is the fulfillment of "no lock-ins": whoever leaves the suite takes their
existing data along as readable files — with **folders**, **attachments** and references. What is
tested is therefore the round trip (out and back in), not just that files are created.

Path escape has its own section: folders and titles are user input, and the export
writes with the server's permissions."""

import asyncio
import pathlib

from app.knowledge.notes import link_title, parse_embeds, parse_wikilinks, rewrite_wikilinks
from app.knowledge.notes_vault import (
    ATTACHMENT_DIR,
    export_vault,
    import_vault,
    resolve_embed,
    safe_relative,
    safe_segment,
    unique_title,
)
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/admin/notes"
COLLECTIONS = "/api/v1/admin/collections"


def _note(client, collection, title, body):
    client.post(
        NOTES,
        headers=ADMIN_HEADERS,
        json={"collection": collection, "title": title, "body_md": body},
    )


def test_export_then_import_roundtrip(client, tmp_path):
    setup_collection(client, "vault")  # registers fake-embedder + collection
    _note(client, "vault", "Alpha", "Alpha verweist auf [[Beta]]")
    _note(client, "vault", "Beta", "Beta-Inhalt einzigartig")

    exported = client.post(
        f"{NOTES}/export",
        headers=ADMIN_HEADERS,
        json={"collection": "vault", "directory": str(tmp_path)},
    ).json()
    assert exported["exported"] == 2
    assert (tmp_path / "Alpha.md").exists()
    assert "[[Beta]]" in (tmp_path / "Alpha.md").read_text(encoding="utf-8")

    # Import into a fresh collection (embedder already registered above).
    client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={"name": "vault2", "embedder_plugin": "fake-embedder", "embedding_dim": 8},
    )
    imported = client.post(
        f"{NOTES}/import",
        headers=ADMIN_HEADERS,
        json={"collection": "vault2", "directory": str(tmp_path)},
    ).json()
    assert imported["imported"] == 2

    notes = client.get(f"{NOTES}?collection=vault2", headers=ADMIN_HEADERS).json()
    assert {note["title"] for note in notes} == {"Alpha", "Beta"}
    # The wikilink survived the round-trip and resolved in the new collection.
    alpha = next(n for n in notes if n["title"] == "Alpha")
    detail = client.get(f"{NOTES}/{alpha['id']}", headers=ADMIN_HEADERS).json()
    assert detail["outlinks"][0]["title"] == "Beta"
    assert detail["outlinks"][0]["to_id"] is not None


def test_import_missing_directory_errors(client):
    setup_collection(client, "vault")
    res = client.post(
        f"{NOTES}/import",
        headers=ADMIN_HEADERS,
        json={"collection": "vault", "directory": "/nonexistent/path/xyz"},
    )
    assert res.status_code == 400


# ── K12: folders, attachments, path safety ──────────────────────────────────────────────────────

USER_NOTES = "/api/v1/notes"

# A 1×1 PNG — real bytes, so that MIME detection does not have to guess.
PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000a49444154789c6360000002000100ffff0300000600"
    "0557bfabd40000000049454e44ae426082"
)


def _user_note(client, title: str, body: str, folder: str | None = None) -> dict:
    payload = {"collection": "vault", "title": title, "body_md": body}
    if folder is not None:
        payload["folder"] = folder
    response = client.post(USER_NOTES, headers=API_HEADERS, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _isolate_attachments(client, tmp_path) -> None:
    """Redirect attachment storage to a test directory — otherwise the test writes real bytes next
    to
    the source code (the default is `./data/attachments` relative to the working directory)."""
    response = client.put(
        "/api/v1/admin/settings/attachment_dir",
        headers=ADMIN_HEADERS,
        json={"value": str(tmp_path / "ablage")},
    )
    assert response.status_code == 200, response.text


def _attach(client, note_id: str, filename: str, data: bytes = PNG) -> None:
    # Raw bytes + `?filename=` — the core serves an API, not a form.
    response = client.post(
        f"{USER_NOTES}/{note_id}/attachments?filename={filename}",
        headers={**API_HEADERS, "Content-Type": "image/png"},
        content=data,
    )
    assert response.status_code == 201, response.text


# --- Embedding is not a reference --------------------------------------------------------------


def test_an_embedded_attachment_is_not_a_link():
    """`![[bild.png]]` embeds a **file**. Without this distinction every image became
    a reference to a note "bild.png" — a ghost node in the graph, and the gardener reported
    a "named gap" for every illustrated note."""
    text = "Siehe ![[bild.png]] und [[Andere Notiz]]."
    assert parse_wikilinks(text) == ["Andere Notiz"]
    assert parse_embeds(text) == ["bild.png"]


def test_embeds_in_code_are_examples_too():
    assert parse_embeds("Beispiel: `![[bild.png]]`") == []
    assert parse_embeds("![[plan.pdf|Der Plan]]") == ["plan.pdf"]


# --- Pfadsicherheit (rein) ---------------------------------------------------------------------


def test_a_title_cannot_escape_the_vault():
    """**Mandatory test.** Folders and titles are user input; the export writes
    with the server's permissions."""
    assert safe_segment("../../etc/passwd") == "_.._etc_passwd"  # no separators, no leading dots
    assert safe_segment("..") == "unbenannt"
    assert safe_segment("   ") == "unbenannt"
    assert safe_segment("Ordner/Unterordner") == "Ordner_Unterordner"
    assert ".." not in safe_relative("../..", "x.md").parts


def test_the_second_guard_refuses_a_path_outside_the_vault(tmp_path):
    """`safe_segment` is the first safeguard, this one the second and independent one: symlinks and
    file system peculiarities are only decided on resolution. Without the check it would be
    a claim — here it is demonstrated with a path that bypasses the sanitizing."""
    from app.core.errors import ApiError
    from app.knowledge.notes_vault import _resolved_within

    inside = _resolved_within(tmp_path, pathlib.PurePosixPath("Ordner", "notiz.md"))
    assert str(inside).startswith(str(tmp_path.resolve()))

    try:
        _resolved_within(tmp_path, pathlib.PurePosixPath("..", "ausbruch.md"))
        raise AssertionError("erwartet: Ausbruch wird abgelehnt")
    except ApiError as exc:
        assert exc.code == "VAULT_PATH_ESCAPE"


def test_the_folder_hierarchy_survives_the_cleanup():
    assert safe_relative("Personal/Formulare", "Urlaub.md").as_posix() == (
        "Personal/Formulare/Urlaub.md"
    )
    assert safe_relative(None, "Urlaub.md").as_posix() == "Urlaub.md"


def test_a_title_with_a_colon_is_written_not_refused():
    """A title is content, not a file name — the export does not fail on any colon."""
    assert safe_segment("Angebot: Muster GmbH") == "Angebot_ Muster GmbH"


# --- Resolving embeds (pure) -------------------------------------------------------------------


def test_the_shortest_unique_name_wins():
    """Obsidian's rule: lookup is by file name, not by path — that is how a
    **foreign** vault arrives with its images."""
    index = {"bild.png": [pathlib.Path("assets/tief/bild.png"), pathlib.Path("bild.png")]}
    assert resolve_embed("bild.png", index) == pathlib.Path("bild.png")
    assert resolve_embed("fehlt.png", index) is None


def test_the_notes_own_attachment_folder_wins_over_a_namesake():
    """Otherwise the directory order would decide between two images with the same name."""
    mine = pathlib.Path(f"{ATTACHMENT_DIR}/handbuch/bild.png")
    index = {"bild.png": [pathlib.Path("bild.png"), mine]}
    preferred = pathlib.PurePosixPath(ATTACHMENT_DIR, "handbuch", "bild.png")
    assert resolve_embed("bild.png", index, preferred) == mine


# --- Rundreise ---------------------------------------------------------------------------------


def test_the_round_trip_keeps_folders_and_attachments(client, tmp_path):
    """**The acceptance check of the phase.** A set of existing data leaves as a vault and comes
    back complete."""
    setup_collection(client, "vault")
    _isolate_attachments(client, tmp_path)
    handbuch = _user_note(
        client,
        "Handbuch",
        "# Handbuch\n\nSiehe ![[bild.png]] und [[Anhang A]].\n",
        "Personal/Formulare",
    )
    _attach(client, handbuch["id"], "bild.png")
    _user_note(client, "Anhang A", "Text.\n", "Personal")

    vault = tmp_path / "vault"
    result = asyncio.run(export_vault("vault", str(vault)))
    assert result["exported"] == 2
    assert result["attachments"] == 1
    assert (vault / "Personal" / "Formulare" / "Handbuch.md").is_file(), "Ordner reisen als Ordner"
    assert (vault / ATTACHMENT_DIR / "handbuch" / "bild.png").read_bytes() == PNG

    for note in client.get(f"{USER_NOTES}?collection=vault", headers=API_HEADERS).json():
        client.delete(f"{USER_NOTES}/{note['id']}?permanent=true", headers=API_HEADERS)
    assert client.get(f"{USER_NOTES}?collection=vault", headers=API_HEADERS).json() == []

    back = asyncio.run(import_vault("vault", str(vault)))
    assert back == {
        "imported": 2,
        "attachments": 1,
        "skipped": [],
        "renamed": [],
        "retitled": [],
        "not_imported": [],
        "notices": [],
    }

    listed = {
        n["title"]: n
        for n in client.get(f"{USER_NOTES}?collection=vault", headers=API_HEADERS).json()
    }
    assert listed["Handbuch"]["folder"] == "Personal/Formulare"
    restored = client.get(f"{USER_NOTES}/{listed['Handbuch']['id']}", headers=API_HEADERS).json()
    assert "![[bild.png]]" in restored["body_md"]
    assert [link["title"] for link in restored["outlinks"]] == ["Anhang A"], (
        "der Verweis ist aufgelöst, die Einbettung zählt nicht als Verweis"
    )
    attachments = client.get(
        f"{USER_NOTES}/{listed['Handbuch']['id']}/attachments", headers=API_HEADERS
    ).json()
    assert [a["filename"] for a in attachments] == ["bild.png"]


def test_a_foreign_vault_arrives_with_its_images(client, tmp_path):
    """An Obsidian vault puts its images somewhere and embeds them by file name."""
    setup_collection(client, "vault")
    _isolate_attachments(client, tmp_path)
    (tmp_path / "Projekte").mkdir(parents=True)
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "skizze.png").write_bytes(PNG)
    (tmp_path / "Projekte" / "Idee.md").write_text("# Idee\n\n![[skizze.png]]\n", encoding="utf-8")

    assert asyncio.run(import_vault("vault", str(tmp_path))) == {
        "imported": 1,
        "attachments": 1,
        "skipped": [],
        "renamed": [],
        "retitled": [],
        "not_imported": [],
        "notices": [],
    }
    note = client.get(f"{USER_NOTES}?collection=vault", headers=API_HEADERS).json()[0]
    assert note["folder"] == "Projekte"
    attachments = client.get(f"{USER_NOTES}/{note['id']}/attachments", headers=API_HEADERS).json()
    assert [a["filename"] for a in attachments] == ["skizze.png"]


def test_a_missing_or_rejected_embed_is_named_not_swallowed(client, tmp_path):
    """An import that silently loses half the images looks like a successful one."""
    setup_collection(client, "vault")
    (tmp_path / "Notiz.md").write_text("![[fehlt.png]] ![[skript.exe]]\n", encoding="utf-8")
    (tmp_path / "skript.exe").write_bytes(b"MZ")

    result = asyncio.run(import_vault("vault", str(tmp_path)))
    assert result["imported"] == 1
    assert result["attachments"] == 0
    assert len(result["skipped"]) == 2
    assert any("fehlt.png" in entry for entry in result["skipped"])
    assert any("skript.exe" in entry for entry in result["skipped"])


# --- Obsidian-Eigenheiten -----------------------------------------------------------------------


def test_a_path_link_points_at_the_title():
    """Obsidian writes `[[Ordner/Titel]]` as soon as a title is ambiguous in the vault. Here the
    title is unambiguous — the prefix is a hint, not an identity, otherwise a reference would lose
    its
    note as soon as somebody moves it."""
    assert link_title("Personal/Formulare/Urlaub") == "Urlaub"
    assert link_title("Ordner/Titel.md") == "Titel"
    assert link_title("Urlaub") == "Urlaub"
    assert parse_wikilinks("[[Personal/Urlaub]] und [[Urlaub]]") == ["Urlaub"]


def test_renaming_resolves_a_path_link_to_the_new_title():
    """After the rename the old folder prefix may no longer be right — the unambiguous
    title is the more reliable information."""
    assert rewrite_wikilinks("[[Personal/Urlaub|hier]]", "Urlaub", "Urlaubsantrag") == (
        "[[Urlaubsantrag|hier]]"
    )


def test_two_files_of_the_same_name_do_not_overwrite_each_other():
    """**The case that silently costs data.** Obsidian allows equal titles in different
    folders, this system does not: `save_note` upserts on `note://<slug>`. Without assigning a
    free title the second file would describe the same note — and the import would report two
    successes."""
    taken: set[str] = set()
    first = unique_title("Notizen", "Projekte", taken)
    taken.add("notizen")
    second = unique_title("Notizen", "Privat", taken)
    assert (first, second) == ("Notizen", "Notizen (Privat)")


def test_a_collision_is_reported_not_silently_resolved(client, tmp_path):
    setup_collection(client, "vault")
    for folder in ("Projekte", "Privat"):
        (tmp_path / folder).mkdir(parents=True)
        (tmp_path / folder / "Notizen.md").write_text(f"Inhalt aus {folder}\n", encoding="utf-8")

    result = asyncio.run(import_vault("vault", str(tmp_path)))
    assert result["imported"] == 2, "beide Dateien kommen an — keine überschreibt die andere"
    # Who keeps the free title is decided by the sort order of the paths, not by chance.
    assert result["renamed"] == ["Projekte/Notizen.md → Notizen (Projekte)"]

    titles = {
        n["title"]: n["folder"]
        for n in client.get(f"{USER_NOTES}?collection=vault", headers=API_HEADERS).json()
    }
    assert titles == {"Notizen": "Privat", "Notizen (Projekte)": "Projekte"}


# --- Round-trip import with preview -------------------------------------------------------------


def test_the_preview_shows_what_would_change_without_changing_it(client, tmp_path):
    """**The round-trip import is a deliberate act.** Anyone who changed something in Obsidian wants
    to
    see beforehand what is overwritten in the knowledge base — and the preview must not
    touch anything itself."""
    setup_collection(client, "vault")
    bestand = _user_note(client, "Handbuch", "# Handbuch\n\nAlter Absatz.\n", "Personal")
    _user_note(client, "Nur hier", "Existiert nur in der Wissensbasis.\n")

    (tmp_path / "Personal").mkdir(parents=True)
    (tmp_path / "Personal" / "Handbuch.md").write_text(
        "# Handbuch\n\nNeuer Absatz.\n", encoding="utf-8"
    )
    (tmp_path / "Neue Notiz.md").write_text("Frisch aus Obsidian.\n", encoding="utf-8")

    from app.knowledge.notes_vault import preview_import

    vorschau = asyncio.run(preview_import("vault", str(tmp_path)))
    assert [e["title"] for e in vorschau["new"]] == ["Neue Notiz"]
    assert [e["title"] for e in vorschau["changed"]] == ["Handbuch"]
    assert vorschau["changed"][0]["added"] == 1
    assert vorschau["changed"][0]["removed"] == 1
    assert any("Neuer Absatz" in line for line in vorschau["changed"][0]["excerpt"])
    assert vorschau["only_in_knowledge"] == ["Nur hier"]

    # The preview wrote nothing.
    unveraendert = client.get(f"{USER_NOTES}/{bestand['id']}", headers=API_HEADERS).json()
    assert unveraendert["body_md"] == "# Handbuch\n\nAlter Absatz.\n"


def test_an_unchanged_file_is_counted_not_listed(client, tmp_path):
    """Otherwise the list of real differences would drown in noise."""
    setup_collection(client, "vault")
    _user_note(client, "Gleich", "Unverändert.\n", "Ordner")
    (tmp_path / "Ordner").mkdir(parents=True)
    (tmp_path / "Ordner" / "Gleich.md").write_text("Unverändert.\n", encoding="utf-8")

    from app.knowledge.notes_vault import preview_import

    vorschau = asyncio.run(preview_import("vault", str(tmp_path)))
    assert vorschau["unchanged"] == 1
    assert vorschau["new"] == [] and vorschau["changed"] == []


def test_the_preview_uses_the_same_title_rules_as_the_import(client, tmp_path):
    """A preview that calculates differently from the execution is worse than none."""
    setup_collection(client, "vault")
    for folder in ("Projekte", "Privat"):
        (tmp_path / folder).mkdir(parents=True)
        (tmp_path / folder / "Notizen.md").write_text(f"Aus {folder}\n", encoding="utf-8")

    from app.knowledge.notes_vault import preview_import

    vorschau = asyncio.run(preview_import("vault", str(tmp_path)))
    assert sorted(e["title"] for e in vorschau["new"]) == ["Notizen", "Notizen (Projekte)"]

    result = asyncio.run(import_vault("vault", str(tmp_path)))
    titel = sorted(
        n["title"] for n in client.get(f"{USER_NOTES}?collection=vault", headers=API_HEADERS).json()
    )
    assert result["imported"] == 2
    assert titel == sorted(e["title"] for e in vorschau["new"]), "Vorschau und Vollzug sind einig"
