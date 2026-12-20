"""A grown Obsidian vault arrives faithfully.

Measured on a test vault with the forms that a set of data grown over years has:
files of the same name in two folders, embedded notes, Markdown links to notes, references
to PDFs, images that no note embeds anymore, canvas, Excalidraw and Dataview. Before these
changes the import bent **every** reference to the shared name onto the *renamed* note
(I1), and everything else was lost or became a dead reference — without a message.

Every case has a **control check**: a rewriter that touches everything, or a report that reports
everything, would satisfy the respective first claim just as well.
"""

import asyncio
import pathlib

from app.knowledge.notes_vault import NoteResolver, import_vault, preview_import
from tests.conftest import API_HEADERS
from tests.test_knowledge_api import setup_collection
from tests.test_notes_vault import PNG, USER_NOTES, _isolate_attachments

PDF = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"
P = pathlib.PurePosixPath


def _write(base: pathlib.Path, relative: str, content: str | bytes) -> None:
    path = base / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(content, bytes):
        path.write_bytes(content)
    else:
        path.write_text(content, encoding="utf-8")


def _import(client, tmp_path, files: dict[str, str | bytes]) -> tuple[dict, dict]:
    setup_collection(client, "vault")
    _isolate_attachments(client, tmp_path)
    vault = tmp_path / "vault"
    for relative, content in files.items():
        _write(vault, relative, content)
    report = asyncio.run(import_vault("vault", str(vault)))
    listed = {
        note["title"]: note
        for note in client.get(f"{USER_NOTES}?collection=vault", headers=API_HEADERS).json()
    }
    return report, listed


def _note(client, listed: dict, title: str) -> dict:
    return client.get(f"{USER_NOTES}/{listed[title]['id']}", headers=API_HEADERS).json()


# --- I1: references with files of the same name --------------------------------------------------

ZWEI_NOTIZEN = {"Privat/Notizen.md": "privat\n", "Projekte/Notizen.md": "projekt\n"}


def test_ein_blosser_name_behaelt_die_notiz_mit_dem_freien_titel(client, tmp_path):
    """**The bug I1.** `Projekte/Notizen.md` is called `Notizen (Projekte)` after the import. A
    `[[Notizen]]` from the root, however, means the note that stayed `Notizen` — before, the
    import bent it onto the renamed one, and `Privat/Notizen` lost every incoming reference."""
    report, listed = _import(
        client,
        tmp_path,
        {**ZWEI_NOTIZEN, "Start.md": "Siehe [[Notizen]] und [[Projekte/Notizen]].\n"},
    )
    assert report["renamed"] == ["Projekte/Notizen.md → Notizen (Projekte)"]
    start = _note(client, listed, "Start")
    assert "[[Notizen]]" in start["body_md"]
    assert "[[Notizen (Projekte)]]" in start["body_md"]
    # Control check via the edges, not only via the text: both notes have their reference.
    assert sorted(link["title"] for link in start["outlinks"]) == ["Notizen", "Notizen (Projekte)"]
    for title in ("Notizen", "Notizen (Projekte)"):
        backlinks = _note(client, listed, title)["backlinks"]
        assert [b["title"] for b in backlinks] == ["Start"], title


def test_ein_pfad_meint_genau_diese_datei():
    """`[[Privat/Notizen]]` means the private note — even if the name is ambiguous, even
    when written relatively, and anchor and display text are preserved."""
    resolver = NoteResolver(
        {P("Privat/Notizen.md"): "Notizen", P("Projekte/Notizen.md"): "Notizen (Projekte)"}
    )
    quelle = P("Projekte/Plan.md")
    assert resolver.resolve("Privat/Notizen", quelle) == "Notizen"
    assert resolver.resolve("Projekte/Notizen.md", quelle) == "Notizen (Projekte)"
    assert resolver.resolve("../Privat/Notizen", quelle) == "Notizen"
    assert resolver.resolve("/Privat/Notizen", quelle) == "Notizen"


def test_bei_mehrdeutigem_namen_gewinnt_der_eigene_ordner_dann_der_flachste():
    resolver = NoteResolver(
        {
            P("Privat/Notizen.md"): "Notizen",
            P("Projekte/Notizen.md"): "Notizen (Projekte)",
            P("Archiv/2020/Notizen.md"): "Notizen (2020)",
        }
    )
    assert resolver.resolve("Notizen", P("Projekte/Plan.md")) == "Notizen (Projekte)"
    assert resolver.resolve("Notizen", P("Archiv/2020/Alt.md")) == "Notizen (2020)"
    # Neither in its own folder: flattest path, then alphabetical — never the chance of the order.
    assert resolver.resolve("Notizen", P("Start.md")) == "Notizen"
    assert resolver.resolve("notizen", P("Start.md")) == "Notizen", "Schreibweise zählt nicht"
    assert resolver.resolve("Gibt es nicht", P("Start.md")) is None


