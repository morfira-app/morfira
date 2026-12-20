"""ADR-071: the Core reports costs, every booking carries origin and identifier, Morfira picks up
the
Core's own runs.

Promised:

* ``usage.cost`` + ``currency`` in the gateway's response — model, setup (the setup's model,
  ADR-039), agent setup (from ``agent_runs``), stream (in the last chunk); without a price **no**
  field;
* every booking carries ``source`` and ``request_id`` — per route: Morfira (header), ordinary
  key, administration, MCP access, heartbeat, internal call;
* ``GET /v1/morfira/usage`` only for ``act_as``/``admin``, returns only bookings without origin
  ``apps`` and is idempotent via the marker.
"""

import json

import pytest

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

CHAT_URL = "/v1/chat/completions"
USAGE_URL = "/v1/morfira/usage"
APPS = {"X-Morfira-Usage": "apps"}

#: 7 tokens in, 5 out (fake_llm) at €1.00 / €2.00 per 1k tokens.
KOSTEN = 7 / 1000 * 1.0 + 5 / 1000 * 2.0


@pytest.fixture(autouse=True)
def sofort_abholbar(monkeypatch):
    """In the test every booking can be picked up immediately (in operation only after
    `SETTLE_SECONDS`)."""
    from app.autonomy import usage

    monkeypatch.setattr(usage, "SETTLE_SECONDS", 0)


def _preis(client, name: str = "test-model") -> None:
    setup_fake_model(client, name=name, cost_per_1k_in=1.0, cost_per_1k_out=2.0)


def _chat(client, model: str = "test-model", headers: dict | None = None, **extra) -> dict:
    response = client.post(
        CHAT_URL,
        headers={**API_HEADERS, **(headers or {})},
        json={"model": model, "messages": [{"role": "user", "content": "Hallo"}], **extra},
    )
    assert response.status_code == 200, response.text
    return dict(response.json())


def _apps_schluessel(client) -> dict[str, str]:
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "morfira-apps", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return {"X-API-Key": key}


def _buchungen(client) -> list[dict]:
    """All booking rows of the three places with origin and identifier."""
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import AgentRun, ChatHistory, CouncilRun

    async def lesen():
        async with get_session_factory()() as session:
            out: list[dict] = []
            for row in (await session.execute(select(ChatHistory))).scalars():
                if row.tokens_in is None and row.tokens_out is None:
                    continue
                out.append(
                    {
                        "table": "chat_history",
                        "source": row.source,
                        "request_id": row.request_id,
                        "counted": row.usage_logged_in is None,
                    }
                )
            for row in (await session.execute(select(AgentRun))).scalars():
                out.append(
                    {"table": "agent_runs", "source": row.source, "request_id": row.request_id}
                )
            for row in (await session.execute(select(CouncilRun))).scalars():
                out.append(
                    {"table": "council_runs", "source": row.source, "request_id": row.request_id}
                )
            return out

    return list(client.portal.call(lesen))


# ── usage.cost ───────────────────────────────────────────────────────────────────────────────


def test_modell_mit_preis_meldet_kosten_in_euro(client):
    _preis(client)
    usage = _chat(client)["usage"]
    assert usage["cost"] == pytest.approx(KOSTEN)
    assert usage["currency"] == "EUR"
    assert usage["prompt_tokens"] == 7 and usage["completion_tokens"] == 5


def test_ohne_preis_fehlt_das_feld_statt_null(client):
    setup_fake_model(client)
    usage = _chat(client)["usage"]
    assert "cost" not in usage and "currency" not in usage
    assert usage == {"prompt_tokens": 7, "completion_tokens": 5, "total_tokens": 12}


def test_setup_traegt_den_preis_seines_modells(client):
    _preis(client)
    create_setup(client, "faq", mode="passthrough")
    usage = _chat(client, model="faq")["usage"]
    assert usage["cost"] == pytest.approx(KOSTEN)
    assert usage["currency"] == "EUR"


