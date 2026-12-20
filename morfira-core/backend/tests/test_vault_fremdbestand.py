"""Import of existing data that does **not** come from Obsidian — and Obsidian forms that exist.

This file came out of a measurement on a real foreign set of data (Notion/Joplin style:
frontmatter with `title`, images in a `resources/` folder, CRLF, not a single double bracket).
The dry run showed: **nine of nine images were lost**, and the report said
"15 imported, 0 attachments, 0 skipped" — a silent loss that looked like a clean run.

The cases here are therefore not invented edge cases, but the forms that a real set of data
actually had, plus the Obsidian-native forms that the test vault of the time never contained
(hidden folders, anchor references). Contents are invented — what is checked is the form, not the
text.

Every fix here has a **control check**: a filter that throws everything away, and a rewriter that
touches everything, would satisfy the respective first claim just as well.
"""

import asyncio

from app.knowledge.notes import link_title, rewrite_wikilinks_map
from app.knowledge.notes_vault import embed_target, import_vault, preview_import
from tests.conftest import API_HEADERS
from tests.test_knowledge_api import setup_collection
from tests.test_notes_vault import PNG, USER_NOTES, _isolate_attachments

#: How the real data names its images: a hash without any hint of the content, stored
#: in a collective folder next to the notes, embedded via the bare file name.
BILD = "c6955c24dd4447eb9a1e1a08a7d0ff38.png"


def _fremdexport(base):
    """A vault in the style of a foreign export — CRLF, frontmatter title, `resources/`."""
    (base / "Projekt" / "TS").mkdir(parents=True)
    (base / "resources").mkdir()
    (base / "resources" / BILD).write_bytes(PNG)
    # CRLF as in the original. Deliberately written as bytes: `write_text` would normalize the line
    # endings
    # and the test would then check something other than what it claims.
    (base / "Projekt" / "TS" / "Tools.md").write_bytes(
        f"---\r\ntitle: Tools / TS\r\n---\r\n\r\nWerkzeuge.\r\n\r\n![image1]({BILD})\r\n".encode()
    )
    return base


def _import(client, tmp_path, build) -> tuple[dict, dict]:
    """Build the vault, import it, return notes by title."""
    setup_collection(client, "vault")
    _isolate_attachments(client, tmp_path)
    vault = tmp_path / "vault"
    vault.mkdir()
    build(vault)
    report = asyncio.run(import_vault("vault", str(vault)))
    listed = {
        note["title"]: note
        for note in client.get(f"{USER_NOTES}?collection=vault", headers=API_HEADERS).json()
    }
    return report, listed


def _body(client, note) -> str:
    return client.get(f"{USER_NOTES}/{note['id']}", headers=API_HEADERS).json()["body_md"]


def test_ein_fremdexport_kommt_mit_bildern_und_echten_titeln_an(client, tmp_path):
    """The case that triggered the whole file: Markdown embedding instead of a double bracket."""
    report, listed = _import(client, tmp_path, _fremdexport)

    assert report["imported"] == 1
    assert report["attachments"] == 1, "das Bild ist angekommen — vorher: 0, ohne jede Meldung"
    assert report["skipped"] == []
    assert report["retitled"] == ["Projekt/TS/Tools.md → Tools / TS"]

    # The file name was the garbled version: the file system does not tolerate a `/` in the name,
    # the
    # export replaced it with spaces. The frontmatter kept the real title.
    assert set(listed) == {"Tools / TS"}
    note = listed["Tools / TS"]
    assert note["folder"] == "Projekt/TS"

    # Rewritten to the system syntax — without that the file would be attached and still
    # invisible, because the editor only resolves `![[…]]`.
    assert f"![[{BILD}]]" in _body(client, note)
    attachments = client.get(f"{USER_NOTES}/{note['id']}/attachments", headers=API_HEADERS).json()
    assert [a["filename"] for a in attachments] == [BILD]


