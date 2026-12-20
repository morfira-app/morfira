"""Knowledge via MCP: hits with sources, only what the access may read (ADR-053, MCP phase 3).

The phase is done when a foreign client gets hits with section-precise sources
**and** demonstrably not a document outside its groups. It is checked via the
real `/mcp` endpoint with real MCP keys — not bypassing the function.
"""

import json

from app.api.routes.mcp_server import _UNAUDITED_METHODS
from tests.conftest import ADMIN_HEADERS
from tests.test_acl import _upload
from tests.test_knowledge_api import setup_collection
from tests.test_mcp_audit import _enable, _mcp_entries
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

FRAGE = "thema vertraulich"


def _schluessel(client, name: str, gruppen: list[str]) -> dict[str, str]:
    response = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": name, "scopes": ["mcp"], "principal_groups": gruppen},
    )
    assert response.status_code == 201, response.text
    return {"X-API-Key": response.json()["key"]}


def _rpc(client, headers, method: str, params=None) -> dict:
    response = client.post(
        "/mcp",
        headers=headers,
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _werkzeug(client, headers, name: str, arguments: dict) -> dict:
    result = _rpc(client, headers, "tools/call", {"name": name, "arguments": arguments})["result"]
    assert result["isError"] is False, result
    return json.loads(result["content"][0]["text"])


def _bestand(client) -> None:
    setup_collection(client, "docs")
    _upload(client, "docs", "public.txt", "thema oeffentlich fuer alle")
    _upload(client, "docs", "secret.txt", "thema vertraulich nur hr", acl="hr")
    _enable(client)


def test_die_werkzeuge_stehen_in_der_liste_und_sind_lesend(client):
    _bestand(client)
    headers = _schluessel(client, "partner", [])
    tools = {t["name"]: t for t in _rpc(client, headers, "tools/list")["result"]["tools"]}
    for name in ("core_search_knowledge", "core_list_collections"):
        assert tools[name]["annotations"]["readOnlyHint"] is True
    assert tools["core_search_knowledge"]["inputSchema"]["required"] == ["query"]


def test_ein_zugang_ohne_gruppen_findet_nur_oeffentliches(client):
    """**The core.** The confidential document does not reach the foreign client."""
    _bestand(client)
    headers = _schluessel(client, "partner", [])
    treffer = _werkzeug(client, headers, "core_search_knowledge", {"query": FRAGE})["results"]
    texte = " ".join(t["text"] for t in treffer)
    assert "oeffentlich" in texte
    assert "vertraulich nur hr" not in texte


def test_ein_zugang_mit_gruppe_findet_auch_ihre_dokumente_samt_quelle(client):
    _bestand(client)
    headers = _schluessel(client, "personal", ["hr"])
    treffer = _werkzeug(client, headers, "core_search_knowledge", {"query": FRAGE})["results"]
    geheim = [t for t in treffer if "vertraulich nur hr" in t["text"]]
    assert geheim, treffer
    assert geheim[0]["collection"] == "docs"
    assert geheim[0]["title"] and geheim[0]["uri"]
    assert isinstance(geheim[0]["score"], float)


def test_der_katalog_zaehlt_nur_was_der_zugang_sieht(client):
    _bestand(client)
    ohne = _werkzeug(client, _schluessel(client, "partner", []), "core_list_collections", {})
    mit = _werkzeug(client, _schluessel(client, "personal", ["hr"]), "core_list_collections", {})
    assert ohne["collections"] == [{"name": "docs", "documents": 1}]
    assert mit["collections"] == [{"name": "docs", "documents": 2}]


def test_ein_unbekannter_bereich_ist_ein_fehler_des_werkzeugs(client):
    _bestand(client)
    headers = _schluessel(client, "partner", [])
    result = _rpc(
        client,
        headers,
        "tools/call",
        {"name": "core_search_knowledge", "arguments": {"query": "x", "collection": "gibtsnicht"}},
    )["result"]
    assert result["isError"] is True
    assert "COLLECTION_NOT_FOUND" in result["content"][0]["text"]


def test_eine_leere_frage_wird_abgewiesen(client):
    _bestand(client)
    result = _rpc(
        client,
        _schluessel(client, "partner", []),
        "tools/call",
        {"name": "core_search_knowledge", "arguments": {"query": "  "}},
    )["result"]
    assert result["isError"] is True


def test_das_protokoll_haelt_kennzahlen_nie_die_frage(client):
    _bestand(client)
    headers = _schluessel(client, "personal", ["hr"])
    _werkzeug(client, headers, "core_search_knowledge", {"query": FRAGE})
    eintraege = [e for e in _mcp_entries(client) if "core_search_knowledge" in json.dumps(e)]
    assert eintraege, _mcp_entries(client)
    text = json.dumps(eintraege)
    assert FRAGE not in text and "vertraulich" not in text
    assert "hits" in text
    assert "tools/call" not in _UNAUDITED_METHODS


def test_ein_gleichnamiges_setup_verdraengt_das_werkzeug_nicht(client):
    _bestand(client)
    setup_fake_model(client)
    create_setup(client, "core_search_knowledge", mode="passthrough")
    headers = _schluessel(client, "partner", [])
    namen = [t["name"] for t in _rpc(client, headers, "tools/list")["result"]["tools"]]
    assert namen.count("core_search_knowledge") == 1
    # And the call hits the tool, not the setup.
    assert "results" in _werkzeug(client, headers, "core_search_knowledge", {"query": FRAGE})