def test_agenten_setup_rechnet_aus_dem_lauf(client):
    """An agent setup books in `agent_runs` (ADR-039) — the cost comes from there, not from
    the conversation row, which the budget does not count."""
    _preis(client)
    create_agent(client, "helfer")
    create_setup(client, "hilfe", mode="agent", model=None, root_agent="helfer")
    usage = _chat(client, model="hilfe", session_id="s1")["usage"]
    assert usage["cost"] == pytest.approx(
        usage["prompt_tokens"] / 1000 * 1.0 + usage["completion_tokens"] / 1000 * 2.0
    )


def _strom(client, model: str) -> dict:
    usage: dict = {}
    with client.stream(
        "POST",
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": model, "messages": [{"role": "user", "content": "x"}], "stream": True},
    ) as response:
        assert response.status_code == 200
        for line in response.iter_lines():
            if line.startswith("data: ") and line[6:] != "[DONE]":
                event = json.loads(line[6:])
                if event.get("usage"):
                    usage = event["usage"]
    return usage


def test_strom_traegt_die_kosten_im_letzten_chunk(client):
    _preis(client)
    create_setup(client, "faq", mode="passthrough")
    for model in ("test-model", "faq"):
        usage = _strom(client, model)
        assert usage["cost"] == pytest.approx(KOSTEN), model
        assert usage["currency"] == "EUR"


def test_strom_ohne_preis_ohne_feld(client):
    setup_fake_model(client)
    assert "cost" not in _strom(client, "test-model")


# ── Origin and identifier per route ───────────────────────────────────────────────────────────


def test_morfira_gewoehnlicher_schluessel_und_verwaltung(client):
    _preis(client)
    _chat(client, headers={**APPS, "X-Request-Id": "req-apps-1"})
    _chat(client, headers={"X-Request-Id": "req-api-1"})
    response = client.post(
        CHAT_URL,
        headers={**ADMIN_HEADERS},
        json={"model": "test-model", "messages": [{"role": "user", "content": "x"}]},
    )
    assert response.status_code == 200
    _chat(client)  # without an identifier: the Core generates one

    zeilen = _buchungen(client)
    assert [(z["source"], z["request_id"]) for z in zeilen[:2]] == [
        ("apps", "req-apps-1"),
        ("api", "req-api-1"),
    ]
    assert zeilen[2]["source"] == "admin"
    assert zeilen[3]["source"] == "api"
    assert zeilen[3]["request_id"] and len(zeilen[3]["request_id"]) == 32


def test_ein_mcp_zugang_bleibt_mcp_auch_mit_der_kopfzeile(client):
    _preis(client)
    create_setup(client, "faq", mode="passthrough")
    client.put(
        "/api/v1/admin/settings/mcp_server_enabled", headers=ADMIN_HEADERS, json={"value": "true"}
    )
    response = client.post(
        "/mcp",
        headers={**API_HEADERS, **APPS},
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "faq", "arguments": {"input": "Hallo"}},
        },
    )
    assert response.status_code == 200
    assert {z["source"] for z in _buchungen(client)} == {"mcp:api"}


def test_heartbeat_bucht_als_heartbeat(client):
    _preis(client)
    create_agent(client, "fleissig", playbook_md="Erstelle täglich den Statusbericht.")
    response = client.post("/api/v1/admin/heartbeat/fleissig/run", headers=ADMIN_HEADERS)
    assert response.status_code == 200
    laeufe = [z for z in _buchungen(client) if z["table"] == "agent_runs"]
    assert laeufe and {z["source"] for z in laeufe} == {"heartbeat"}
    assert all(z["request_id"] for z in laeufe)


def test_interner_aufruf_nennt_seine_herkunft(client):
    from app.llm.booking import complete_booked
    from app.pluginkernel.contracts import ChatMessage

    _preis(client)
    client.portal.call(
        complete_booked, "optimizer", "test-model", [ChatMessage(role="user", content="x")]
    )
    (zeile,) = _buchungen(client)
    assert zeile["source"] == "internal:optimizer"
    assert zeile["request_id"]