def test_ein_fehlendes_bild_wird_gemeldet_und_bleibt_unangetastet(client, tmp_path):
    """Control check for the rewriting: what cannot be resolved is not secretly translated."""

    def build(base):
        (base / "Notiz.md").write_text("![Diagramm](fehlt.png)\n", encoding="utf-8")

    report, listed = _import(client, tmp_path, build)

    assert report["attachments"] == 0
    assert report["skipped"] == ["Notiz.md: fehlt.png"], "gemeldet, nicht verschwiegen"
    body = _body(client, listed["Notiz"])
    assert "![Diagramm](fehlt.png)" in body, (
        "kaputt war es vorher; es zusätzlich in eine fremde Syntax zu übersetzen, "
        "kostet nur den Anzeigetext"
    )
    assert "![[" not in body


def test_externe_bilder_bleiben_externe_bilder(client, tmp_path):
    """An image from the web is not an attachment — and must not produce a message either."""

    def build(base):
        (base / "Notiz.md").write_text(
            "![Logo](https://example.org/logo.png)\n![Inline](data:image/png;base64,AAA)\n",
            encoding="utf-8",
        )

    report, listed = _import(client, tmp_path, build)

    assert report["attachments"] == 0
    assert report["skipped"] == [], "kein Fehler — diese Bilder wollten nie Anhänge werden"
    assert "https://example.org/logo.png" in _body(client, listed["Notiz"])


def test_versteckte_ordner_bleiben_draussen(client, tmp_path):
    """`.trash/` and `.obsidian/` belong to the tool, not to the existing data."""

    def build(base):
        (base / ".trash").mkdir()
        (base / ".obsidian" / "plugins" / "irgendwas").mkdir(parents=True)
        (base / ".trash" / "Geloescht.md").write_text("Gelöscht.\n", encoding="utf-8")
        (base / ".obsidian" / "plugins" / "irgendwas" / "README.md").write_text("Doku.\n")
        (base / "Echte Notiz.md").write_text("Text.\n", encoding="utf-8")

    report, listed = _import(client, tmp_path, build)

    assert report["imported"] == 1
    # Control check: the filter does not simply throw everything away.
    assert set(listed) == {"Echte Notiz"}


def test_verweise_folgen_dem_titel_aus_dem_frontmatter(client, tmp_path):
    """When the frontmatter determines the title, `[[Dateiname]]` must move along.

    Otherwise exactly the reference graph falls apart for whose sake somebody brings a vault
    along."""

    def build(base):
        (base / "Alt.md").write_text(
            "---\ntitle: Der echte Titel\n---\n\nZiel.\n", encoding="utf-8"
        )
        (base / "Verweiser.md").write_text(
            "Siehe [[Alt]], [[Alt|anders benannt]] und [[Alt#Kapitel]].\n"
            "Beispiel bleibt Beispiel: `[[Alt]]`.\n",
            encoding="utf-8",
        )

    report, listed = _import(client, tmp_path, build)

    assert report["retitled"] == ["Alt.md → Der echte Titel"]
    body = _body(client, listed["Verweiser"])
    assert "[[Der echte Titel]]" in body
    assert "[[Der echte Titel|anders benannt]]" in body, "der Anzeigetext gehört dem Autor"
    assert "[[Der echte Titel#Kapitel]]" in body, "der Anker zeigt in die Notiz, nicht auf sie"
    assert "`[[Alt]]`" in body, "Gegenprobe: eine Notiz *über* die Syntax wird nicht umgeschrieben"

    detail = client.get(f"{USER_NOTES}/{listed['Verweiser']['id']}", headers=API_HEADERS).json()
    assert [link["title"] for link in detail["outlinks"]] == ["Der echte Titel"]


def test_anker_zeigen_auf_die_notiz_und_nicht_ins_leere(client, tmp_path):
    """`[[Ziel#Kapitel]]` means `Ziel` — before, a reference to `Ziel#Kapitel` was created."""
    assert link_title("Ziel#Kapitel") == "Ziel"
    assert link_title("Ordner/Ziel.md#^block-id") == "Ziel"
    assert link_title("#Nur ein Sprung in dieser Notiz") == "", "keine Kante zwischen zwei Notizen"
    assert link_title("Ziel") == "Ziel", "Gegenprobe: ohne Anker ändert sich nichts"

    def build(base):
        (base / "Anhang A.md").write_text("## Formulare\n\nText.\n", encoding="utf-8")
        (base / "Handbuch.md").write_text("Siehe [[Anhang A#Formulare]].\n", encoding="utf-8")

    _report, listed = _import(client, tmp_path, build)
    detail = client.get(f"{USER_NOTES}/{listed['Handbuch']['id']}", headers=API_HEADERS).json()
    assert [link["title"] for link in detail["outlinks"]] == ["Anhang A"]


