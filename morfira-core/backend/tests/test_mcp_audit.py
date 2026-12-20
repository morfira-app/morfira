"""Every access via MCP is in the log (MCP opening, phase 2).

The MCP path was the only route out of the platform that left no trace: the
`AuditTrailMiddleware` filters on `/api/v1/admin`, `/mcp` lay outside. A foreign access
could retrieve setups without anyone being able to say afterwards who fetched what — and that
is the first question in an emergency (Art. 5(2) GDPR).

These tests record three promises: the call is logged, the **data** is not,
and the exception list stays small."""

from app.api.routes.mcp_server import _UNAUDITED_METHODS
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

AUDIT = "/api/v1/admin/audit"

#: The tests' bootstrap key (`X-API-Key`) carries the scope `api`; `_apply` turns that into
#: the principal name that the trail records as `mcp:<name>`.
ACTOR = "mcp:api"


def _enable(client) -> None:
    res = client.put(
        "/api/v1/admin/settings/mcp_server_enabled",
        headers=ADMIN_HEADERS,
        json={"value": "true"},
    )
    assert res.status_code == 200, res.text


def _rpc(client, method: str, params=None, req_id: int = 1):
    return client.post(
        "/mcp",
        headers=API_HEADERS,
        json={"jsonrpc": "2.0", "id": req_id, "method": method, "params": params or {}},
    )


def _mcp_entries(client) -> list[dict]:
    response = client.get(AUDIT, headers=ADMIN_HEADERS)
    assert response.status_code == 200, response.text
    return [e for e in response.json() if str(e["route"]).startswith("/mcp")]


def _call_faq(client, question: str = "Hallo") -> None:
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    _enable(client)
    _rpc(client, "tools/call", {"name": "faq", "arguments": {"input": question}})


def test_a_tool_call_lands_in_the_trail(client):
    _call_faq(client)
    entry = next(e for e in _mcp_entries(client) if e["route"] == "/mcp/faq")
    assert entry["actor"] == ACTOR
    assert entry["status_code"] == 200
    assert entry["detail"]["method"] == "tools/call"


def test_the_trail_holds_metrics_not_the_data(client):
    """A log that records question and answer is a second copy of the stock
    with weaker protection — and it ends up in every backup."""
    _call_faq(client, question="Wie lautet die Kontonummer von Anna Muster?")
    entry = next(e for e in _mcp_entries(client) if e["route"] == "/mcp/faq")

    assert "Anna Muster" not in str(entry)
    assert "Kontonummer" not in str(entry)
    # What is there instead: how much, how long, how expensive.
    assert set(entry["detail"]) >= {"ms", "chars", "tokens_in", "tokens_out"}
    assert entry["detail"]["chars"] > 0


def test_a_refused_call_is_recorded_too(client):
    """Unlike the administration trail: there a 4xx changed nothing and does not belong
    in it — with a foreign access the rejected attempt is the interesting row."""
    _enable(client)
    _rpc(client, "tools/call", {"name": "gibt-es-nicht", "arguments": {"input": "x"}})
    entry = next(e for e in _mcp_entries(client) if e["route"] == "/mcp/gibt-es-nicht")
    assert entry["status_code"] == 404
    assert entry["actor"] == ACTOR


def test_the_protocol_handshake_does_not_fill_the_trail(client):
    """`initialize` and `ping` fetch no data from the house."""
    _enable(client)
    _rpc(client, "initialize")
    _rpc(client, "ping")
    assert _mcp_entries(client) == []


def test_every_data_method_is_audited(client):
    """Guard for completeness: the exception list is an **exception** list.

    A future branch (`resources/read`, phase 5) is thereby logged automatically; whoever wants to
    exempt it has to register it here — and turns this test red."""
    assert _UNAUDITED_METHODS == frozenset({"initialize", "ping"})

    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    _enable(client)
    for method, params in (
        ("tools/list", None),
        ("tools/call", {"name": "faq", "arguments": {"input": "x"}}),
        ("nonsense", None),  # also the probing attempt of a foreign method
    ):
        _rpc(client, method, params)

    recorded = {e["detail"]["method"] for e in _mcp_entries(client)}
    assert recorded == {"tools/list", "tools/call", "nonsense"}


def test_an_admin_key_names_the_key_and_the_person(client):
    """**Apps ADR 0420.** An admin key appeared in the trail only as
    ``mcp:admin`` — without key name and without the human who used it. Now as in the
    administration: ``mcp:admin:<human>`` and the key under ``detail.key``."""
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    _enable(client)
    created = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "core-console", "scopes": ["admin"]},
    )
    assert created.status_code == 201, created.text
    client.post(
        "/mcp",
        headers={"X-Admin-Key": created.json()["key"], "X-End-User": "alice"},
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "faq", "arguments": {"input": "Hallo"}},
        },
    )
    entry = next(e for e in _mcp_entries(client) if e["route"] == "/mcp/faq")
    assert entry["actor"] == "mcp:admin:alice"
    assert entry["detail"]["key"] == "core-console"


def test_a_plain_key_cannot_claim_a_person(client):
    """Only `admin`/`act_as` may say for whom they act — an ordinary key stays what
    it is, even if it sends ``X-End-User`` along."""
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    _enable(client)
    client.post(
        "/mcp",
        headers={**API_HEADERS, "X-End-User": "mallory"},
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "faq", "arguments": {"input": "Hallo"}},
        },
    )
    entry = next(e for e in _mcp_entries(client) if e["route"] == "/mcp/faq")
    assert entry["actor"] == ACTOR
    assert "mallory" not in str(entry)