def test_agenten_setup_aus_morfira_traegt_die_herkunft_in_den_lauf(client):
    _preis(client)
    create_agent(client, "helfer")
    create_setup(client, "hilfe", mode="agent", model=None, root_agent="helfer")
    _chat(client, model="hilfe", headers={**APPS, "X-Request-Id": "req-7"}, session_id="s7")
    zeilen = _buchungen(client)
    assert {(z["table"], z["source"], z["request_id"]) for z in zeilen} == {
        ("agent_runs", "apps", "req-7"),
        ("chat_history", "apps", "req-7"),
    }


# ── Pickup by Morfira ──────────────────────────────────────────────────────────────────────────


def test_abholung_nur_fuer_morfira_und_verwaltung(client):
    assert client.get(USAGE_URL, headers=API_HEADERS).status_code == 403
    assert client.get(USAGE_URL, headers=_apps_schluessel(client)).status_code == 200
    assert client.get(USAGE_URL, headers=ADMIN_HEADERS).status_code == 200


def test_abholung_liefert_nur_eigene_laeufe_und_ist_idempotent(client):
    """A call Apps → Core and a heartbeat in the Core: Morfira counts the first itself and picks up
    only the second — together exactly two calls, none twice."""
    _preis(client)
    create_agent(client, "fleissig", playbook_md="Erstelle täglich den Statusbericht.")
    morfira = _apps_schluessel(client)
    _chat(client, headers={**morfira, **APPS, "X-Request-Id": "aus-apps"})
    client.post("/api/v1/admin/heartbeat/fleissig/run", headers=ADMIN_HEADERS)

    erste = client.get(USAGE_URL, headers=morfira).json()
    assert erste["currency"] == "EUR"
    quellen = {b["source"] for b in erste["bookings"]}
    assert "apps" not in quellen and "heartbeat" in quellen
    assert all(b["request_id"] != "aus-apps" for b in erste["bookings"])
    lauf = next(b for b in erste["bookings"] if b["type"] == "agent")
    assert lauf["name"] == "fleissig" and lauf["model"] == "test-model"
    assert lauf["cost"] == pytest.approx(
        lauf["tokens_in"] / 1000 * 1.0 + lauf["tokens_out"] / 1000 * 2.0
    )

    # The same marker delivers the same; the new marker delivers nothing more.
    assert client.get(USAGE_URL, headers=morfira).json()["bookings"] == erste["bookings"]
    zweite = client.get(USAGE_URL, params={"after": erste["next"]}, headers=morfira).json()
    assert zweite["bookings"] == [] and zweite["next"] == erste["next"]
    assert zweite["more"] is False


def test_abholung_in_seiten_ohne_luecke_und_ohne_doppel(client):
    _preis(client)
    for i in range(5):
        _chat(client, headers={"X-Request-Id": f"r{i}"})
    gesehen: list[str] = []
    marke = None
    for _ in range(10):
        params = {"limit": 2, **({"after": marke} if marke else {})}
        seite = client.get(USAGE_URL, params=params, headers=ADMIN_HEADERS).json()
        gesehen += [b["request_id"] for b in seite["bookings"]]
        marke = seite["next"]
        if not seite["more"]:
            break
    assert sorted(gesehen) == [f"r{i}" for i in range(5)]


def test_unfertige_buchungen_warten(client, monkeypatch):
    from app.autonomy import usage

    monkeypatch.setattr(usage, "SETTLE_SECONDS", 3600)
    _preis(client)
    _chat(client)
    assert client.get(USAGE_URL, headers=ADMIN_HEADERS).json()["bookings"] == []


def test_kaputte_marke_ist_ein_400(client):
    response = client.get(USAGE_URL, params={"after": "gestern"}, headers=ADMIN_HEADERS)
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_MARKER"


def test_kosten_der_uebersicht_nennen_die_waehrung(client):
    body = client.get("/api/v1/admin/cost", headers=ADMIN_HEADERS).json()
    assert body["currency"] == "EUR"
