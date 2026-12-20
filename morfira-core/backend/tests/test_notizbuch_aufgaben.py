"""Tasks in Knowledge (ADR-068): open `- [ ]` across all visible notes, tick off selectively."""

import pytest

from app.knowledge.note_tasks import tasks_in, toggle_line
from tests.test_note_proposals import NOTES, _as, _note, _setup

TEXT = (
    "# Dach Meier\n\n- [ ] Ziegel bestellen\n- [x] Gerüst steht\n\n"
    "```\n- [ ] im Code\n```\n1. [ ] Rechnung schreiben\n"
)


def test_aufgaben_aus_dem_text_ohne_code():
    assert tasks_in(TEXT) == [
        {"line": 2, "text": "Ziegel bestellen", "done": False},
        {"line": 3, "text": "Gerüst steht", "done": True},
        {"line": 8, "text": "Rechnung schreiben", "done": False},
    ]


def test_abhaken_aendert_genau_ein_zeichen_und_nur_die_gezeigte_zeile():
    neu = toggle_line(TEXT, 2, "Ziegel bestellen", True)
    assert neu == TEXT.replace("- [ ] Ziegel bestellen", "- [x] Ziegel bestellen")
    assert toggle_line(neu, 2, "Ziegel bestellen", False) == TEXT
    with pytest.raises(ValueError):
        toggle_line(TEXT, 2, "Etwas anderes", True)
    with pytest.raises(ValueError):
        toggle_line(TEXT, 99, "Ziegel bestellen", True)


def test_uebersicht_zeigt_offene_aus_sichtbaren_notizen(client):
    alice, _, key = _setup(client)
    bob = _as(key, "bob")
    meier = _note(client, alice, title="Dach Meier", body=TEXT)
    client.put(f"{NOTES}/{meier['id']}", headers=alice, json={"folder": "Kunden"})
    _note(client, bob, title="Bobs Liste", body="- [ ] Geheim\n", visibility="private")
    _note(client, alice, title="Anderswo", body="- [ ] Draußen\n")

    alle = client.get(f"{NOTES}/tasks?collection=docs", headers=alice).json()
    assert [(t["title"], t["text"]) for t in alle] == [
        ("Anderswo", "Draußen"),
        ("Dach Meier", "Ziegel bestellen"),
        ("Dach Meier", "Rechnung schreiben"),
    ]
    im_ordner = client.get(f"{NOTES}/tasks?collection=docs&folder=Kunden", headers=alice).json()
    assert {t["text"] for t in im_ordner} == {"Ziegel bestellen", "Rechnung schreiben"}


def test_abhaken_speichert_mit_fassung_und_schuetzt_vor_geaendertem_text(client):
    alice, _, _ = _setup(client)
    meier = _note(client, alice, title="Dach Meier", body=TEXT)
    vorher = client.get(f"{NOTES}/{meier['id']}", headers=alice).json()["version"]
    res = client.post(
        f"{NOTES}/{meier['id']}/tasks/toggle",
        headers=alice,
        json={"line": 2, "text": "Ziegel bestellen", "done": True},
    )
    assert res.status_code == 200, res.text
    nach = client.get(f"{NOTES}/{meier['id']}", headers=alice).json()
    assert "- [x] Ziegel bestellen" in nach["body_md"]
    assert nach["version"] == vorher + 1
    offen = client.get(f"{NOTES}/tasks?collection=docs", headers=alice).json()
    assert [t["text"] for t in offen] == ["Rechnung schreiben"]

    veraltet = client.post(
        f"{NOTES}/{meier['id']}/tasks/toggle",
        headers=alice,
        json={"line": 2, "text": "Ziegel bestellen (alt)", "done": True},
    )
    assert veraltet.status_code == 409
    assert veraltet.json()["code"] == "TASK_CHANGED"


def test_fremde_private_aufgabe_ist_nicht_abzuhaken(client):
    alice, _, key = _setup(client)
    bob = _as(key, "bob")
    geheim = _note(client, bob, title="Bobs Liste", body="- [ ] Geheim\n", visibility="private")
    res = client.post(
        f"{NOTES}/{geheim['id']}/tasks/toggle",
        headers=alice,
        json={"line": 0, "text": "Geheim", "done": True},
    )
    assert res.status_code == 404
