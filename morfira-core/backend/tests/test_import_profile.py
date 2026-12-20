"""Import profiles: Notion and Logseq onto the vault form (Core ADR-082).

The exports are reconstructed the way the tools
write them. Every rule with a counter-check — a profile that takes every identifier from every name,
or
one that takes every line with a colon for a property, would be worse than none.
"""

import pathlib

from app.knowledge.import_profiles import detect, normalize
from app.knowledge.notes import parse_frontmatter
from tests.test_note_import import _imported, _notes, _zip, env  # noqa: F401 — Fixture

NOTES = "/api/v1/notes"

H1 = "0123456789abcdef0123456789abcdef"
H2 = "fedcba9876543210fedcba9876543210"
H3 = "aaaabbbbccccddddeeeeffff00001111"
H4 = "ffff222233334444555566667777aaaa"
PNG = b"\x89PNG\r\n\x1a\nfake"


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


NOTION = {
    f"Wiki {H1}.md": (
        f"# Wiki\n\nSiehe [Projekt Alpha](Projekte%20{H2}/Projekt%20Alpha%20{H3}.md) "
        f"und ![Plan](Wiki%20{H1}/plan.png) und [extern](https://example.org/a%20{H1}).\n"
    ),
    f"Wiki {H1}/plan.png": PNG,
    f"Projekte {H2}.md": "# Projekte\n",
    f"Projekte {H2}.csv": 'Name,Status,Tags\nProjekt Alpha,offen,"kunde, dach"\n',
    f"Projekte {H2}_all.csv": 'Name,Status,Tags\nProjekt Alpha,offen,"kunde, dach"\n',
    f"Projekte {H2}/Projekt Alpha {H3}.md": (
        "# Projekt Alpha\n\nStatus: offen\nTags: kunde, dach\nHinweis: keine Spalte\n\n"
        "Ziel: fertig werden.\n"
    ),
    f"Projekte {H2}/Projekt Alpha {H4}.md": "# Projekt Alpha\n\nEin zweites mit gleichem Namen.\n",
}


def test_notion_wird_erkannt_logseq_auch_ein_vault_bleibt_ein_vault(tmp_path):
    notion, logseq, vault = tmp_path / "n", tmp_path / "l", tmp_path / "v"
    _schreibe(notion, NOTION)
    _schreibe(logseq, {"pages/A.md": "- a", "journals/2026_01_01.md": "- b"})
    _schreibe(vault, {"A.md": "a", f"Notiz {H1}.md": "eine mit Kennung", "B.md": "b"})
    assert detect(notion) == "notion"
    assert detect(logseq) == "logseq"
    assert detect(vault) == "obsidian"  # one identifier out of three does not make Notion


def test_notion_kennungen_fallen_links_ziehen_mit_spalten_werden_eigenschaften(tmp_path):
    _schreibe(tmp_path, NOTION)
    out = normalize(tmp_path, "notion")
    assert out.profile == "notion"
    assert _liste(tmp_path) == [
        "Projekte.md",
        f"Projekte/Projekt Alpha {H4[:4]}.md",  # same name: four characters of the identifier stay
        "Projekte/Projekt Alpha.md",
        "Wiki.md",
        "Wiki/plan.png",
    ]
    wiki = (tmp_path / "Wiki.md").read_text()
    assert "[Projekt Alpha](Projekte/Projekt%20Alpha.md)" in wiki
    assert "![Plan](Wiki/plan.png)" in wiki
    assert f"https://example.org/a%20{H1}" in wiki  # Gegenprobe: externe Adressen bleiben

    meta, content = parse_frontmatter((tmp_path / "Projekte/Projekt Alpha.md").read_text())
    assert meta == {"Status": "offen", "tags": ["kunde", "dach"]}
    # Counter-check: “Hinweis:” is no column of the database and stays.
    assert content == "# Projekt Alpha\n\nHinweis: keine Spalte\n\nZiel: fertig werden.\n"
    assert any("Projekte" in n and "1 Einträge" in n for n in out.notices)