def test_ein_verweis_in_den_eigenen_ordner_trifft_die_umbenannte_notiz(client, tmp_path):
    report, listed = _import(
        client,
        tmp_path,
        {**ZWEI_NOTIZEN, "Projekte/Plan.md": "Siehe [[Notizen#Termine|hier]].\n"},
    )
    plan = _note(client, listed, "Plan")
    assert "[[Notizen (Projekte)#Termine|hier]]" in plan["body_md"]


def test_ein_verweis_der_schon_stimmt_bleibt_zeichengleich(client, tmp_path):
    """Control check: only what changes is rewritten — a path reference to a note that
    kept its title stays as it was."""
    report, listed = _import(
        client, tmp_path, {**ZWEI_NOTIZEN, "Start.md": "[[Privat/Notizen|privat]] `[[Notizen]]`\n"}
    )
    assert _note(client, listed, "Start")["body_md"] == "[[Privat/Notizen|privat]] `[[Notizen]]`\n"


# --- I4: eingebettete Notizen ---------------------------------------------------------------------


def test_eine_eingebettete_notiz_wird_ein_verweis_und_das_wird_gemeldet(client, tmp_path):
    report, listed = _import(
        client,
        tmp_path,
        {
            "Andere.md": "# Kapitel\n",
            "Start.md": "![[Andere]]\n![[Andere#Kapitel|dort]]\n",
        },
    )
    body = _note(client, listed, "Start")["body_md"]
    assert body == "[[Andere]]\n[[Andere#Kapitel|dort]]\n"
    assert report["skipped"] == [], "eine Notiz ist kein fehlender Anhang"
    assert report["notices"] == [
        "Start.md: ![[Andere]] als Verweis übernommen",
        "Start.md: ![[Andere#Kapitel]] als Verweis übernommen",
    ]


def test_ein_bild_bleibt_eine_einbettung_auch_wenn_eine_notiz_so_heisst(client, tmp_path):
    """Control check: a file of the same name takes precedence — otherwise an image would become a
    reference."""
    report, listed = _import(
        client,
        tmp_path,
        {"plan.png.md": "Notiz\n", "bilder/plan.png": PNG, "Start.md": "![[plan.png]]\n"},
    )
    assert _note(client, listed, "Start")["body_md"] == "![[plan.png]]\n"
    assert report["attachments"] == 1 and report["notices"] == []


# --- I5: Markdown links to notes
# -------------------------------------------------------------------


def test_markdown_links_auf_notizen_werden_verweise(client, tmp_path):
    report, listed = _import(
        client,
        tmp_path,
        {
            "Themen/Andere Notiz.md": "# Abschnitt\n",
            "Themen/Start.md": (
                "[Andere Notiz](Andere%20Notiz.md) · [dort](<Andere Notiz.md#Abschnitt>) · "
                "[hoch](../Themen/Andere%20Notiz.md)\n"
            ),
        },
    )
    start = _note(client, listed, "Start")
    assert start["body_md"] == (
        "[[Andere Notiz]] · [[Andere Notiz#Abschnitt|dort]] · [[Andere Notiz|hoch]]\n"
    )
    assert [link["title"] for link in start["outlinks"]] == ["Andere Notiz"]


def test_externe_links_und_code_bleiben_wie_sie_sind(client, tmp_path):
    """Control check: what points out of the vault or sits in code is not a reference."""
    text = (
        "[Doku](https://example.org/Andere.md) [fehlt](Gibt%20es%20nicht.md) [oben](#Kopf)\n"
        "`[Andere](Andere.md)`\n"
    )
    report, listed = _import(client, tmp_path, {"Andere.md": "x\n", "Start.md": text})
    assert _note(client, listed, "Start")["body_md"] == text


# --- I6: references to files ----------------------------------------------------------------------