def test_die_vorschau_rechnet_wie_der_import(client, tmp_path):
    """The guard against drifting apart — and against a preview that always says "changed".

    The import rewrites references and embeds. If the preview compared against the **raw**
    file, every note with an image would show as changed forever, and the one real
    difference would drown in the noise."""
    setup_collection(client, "vault")
    _isolate_attachments(client, tmp_path)
    vault = tmp_path / "vault"
    vault.mkdir()
    _fremdexport(vault)

    asyncio.run(import_vault("vault", str(vault)))
    vorschau = asyncio.run(preview_import("vault", str(vault)))

    assert vorschau["changed"] == [], "unverändertes Vault, unveränderte Vorschau"
    assert vorschau["new"] == []
    assert vorschau["unchanged"] == 1

    # Control check: a real change is also recognized as such.
    (vault / "Projekt" / "TS" / "Tools.md").write_text(
        "---\ntitle: Tools / TS\n---\n\nWerkzeuge, überarbeitet.\n", encoding="utf-8"
    )
    danach = asyncio.run(preview_import("vault", str(vault)))
    assert [entry["title"] for entry in danach["changed"]] == ["Tools / TS"]


def test_prozentkodierte_und_geklammerte_ziele(client, tmp_path):
    """Markdown encodes spaces — `![](Mein%20Bild.png)` means a file with spaces."""
    assert embed_target("Mein%20Bild.png") == "Mein Bild.png"
    assert embed_target("<Mein Bild.png>") == "Mein Bild.png"
    assert embed_target('bild.png "Bildunterschrift"') == "bild.png"
    assert embed_target("https://example.org/a.png") is None
    assert embed_target("//example.org/a.png") is None
    assert embed_target("") is None

    def build(base):
        (base / "Bilder").mkdir()
        (base / "Bilder" / "Mein Bild.png").write_bytes(PNG)
        (base / "Notiz.md").write_text("![](Mein%20Bild.png)\n", encoding="utf-8")

    report, listed = _import(client, tmp_path, build)
    assert report["attachments"] == 1
    assert "![[Mein Bild.png]]" in _body(client, listed["Notiz"])


def test_eine_unlesbare_datei_kostet_nur_sich_selbst(client, tmp_path):
    """A grown set of data has a file somewhere that is not UTF-8.

    Before, that tore down the whole import with a server error — with a thousand notes because of a
    single one. The preparation runs completely before the first write anyway, so it
    can name the file and let the rest through."""

    def build(base):
        (base / "Gut.md").write_text("Text.\n", encoding="utf-8")
        # Latin-1: "für" — valid bytes, but not UTF-8.
        (base / "Alt.md").write_bytes("für".encode("latin-1"))

    report, listed = _import(client, tmp_path, build)

    assert report["imported"] == 1
    assert set(listed) == {"Gut"}, "Gegenprobe: der lesbare Rest kommt an"
    assert report["skipped"] == ["Alt.md: kein UTF-8"]

    # The preview names it too — you can only repair what you see beforehand.
    vorschau = asyncio.run(preview_import("vault", str(tmp_path / "vault")))
    assert vorschau["unreadable"] == ["Alt.md: kein UTF-8"]


def test_umbenennungen_laufen_in_einem_durchgang():
    """`rewrite_wikilinks_map` is the replacement for "one pass per rename" (quadratic)."""

    body = "[[A]] [[B|Text]] [[Ordner/C#Kapitel]] [[D]] `[[A]]`"
    out = rewrite_wikilinks_map(body, {"A": "Eins", "B": "Zwei", "C": "Drei"})
    assert out == "[[Eins]] [[Zwei|Text]] [[Drei#Kapitel]] [[D]] `[[A]]`"
    assert rewrite_wikilinks_map(body, {}) == body, "leere Karte lässt den Text in Ruhe"