LOGSEQ = {
    "logseq/config.edn": "{}",
    "logseq/bak/pages/Alt.md": "- Sicherungskopie",
    "pages/Projekte___Alpha.md": (
        "title:: Projekte/Alpha\n"
        "alias:: [[PA]], Alpha-Projekt\n"
        "tags:: [[kunde]], dach\n"
        "status:: offen\n"
        "\n"
        "- # Ziel\n"
        "- Text mit ((6571f0e2-0000-4000-8000-000000000000)) und {{embed [[Notiz]]}}\n"
        "  id:: 6571f0e2-0000-4000-8000-000000000000\n"
        "- Am [[Nov 22nd, 2026]] besprochen\n"
        "\tstatus:: bleibt, weil Block-Eigenschaft\n"
    ),
    "pages/Notiz.md": "- Inhalt ![bild](../assets/bild.png)\n",
    "journals/2026_11_22.md": "- Treffen zu [[Projekte/Alpha]]\n",
    "assets/bild.png": PNG,
}


def test_logseq_seiten_tagesseiten_namensraeume_und_eigenschaften(tmp_path):
    _schreibe(tmp_path, LOGSEQ)
    out = normalize(tmp_path)
    assert out.profile == "logseq"
    assert _liste(tmp_path) == [
        "Journal/2026-11-22.md",
        "Notiz.md",
        "Projekte/Alpha.md",
        "assets/bild.png",
    ]
    meta, content = parse_frontmatter((tmp_path / "Projekte/Alpha.md").read_text())
    assert meta == {
        "title": "Alpha",
        "aliases": ["PA", "Alpha-Projekt"],
        "tags": ["kunde", "dach"],
        "status": "offen",
    }
    assert content.startswith("# Ziel\n")
    assert "{{embed" not in content and "[[Notiz]]" in content
    assert "id::" not in content
    assert "[[2026-11-22]]" in content
    assert "\tstatus:: bleibt" in content  # counter-check: only page properties become the header
    assert "![bild](assets/bild.png)" in (tmp_path / "Notiz.md").read_text()
    assert any("1 Block-Verweise" in n for n in out.notices)
    assert any("logseq/" in n for n in out.notices)


def test_ein_vault_bleibt_unberuehrt(tmp_path):
    files = {"A.md": "Siehe [B](B.md)", f"B {H1}.md": "b"}
    _schreibe(tmp_path, files)
    out = normalize(tmp_path, "obsidian")
    assert out.notices == []
    assert _liste(tmp_path) == sorted(files)


# --- Via the API ---------------------------------------------------------------------------------


def test_ein_logseq_graph_kommt_ueber_den_import_an(env):  # noqa: F811
    client, anna, _, _ = env
    data = _zip({f"graph/{k}": v for k, v in LOGSEQ.items()})
    run = _imported(client, anna, data, name="Graph")
    assert run["status"] == "done", run
    assert run["profile"] == "auto"
    assert run["report"]["profile"] == "logseq"
    notes = _notes(client, anna)
    assert set(notes) == {"Alpha", "Notiz", "2026-11-22"}
    alpha = client.get(f"{NOTES}/{notes['Alpha']['id']}", headers=anna).json()
    assert alpha["folder"] == "Import/Graph/Projekte"
    assert alpha["aliases"] == ["PA", "Alpha-Projekt"]
    tag = client.get(f"{NOTES}/{notes['2026-11-22']['id']}", headers=anna).json()
    assert tag["outlinks"] == [{"title": "Projekte/Alpha", "to_id": alpha["id"]}] or tag[
        "outlinks"
    ] == [{"title": "Alpha", "to_id": alpha["id"]}]


def test_ein_notion_export_kommt_mit_eigenschaften_und_verweisen_an(env):  # noqa: F811
    client, anna, _, _ = env
    run = _imported(client, anna, _zip({f"Export/{k}": v for k, v in NOTION.items()}), name="N")
    assert run["report"]["profile"] == "notion"
    notes = _notes(client, anna)
    alpha = client.get(f"{NOTES}/{notes['Projekt Alpha']['id']}", headers=anna).json()
    assert alpha["properties"]["Status"] == "offen"
    assert alpha["tags"] == ["kunde", "dach"]
    wiki = client.get(f"{NOTES}/{notes['Wiki']['id']}", headers=anna).json()
    assert {"title": "Projekt Alpha", "to_id": alpha["id"]} in wiki["outlinks"]
    files = client.get(f"{NOTES}/{notes['Wiki']['id']}/attachments", headers=anna).json()
    assert [f["filename"] for f in files] == ["plan.png"]