def test_ein_verweis_auf_ein_pdf_wird_ein_anhang(client, tmp_path):
    """In Obsidian `[[vertrag.pdf]]` is a link to the file. Here it was a reference to a
    note "vertrag.pdf" that never exists — a gap in the maintenance report, and the PDF stayed
    outside."""
    report, listed = _import(
        client,
        tmp_path,
        {
            "anhaenge/vertrag.pdf": PDF,
            "anhaenge/angebot.pdf": PDF,
            "Start.md": "[[vertrag.pdf]] und [Angebot](anhaenge/angebot.pdf)\n",
        },
    )
    start = _note(client, listed, "Start")
    assert start["body_md"] == "![[vertrag.pdf]] und ![[angebot.pdf]]\n"
    assert start["outlinks"] == []
    assert report["attachments"] == 2 and report["not_imported"] == []


def test_eine_unzulaessige_datei_bleibt_verweis_und_wird_benannt(client, tmp_path):
    """Control check: an archive must not become an attachment. As an embed it would stand as a
    broken
    attachment in the text; so the reference stays, and the report names the reason. (Until ADR-090
    a
    Word document stood here — Office files have been allowed since.)"""
    report, listed = _import(
        client, tmp_path, {"vertrag.zip": b"PK\x03\x04", "Start.md": "[[vertrag.zip]]\n"}
    )
    assert _note(client, listed, "Start")["body_md"] == "[[vertrag.zip]]\n"
    assert len(report["skipped"]) == 1 and "vertrag.zip" in report["skipped"][0]
    assert report["not_imported"] == [], "benannt ist sie schon — nicht zweimal"


# --- I7 and I8: what does not arrive is named -----------------------------------------------------


def test_was_keine_notiz_einbindet_steht_im_bericht(client, tmp_path):
    report, listed = _import(
        client,
        tmp_path,
        {
            "bilder/genutzt.png": PNG,
            "bilder/vergessen.png": PNG,
            "Board.canvas": '{"nodes": []}',
            ".obsidian/workspace.json": "{}",
            "Start.md": "![[genutzt.png]]\n",
        },
    )
    assert report["attachments"] == 1
    assert report["not_imported"] == [
        "Board.canvas: Canvas wird nicht übernommen",
        "bilder/vergessen.png: von keiner Notiz eingebunden",
    ], "versteckte Ordner gehören dem Werkzeug und tauchen auch hier nicht auf"


def test_excalidraw_wird_genannt_und_nicht_zur_notiz(client, tmp_path):
    zeichnung = "---\nexcalidraw-plugin: parsed\n---\n# Drawing\n```json\n{}\n```\n"
    report, listed = _import(
        client,
        tmp_path,
        {
            "Skizze.excalidraw.md": "# Text Elements\n",
            "Plan.md": zeichnung,
            "Notiz.md": "excalidraw-plugin kommt hier nur im Text vor\n",
        },
    )
    assert sorted(listed) == ["Notiz"], "Gegenprobe: das Wort im Text macht keine Zeichnung"
    assert report["not_imported"] == [
        "Plan.md: Excalidraw-Zeichnung wird nicht übernommen",
        "Skizze.excalidraw.md: Excalidraw-Zeichnung wird nicht übernommen",
    ]


def test_dataview_bleibt_stehen_und_wird_erwaehnt(client, tmp_path):
    abfrage = "# Offen\n\n```dataview\nTASK FROM #projekt\n```\n"
    report, listed = _import(
        client, tmp_path, {"Offen.md": abfrage, "Ohne.md": "```python\nprint(1)\n```\n"}
    )
    assert _note(client, listed, "Offen")["body_md"] == abfrage
    assert report["notices"] == ["Offen.md: Dataview-Abfrage bleibt als Codeblock stehen"]


# --- Vorschau = Vollzug ---------------------------------------------------------------------------


def test_die_vorschau_nennt_dasselbe_wie_der_import(client, tmp_path):
    """A preview that calculates differently from the execution is worse than none — that also
    applies
    to the messages: a missing image is easier to find before the move than after."""
    setup_collection(client, "vault")
    _isolate_attachments(client, tmp_path)
    vault = tmp_path / "vault"
    for relative, content in {
        "Andere.md": "x\n",
        "frei.png": PNG,
        "Start.md": "![[Andere]] ![[fehlt.png]]\n",
    }.items():
        _write(vault, relative, content)

    vorschau = asyncio.run(preview_import("vault", str(vault)))
    report = asyncio.run(import_vault("vault", str(vault)))
    for key in ("skipped", "not_imported", "notices"):
        assert vorschau[key] == report[key], key
    assert report["skipped"] == ["Start.md: fehlt.png"]
    assert report["not_imported"] == ["frei.png: von keiner Notiz eingebunden"]
    assert report["notices"] == ["Start.md: ![[Andere]] als Verweis übernommen"]
