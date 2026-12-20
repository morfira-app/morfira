"""ADR-105 — A catalog from a server on behalf does not taint: a reading tool with
`_meta["morfira/katalog"]` brings no data, only texts from the administrators. Its result leaves
the run clean — but only on Morfira's server on behalf."""

import pytest

from tests import fake_llm, fake_mcp
from tests.conftest import ADMIN_HEADERS
from tests.test_assistent_im_auftrag import _ableiten, _lauf, im_auftrag  # noqa: F401
from tests.test_tool_calling import setup_mcp_server

KATALOG = "mcp_morfira_katalog_tool"
VORLAGE = "mcp_morfira_propose_tool"


@pytest.fixture
def mit_katalog(monkeypatch):
    monkeypatch.setattr(fake_mcp, "mit_katalog", True)
    monkeypatch.setattr(fake_mcp, "mit_vorlage", True)


def _sauber(client, name: str) -> bool:
    tools = client.get("/api/v1/admin/tools", headers=ADMIN_HEADERS).json()
    eintrag = next(t for t in tools if t["name"] == name)
    return bool(eintrag.get("clean_result"))


def test_das_kennzeichen_steht_in_meta():
    from types import SimpleNamespace

    import mcp_connectors as plugin

    assert plugin._katalog_hint(SimpleNamespace(meta={"morfira/katalog": True})) is True
    assert plugin._katalog_hint(SimpleNamespace(meta={"morfira/vorlage": True})) is False


def test_nur_beim_server_im_auftrag_sauber(
    client,
    mit_katalog,
    im_auftrag,  # noqa: F811
):
    assert _sauber(client, KATALOG) is True
    setup_mcp_server(client)
    assert _sauber(client, "mcp_fake-server_katalog_tool") is False


def test_nach_dem_katalog_bleibt_der_lauf_sauber(
    client,
    mit_katalog,
    im_auftrag,  # noqa: F811
):
    _ableiten(client)
    fake_llm.plan_tool_calls([(KATALOG, {})], [(VORLAGE, {"text": "mahnen"})])
    res = _lauf(client, frage="Leg die Mahnung vor.")
    assert res.status_code == 200, res.text
    vorlage = next(a for a in im_auftrag if a["tool"] == "propose_tool")
    assert "X-Morfira-Befleckt" not in vorlage["headers"]


def test_die_bestaetigung_einer_vorlage_befleckt_nicht(
    client,
    mit_katalog,
    im_auftrag,  # noqa: F811
):
    """Addendum H12: If a run proposes twice, the second proposal is not “more tainted”
    than the first — otherwise the shared approval (Apps ADR 0569) would cover only the first."""
    assert _sauber(client, VORLAGE) is True
    _ableiten(client)
    fake_llm.plan_tool_calls([(VORLAGE, {"text": "eins"})], [(VORLAGE, {"text": "zwei"})])
    res = _lauf(client, frage="Leg beide vor.")
    assert res.status_code == 200, res.text
    vorlagen = [a for a in im_auftrag if a["tool"] == "propose_tool"]
    assert len(vorlagen) == 2
    assert all("X-Morfira-Befleckt" not in v["headers"] for v in vorlagen)


def test_die_bestaetigung_eines_fremden_servers_befleckt_weiter(
    client,
    mit_katalog,
    im_auftrag,  # noqa: F811
):
    setup_mcp_server(client)
    assert _sauber(client, "mcp_fake-server_propose_tool") is False


def test_ein_gewoehnliches_lesendes_werkzeug_befleckt_weiter(
    client,
    mit_katalog,
    im_auftrag,  # noqa: F811
):
    _ableiten(client)
    fake_llm.plan_tool_calls(
        [("mcp_morfira_echo_tool", {"text": "lies"})], [(VORLAGE, {"text": "mahnen"})]
    )
    res = _lauf(client, frage="Leg die Mahnung vor.")
    assert res.status_code == 200, res.text
    vorlage = next(a for a in im_auftrag if a["tool"] == "propose_tool")
    assert vorlage["headers"]["X-Morfira-Befleckt"] == "werkzeug:mcp_morfira_echo_tool"
