"""MCP server endpoint: Core setups exposed as MCP tools over JSON-RPC (Streamable HTTP)."""

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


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


def test_disabled_by_default(client):
    res = client.post(
        "/mcp", headers=API_HEADERS, json={"jsonrpc": "2.0", "id": 1, "method": "initialize"}
    )
    assert res.status_code == 404


def test_requires_api_key(client):
    _enable(client)
    res = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
    assert res.status_code in (401, 403)


def test_initialize_reports_capabilities(client):
    _enable(client)
    body = _rpc(client, "initialize", {"protocolVersion": "2024-11-05"}).json()
    assert body["result"]["serverInfo"]["name"] == "Morfira Core"
    assert "tools" in body["result"]["capabilities"]


def test_tools_list_exposes_setups(client):
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    _enable(client)
    body = _rpc(client, "tools/list").json()
    tools = {t["name"]: t for t in body["result"]["tools"]}
    assert "faq" in tools
    assert tools["faq"]["inputSchema"]["required"] == ["input"]


def test_tools_call_runs_setup(client):
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    _enable(client)
    body = _rpc(client, "tools/call", {"name": "faq", "arguments": {"input": "Hallo"}}).json()
    result = body["result"]
    assert result["isError"] is False
    assert result["content"][0]["type"] == "text"
    assert result["content"][0]["text"]


def test_tools_call_unknown_setup_is_tool_error(client):
    _enable(client)
    body = _rpc(client, "tools/call", {"name": "nope", "arguments": {"input": "x"}}).json()
    assert body["result"]["isError"] is True


def test_unknown_method_is_jsonrpc_error(client):
    _enable(client)
    body = _rpc(client, "nonsense").json()
    assert body["error"]["code"] == -32601


def test_notification_gets_no_response(client):
    _enable(client)
    res = client.post(
        "/mcp", headers=API_HEADERS, json={"jsonrpc": "2.0", "method": "notifications/initialized"}
    )
    assert res.status_code == 202
