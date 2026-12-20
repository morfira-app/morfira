"""Aliases as reference target and tags in the text — for every note (Core ADR-076).

Before this, exactly one reference remained open
in a test vault: `[[KS]]`, the alias of the note "Kundenservice". And `#projekt` in the text was no
longer a tag after the move. Both apply **system-wide**: whoever keeps writing after the move
expects
the same as before in Obsidian.

Every claim has a **control test**. A resolution that bends every open reference somewhere,
or a detection that takes every `#`, would also satisfy the respective first half.
"""

import asyncio

from app.knowledge.notes import inline_tags, note_aliases, note_tags
from app.knowledge.notes_vault import import_vault
from tests.conftest import API_HEADERS
from tests.test_knowledge_api import setup_collection
from tests.test_notes_vault import _isolate_attachments

NOTES = "/api/v1/notes"


def _create(client, title: str, body: str = "Inhalt") -> dict:
    res = client.post(
        NOTES, headers=API_HEADERS, json={"collection": "docs", "title": title, "body_md": body}
    )
    assert res.status_code == 201, res.text
    return res.json()


def _put(client, note_id: str, **change) -> dict:
    res = client.put(f"{NOTES}/{note_id}", headers=API_HEADERS, json=change)
    assert res.status_code == 200, res.text
    return res.json()


def _get(client, note_id: str) -> dict:
    return client.get(f"{NOTES}/{note_id}", headers=API_HEADERS).json()


def _target(client, note_id: str, title: str) -> str | None:
    """Where the reference `[[title]]` of the note points (identifier or None = open)."""
    links = {link["title"]: link["to_id"] for link in _get(client, note_id)["outlinks"]}
    return links[title]


def _gaps(client) -> list[str]:
    report = client.get(f"{NOTES}/gardening?collection=docs", headers=API_HEADERS).json()
    return [f["detail"]["missing_title"] for f in report["findings"] if f["kind"] == "gap"]


KUNDENSERVICE = "---\naliases: [KS, Support]\n---\nWie wir Kunden helfen.\n"


# --- Tags in the text (pure) -------------------------------------------------------------------


def test_schlagworte_im_text_werden_gelesen_auch_verschachtelt():
    text = "Besprechung #projekt mit #kunde/meier.\n#idee am Zeilenanfang, (#klammer) nicht.\n"
    assert inline_tags(text) == ["projekt", "kunde/meier", "idee"]


def test_was_nur_aussieht_wie_ein_schlagwort_ist_keines():
    """Control test: headings, anchors in addresses and references, numbers, color values, code and
    a
    `#` in the middle of a word. Without these rules every note with a heading would be tagged."""
    text = (
        "# Überschrift\n## Kapitel 2\n"
        "Siehe https://beispiel.de/seite#anker und [Text](#anker) und [[Notiz#Kapitel]].\n"
        "Punkt #3, Jahr #2026, Farbe #fff und #1C2541 und #e5e7ebcc.\n"
        "Kein\\#schlagwort, Mitte#imwort, `#im_code`.\n"
        "```\n#auch_im_block\n```\n"
    )
    assert inline_tags(text) == []


def test_frontmatter_und_text_werden_vereinigt_gross_klein_ist_eins():
    body = "---\ntags: [Projekt, intern]\n---\nText #projekt und #idee und #Idee.\n"
    assert note_tags(body) == ["Projekt", "intern", "idee"]


def test_aliase_aus_liste_text_und_einzahl_der_eigene_titel_faellt_weg():
    assert note_aliases("---\naliases: [KS, Support]\n---\n", "Kundenservice") == ["KS", "Support"]
    assert note_aliases("---\naliases: KS, Support\n---\n", "Kundenservice") == ["KS", "Support"]
    assert note_aliases("---\nalias: KS\n---\n", "Kundenservice") == ["KS"]
    # Control test: the own title is no second name, without frontmatter there is none.
    assert note_aliases("---\naliases: [Kundenservice]\n---\n", "Kundenservice") == []
    assert note_aliases("aliases: [KS]\n", "Kundenservice") == []


# --- Aliases as reference target ----------------------------------------------------------------


def test_ein_offener_verweis_schliesst_sich_wenn_der_alias_entsteht(client):
    """The case from phase 1: `[[KS]]` is there first, the note with the alias comes afterwards."""
    setup_collection(client)
    start = _create(client, "Start", "Fragen an [[KS]].")
    assert _target(client, start["id"], "KS") is None
    assert _gaps(client) == ["KS"]

    ks = _create(client, "Kundenservice", KUNDENSERVICE)
    assert _target(client, start["id"], "KS") == ks["id"]
    assert [b["title"] for b in _get(client, ks["id"])["backlinks"]] == ["Start"]
    assert _gaps(client) == []
    graph = client.get(f"{NOTES}/graph?collection=docs", headers=API_HEADERS).json()
    assert {"from": start["id"], "to": ks["id"]} in graph["edges"]


def test_ein_verweis_auf_einen_vorhandenen_alias_trifft_sofort(client):
    setup_collection(client)
    ks = _create(client, "Kundenservice", KUNDENSERVICE)
    start = _create(client, "Start", "Fragen an [[Support|den Support]].")
    assert _target(client, start["id"], "Support") == ks["id"]
    # Control test: a name that nobody carries stays open — the resolution does not guess.
    other = _create(client, "Andere", "Siehe [[Vertrieb]].")
    assert _target(client, other["id"], "Vertrieb") is None


