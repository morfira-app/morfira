"""ADR-104 — The assistant proposes: a tool that only creates a proposal needs no second approval
in the Core — but only on Morfira's server on behalf. Every call on behalf carries the person's
wording and the taint from the run."""

import base64
from types import SimpleNamespace

import pytest

from app.db.seed_data import (
    ASSISTANT_ERINNERN,
    ASSISTANT_HANDELN,
    ASSISTANT_PROFILE,
    ASSISTANT_RUECKFRAGE,
    ASSISTANT_VORGANG,
)
from tests import fake_llm, fake_mcp
from tests.conftest import ADMIN_HEADERS
from tests.test_agenten_bruecke import _bridge
from tests.test_assistent_im_auftrag import ECHO, B, _ableiten, _lauf, im_auftrag  # noqa: F401
from tests.test_tool_calling import setup_mcp_server

VORLAGE = "mcp_morfira_propose_tool"


@pytest.fixture
def mit_vorlage(monkeypatch):
    monkeypatch.setattr(fake_mcp, "mit_vorlage", True)


def _kategorie(client, name: str) -> str:
    tools = client.get("/api/v1/admin/tools", headers=ADMIN_HEADERS).json()
    return next(t for t in tools if t["name"] == name)["category"]


def test_das_kennzeichen_steht_in_meta():
    import mcp_connectors as plugin

    ja = SimpleNamespace(meta={"morfira/vorlage": True})
    assert plugin._vorlage_hint(ja) is True
    for nein in (SimpleNamespace(meta=None), SimpleNamespace(meta={"morfira/vorlage": "ja"})):
        assert plugin._vorlage_hint(nein) is False


def test_vorlage_werkzeug_ist_nur_beim_server_im_auftrag_intern(
    client,
    mit_vorlage,
    im_auftrag,  # noqa: F811
):
    # The server on behalf (Morfira) — the Core believes its marker.
    assert _kategorie(client, VORLAGE) == "internal_write"
    # An ordinary server with the same marker: still subject to approval.
    setup_mcp_server(client)
    assert _kategorie(client, "mcp_fake-server_propose_tool") == "external_write"


def test_der_assistent_legt_ohne_core_freigabe_vor_mit_wortlaut_und_befleckung(
    client,
    mit_vorlage,
    im_auftrag,  # noqa: F811
):
    _ableiten(client)
    fake_llm.plan_tool_calls([(ECHO, {"text": "lies"})], [(VORLAGE, {"text": "mahnen"})])
    frage = "Leg bitte für RE-2026-0098 die zweite Mahnung an."
    res = _lauf(client, frage=frage)
    assert res.status_code == 200, res.text
    assert client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json() == []
    vorlage = next(a for a in im_auftrag if a["tool"] == "propose_tool")
    kopf = vorlage["headers"]
    assert kopf["X-End-User"] == "anna"
    assert base64.urlsafe_b64decode(kopf["X-Morfira-Auftrag"]).decode() == frage
    assert kopf["X-Morfira-Befleckt"] == "werkzeug:mcp_morfira_echo_tool"
    assert kopf["X-Morfira-Run"]
    # The first call came before any foreign text — without taint.
    erster = next(a for a in im_auftrag if a["tool"] == "echo_tool")
    assert "X-Morfira-Befleckt" not in erster["headers"]


def test_die_werkzeuge_lassen_sich_ohne_neues_token_neu_einlesen(
    client,
    im_auftrag,  # noqa: F811
    monkeypatch,
):
    h = _bridge(client, "root")
    assert client.post(f"{B}/on-behalf-server/morfira/discover", headers=h).json()["tools"] == [
        "mcp_morfira_echo_tool",
        "mcp_morfira_write_tool",
    ]
    monkeypatch.setattr(fake_mcp, "mit_vorlage", True)
    neu = client.post(f"{B}/on-behalf-server/morfira/discover", headers=h)
    assert neu.status_code == 200, neu.text
    assert VORLAGE in neu.json()["tools"]
    assert client.post(f"{B}/on-behalf-server/gibtsnicht/discover", headers=h).status_code == 404


def _migration(datei: str):
    from importlib.util import module_from_spec, spec_from_file_location
    from pathlib import Path

    pfad = Path(__file__).parents[1] / "alembic" / "versions" / datei
    spec = spec_from_file_location(datei.removesuffix(".py"), pfad)
    assert spec and spec.loader
    m = module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


#: Since AP9 the shipped profile is English; migration 0077 swaps the unchanged German one. The
#: sentences of 0070–0076 therefore have to stand in the German text that 0077 replaces — otherwise
#: an instance that took those migrations would keep its German profile.
DEUTSCH = _migration("0077_modelltexte_englisch.py").ASSISTANT_PROFILE_DE


def test_das_profil_sagt_vorlegen_und_die_migration_tauscht_genau_diesen_satz():
    assert ASSISTANT_HANDELN in ASSISTANT_PROFILE and "apps_propose_action" in ASSISTANT_HANDELN
    m = _migration("0071_assistent_legt_vor.py")
    assert m.NEU in DEUTSCH and m.ALT not in DEUTSCH


def test_das_profil_nennt_erinnerungen_und_routinen_und_die_migration_setzt_genau_diesen_satz():
    """Addendum ADR-104 (phase 5): Without that sentence a model would sooner refuse “remind me …”
    than
    take `apps_create_reminder` — the profile only said “You change nothing yourself”."""
    assert f"{ASSISTANT_HANDELN}\n{ASSISTANT_ERINNERN}" in ASSISTANT_PROFILE
    assert "apps_create_reminder" in ASSISTANT_ERINNERN
    assert "apps_propose_routine" in ASSISTANT_ERINNERN
    m = _migration("0074_assistent_erinnert.py")
    assert f"{m.HANDELN}\n{m.ERINNERN}" in DEUTSCH


def test_das_profil_sagt_wie_aus_einer_notiz_ein_vorgang_wird_und_die_migration_setzt_ihn():
    """Addendum ADR-104 (I12, E37): The “Als Vorgang” button of the bar needs the route in the
    profile —
    find, propose a creating action, appointment as a reminder, invent nothing."""
    assert f"{ASSISTANT_ERINNERN}\n{ASSISTANT_VORGANG}" in ASSISTANT_PROFILE
    satz = " ".join(ASSISTANT_VORGANG.split())
    for wort in ("apps_list_actions", "apps_propose_action", "reminder", "Do not invent"):
        assert wort in satz
    m = _migration("0075_assistent_vorgang.py")
    assert f"{m.ERINNERN}\n{m.VORGANG}" in DEUTSCH


def test_das_profil_nennt_rueckfrage_und_bedingte_wiedervorlage_und_die_migration_setzt_sie():
    """Addendum ADR-104 (I15/I16): apps_ask_choice and nurWenn are in the profile."""
    assert f"{ASSISTANT_VORGANG}\n{ASSISTANT_RUECKFRAGE}" in ASSISTANT_PROFILE
    satz = " ".join(ASSISTANT_RUECKFRAGE.split())
    for wort in ("apps_ask_choice", "nurWenn", "instead of guessing"):
        assert wort in satz
    m = _migration("0076_assistent_rueckfrage.py")
    assert f"{m.VORGANG}\n{m.RUECKFRAGE}" in DEUTSCH