def test_der_titel_gewinnt_gegen_den_alias(client):
    """An alias is no identity: if a note comes about that is called exactly that, it pulls the
    reference to itself."""
    setup_collection(client)
    ks = _create(client, "Kundenservice", KUNDENSERVICE)
    start = _create(client, "Start", "Fragen an [[KS]].")
    assert _target(client, start["id"], "KS") == ks["id"]

    eigene = _create(client, "KS", "Die Abkürzung hat jetzt eine eigene Notiz.")
    assert _target(client, start["id"], "KS") == eigene["id"]
    assert _get(client, ks["id"])["backlinks"] == []


def test_ein_entfernter_alias_gibt_seinen_verweis_frei(client):
    setup_collection(client)
    ks = _create(client, "Kundenservice", KUNDENSERVICE)
    start = _create(client, "Start", "Fragen an [[KS]] und [[Support]].")

    _put(client, ks["id"], body_md="---\naliases: [Support]\n---\nWie wir Kunden helfen.\n")
    assert _target(client, start["id"], "KS") is None
    assert _gaps(client) == ["KS"]
    # Control test: the remaining alias keeps its reference.
    assert _target(client, start["id"], "Support") == ks["id"]


def test_ein_spaeter_ergaenzter_alias_greift_auch(client):
    setup_collection(client)
    start = _create(client, "Start", "Fragen an [[KS]].")
    ks = _create(client, "Kundenservice", "Noch ohne Alias.")
    assert _target(client, start["id"], "KS") is None

    _put(client, ks["id"], body_md=KUNDENSERVICE)
    assert _target(client, start["id"], "KS") == ks["id"]


def test_umbenennen_laesst_den_alias_stehen_und_biegt_den_titel_um(client):
    """Renaming rewrites only `[[Alt]]`. `[[KS]]` stays character for character and
    still hits — and the title reference still finds its source, although the aliases are
    resolved anew on saving (the order in `_update_links`)."""
    setup_collection(client)
    ks = _create(client, "Alt", KUNDENSERVICE)
    start = _create(client, "Start", "Siehe [[Alt]] und [[KS]].")

    _put(client, ks["id"], title="Neu")
    body = _get(client, start["id"])["body_md"]
    assert body == "Siehe [[Neu]] und [[KS]]."
    assert _target(client, start["id"], "Neu") == ks["id"]
    assert _target(client, start["id"], "KS") == ks["id"]


def test_zwei_traeger_desselben_alias_feste_reihenfolge(client):
    """Ambiguous, but never random: the first by title. If it drops out, the next takes over."""
    setup_collection(client)
    zeta = _create(client, "Zeta", "---\naliases: [X]\n---\nz\n")
    anton = _create(client, "Anton", "---\naliases: [X]\n---\na\n")
    start = _create(client, "Start", "Siehe [[X]].")
    assert _target(client, start["id"], "X") == anton["id"]

    _put(client, anton["id"], body_md="a ohne Alias\n")
    assert _target(client, start["id"], "X") == zeta["id"]


def test_liste_und_einzelansicht_nennen_die_aliase(client):
    setup_collection(client)
    ks = _create(client, "Kundenservice", KUNDENSERVICE)
    assert _get(client, ks["id"])["aliases"] == ["KS", "Support"]
    rows = client.get(f"{NOTES}?collection=docs", headers=API_HEADERS).json()
    assert next(r for r in rows if r["title"] == "Kundenservice")["aliases"] == ["KS", "Support"]
    # Control test: the alias also stays a property, as before (nothing disappears).
    assert _get(client, ks["id"])["properties"]["aliases"] == ["KS", "Support"]


# --- Tags in the text, end to end ---------------------------------------------------------------


def test_schlagworte_im_text_sind_filterbar(client):
    setup_collection(client)
    _create(client, "Mit", "Besprechung zum #projekt/alpha.")
    _create(client, "Ohne", "Besprechung ohne Schlagwort, nur # Rauten-Text.")
    rows = client.get(f"{NOTES}?collection=docs&tag=projekt/alpha", headers=API_HEADERS).json()
    assert [r["title"] for r in rows] == ["Mit"]
    assert rows[0]["tags"] == ["projekt/alpha"]


def test_auch_angehaengter_text_bringt_sein_schlagwort_mit(client):
    """Quick capture appends without interpreting the text itself. The tag arrives nonetheless,
    because every write path runs through `_process_note` — it is derived there."""
    setup_collection(client)
    res = client.post(
        f"{NOTES}/capture", headers=API_HEADERS, json={"collection": "docs", "text": "Neu #einfall"}
    )
    assert res.status_code == 201, res.text
    assert "einfall" in res.json()["tags"]


def test_ein_entferntes_schlagwort_verschwindet(client):
    setup_collection(client)
    note = _create(client, "Notiz", "Mit #alt.")
    assert _put(client, note["id"], body_md="Jetzt ohne.")["tags"] == []


# --- Import ------------------------------------------------------------------------------------


def test_das_vault_aus_phase_1_kommt_ohne_offenen_verweis_an(client, tmp_path):
    """The measurement: after phase 1 only `[[KS]]` remained open."""
    setup_collection(client, "vault")
    _isolate_attachments(client, tmp_path)
    vault = tmp_path / "vault"
    vault.mkdir()
    (vault / "Kundenservice.md").write_text(KUNDENSERVICE, encoding="utf-8")
    (vault / "Start.md").write_text("Fragen an [[KS]] #wichtig\n", encoding="utf-8")
    asyncio.run(import_vault("vault", str(vault)))

    rows = {
        r["title"]: r for r in client.get(f"{NOTES}?collection=vault", headers=API_HEADERS).json()
    }
    start = _get(client, rows["Start"]["id"])
    assert start["body_md"] == "Fragen an [[KS]] #wichtig\n"  # the text stays as it was
    assert start["outlinks"] == [{"title": "KS", "to_id": rows["Kundenservice"]["id"]}]
    assert start["tags"] == ["wichtig"]
