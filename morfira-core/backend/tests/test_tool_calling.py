"""Phase 6 acceptance: tool_calling setups with knowledge_search + MCP,
degradation on MCP outage, external_write seam, execution logging."""

from sqlalchemy import select

from tests import fake_ext_tool, fake_llm, fake_mcp
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection, upload_text
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


def register_plugin(client, name, type_, module, entrypoint):
    response = client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={"name": name, "type": type_, "module_path": module, "entrypoint": entrypoint},
    )
    assert response.status_code == 201, response.text
    return response.json()


def setup_mcp_server(client, name="fake-server"):
    register_plugin(client, "mcp_fake", "mcp_connector", "tests.fake_mcp", "FakeMcpConnector")
    response = client.post(
        "/api/v1/admin/mcp-servers",
        headers=ADMIN_HEADERS,
        json={"name": name, "transport": "fake"},
    )
    assert response.status_code == 201, response.text
    server = response.json()
    discovery = client.post(
        f"/api/v1/admin/mcp-servers/{server['id']}/discover", headers=ADMIN_HEADERS
    )
    assert discovery.status_code == 200, discovery.text
    return server, discovery.json()


def test_mcp_discovery_populates_catalog(client):
    _, discovery = setup_mcp_server(client)
    assert discovery["discovered"] == 2
    assert discovery["tools"] == ["mcp_fake-server_echo_tool", "mcp_fake-server_write_tool"]
    tools = client.get("/api/v1/admin/tools", headers=ADMIN_HEADERS).json()
    names = {tool["name"] for tool in tools}
    assert "mcp_fake-server_echo_tool" in names
    assert "knowledge_search" in names  # synced from plugin catalog


def test_tool_setup_with_knowledge_and_mcp(client):
    setup_collection(client, "docs")
    setup_fake_model(client)
    upload_text(client, "docs", "alpha.txt", "aaa abba accb: das Alpha-Dokument")
    setup_mcp_server(client)
    create_setup(
        client,
        "toolbot",
        mode="tool_calling",
        prompts=[{"type": "system", "content": "Nutze deine Tools."}],
        tools=[{"tool": "knowledge_search", "config_override": {"collection": "docs"}}],
        mcp_servers=["fake-server"],
    )

    # 1) LLM uses knowledge_search, then answers from the tool result.
    fake_llm.plan_tool_calls([("knowledge_search", {"query": "aaa abba"})])
    response = client.post(
        "/api/v1/x/toolbot", headers=API_HEADERS, json={"question": "Was steht im Alpha-Doc?"}
    )
    assert response.status_code == 200
    body = response.json()
    assert "Alpha-Dokument" in body["answer"]
    assert body["tool_calls"][0]["tool"] == "knowledge_search"
    assert body["tool_calls"][0]["error"] is False
    assert set(fake_llm.received["tools"]) == {
        "knowledge_search",
        "mcp_fake-server_echo_tool",
        "mcp_fake-server_write_tool",
    }

    # 2) LLM uses the MCP tool.
    fake_llm.plan_tool_calls([("mcp_fake-server_echo_tool", {"text": "hallo"})])
    response = client.post(
        "/api/v1/x/toolbot", headers=API_HEADERS, json={"question": "Echo bitte"}
    )
    assert "mcp echo: hallo" in response.json()["answer"]


def test_mcp_outage_degrades_gracefully(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_setup(client, "mcpbot", mode="tool_calling", mcp_servers=["fake-server"])

    fake_mcp.fail = True
    fake_llm.plan_tool_calls([("mcp_fake-server_echo_tool", {"text": "x"})])
    response = client.post("/api/v1/x/mcpbot", headers=API_HEADERS, json={"question": "Echo?"})
    assert response.status_code == 200
    body = response.json()
    assert body["tool_calls"][0]["error"] is True
    assert "not available" in body["answer"]  # LLM answers from the error tool result


def test_external_write_creates_approval_request(client):
    # Since Phase 8 the ApprovalGateway replaces the stub: external writes
    # create a pending approval instead of executing.
    setup_fake_model(client)
    register_plugin(client, "send_rocket", "tool", "tests.fake_ext_tool", "FakeExternalTool")
    create_setup(client, "extbot", mode="tool_calling", tools=[{"tool": "send_rocket"}])
    fake_llm.plan_tool_calls([("send_rocket", {})])
    response = client.post("/api/v1/x/extbot", headers=API_HEADERS, json={"question": "los"})
    body = response.json()
    assert body["tool_calls"][0]["error"] is False
    assert "requires human approval" in body["answer"]
    assert fake_ext_tool.executed is False  # not executed without approval
    approvals = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
    assert any(a["action_type"] == "send_rocket" for a in approvals)


def test_unknown_tool_call_handled(client):
    setup_fake_model(client)
    create_setup(client, "confused", mode="tool_calling", tools=[])
    fake_llm.plan_tool_calls([("does_not_exist", {})])
    # No tools bound → fake provider gets no tools and answers directly.
    response = client.post("/api/v1/x/confused", headers=API_HEADERS, json={"question": "hi"})
    assert response.status_code == 200
    assert response.json()["answer"].startswith("echo:")


def test_tool_executions_are_logged(make_client):
    def add_inspect(app):
        @app.get("/_test/tool-executions")
        async def rows():
            from app.db.database import get_session_factory
            from app.db.models import ToolExecution

            async with get_session_factory()() as session:
                entries = (await session.execute(select(ToolExecution))).scalars().all()
            return [
                {"tool": e.tool_name, "status": e.status, "setup": e.setup_slug} for e in entries
            ]

    client = make_client(add_inspect)
    setup_collection(client, "docs")
    setup_fake_model(client)
    upload_text(client, "docs", "a.txt", "aaa inhalt")
    create_setup(
        client,
        "logged",
        mode="tool_calling",
        tools=[{"tool": "knowledge_search", "config_override": {"collection": "docs"}}],
    )
    fake_llm.plan_tool_calls([("knowledge_search", {"query": "aaa"})])
    client.post("/api/v1/x/logged", headers=API_HEADERS, json={"question": "?"})
    executions = client.get("/_test/tool-executions").json()
    entry = next(e for e in executions if e["tool"] == "knowledge_search")
    assert entry["status"] == "ok"
    assert entry["setup"] == "logged"


def test_openai_endpoint_with_tool_setup(client):
    setup_collection(client, "docs")
    setup_fake_model(client)
    upload_text(client, "docs", "a.txt", "aaa wichtiger inhalt")
    create_setup(
        client,
        "openai-tools",
        mode="tool_calling",
        tools=[{"tool": "knowledge_search", "config_override": {"collection": "docs"}}],
    )
    fake_llm.plan_tool_calls([("knowledge_search", {"query": "aaa"})])
    response = client.post(
        "/v1/chat/completions",
        headers=API_HEADERS,
        json={"model": "openai-tools", "messages": [{"role": "user", "content": "?"}]},
    )
    assert response.status_code == 200
    body = response.json()
    assert "wichtiger inhalt" in body["choices"][0]["message"]["content"]
    assert body["tool_calls"][0]["tool"] == "knowledge_search"
    assert body["usage"]["total_tokens"] > 0


def test_email_draft_internal_write_allowed(client):
    setup_fake_model(client)
    create_setup(client, "mailer", mode="tool_calling", tools=[{"tool": "email_draft"}])
    fake_llm.plan_tool_calls([("email_draft", {"to": "a@b.de", "subject": "Hi", "body": "Text"})])
    response = client.post("/api/v1/x/mailer", headers=API_HEADERS, json={"question": "mail"})
    body = response.json()
    assert body["tool_calls"][0]["error"] is False
    assert "not sent" in body["answer"]


def test_an_mcp_tool_without_a_read_declaration_needs_approval(client):
    """**Audit S-07.** The approval requirement hung on the `category` from the plugin spec —
    MCP tools have none and bypassed it completely. An MCP server could therefore offer a
    writing tool that an agent executes without approval; in the suite's own bundle
    Apps offers `apps_create_record` via MCP.

    Fail-closed: without an explicit `readOnlyHint` a tool counts as writing."""
    setup_fake_model(client)
    setup_mcp_server(client)
    create_setup(client, "writebot", mode="tool_calling", mcp_servers=["fake-server"])

    fake_llm.plan_tool_calls([("mcp_fake-server_write_tool", {"text": "egal"})])
    response = client.post(
        "/api/v1/x/writebot", headers=API_HEADERS, json={"question": "Schreib was"}
    )
    assert response.status_code == 200
    answer = response.json()["answer"]
    assert "requires human approval" in answer
    assert "mcp write: ausgeführt" not in answer, "das Werkzeug darf nicht gelaufen sein"

    pending = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
    assert any("mcp_fake-server_write_tool" in str(item.values()) for item in pending), pending


def _approve_pending_mcp_write(client, slug: str) -> dict:
    """Lets an agent request the writing MCP tool and approves the request."""
    setup_fake_model(client)
    server, _ = setup_mcp_server(client)
    create_setup(client, slug, mode="tool_calling", mcp_servers=["fake-server"])
    fake_llm.plan_tool_calls([("mcp_fake-server_write_tool", {"text": "egal"})])
    client.post(f"/api/v1/x/{slug}", headers=API_HEADERS, json={"question": "Schreib was"})
    pending = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
    approval = next(a for a in pending if a["action_type"] == "mcp_fake-server_write_tool")
    decided = client.post(f"/api/v1/approvals/{approval['id']}/approve", headers=ADMIN_HEADERS)
    assert decided.json()["status"] == "approved"
    return {"server": server, "approval": approval}


def test_an_approved_mcp_write_is_executed_by_the_dispatcher(client):
    """The approval from S-07 was created, but the dispatcher
    only knew plugin tools: a human approved, and the action ended as `failed` with
    "not found in catalog". An approval that is never executed is no approval."""
    approval = _approve_pending_mcp_write(client, "writebot-b1")["approval"]

    summary = client.post("/api/v1/approvals/dispatch", headers=ADMIN_HEADERS).json()
    assert summary["executed"] == 1, summary

    executed = client.get("/api/v1/approvals?status=executed", headers=ADMIN_HEADERS).json()
    row = next(a for a in executed if a["id"] == approval["id"])
    assert row["result"] == "mcp write: ausgeführt"


def test_an_approved_mcp_write_does_not_run_once_its_server_is_off(client):
    """Hours can pass between approval and execution. Whoever has switched the server off
    in the meantime has decided that nothing happens there anymore — the approval does not
    override that."""
    setup = _approve_pending_mcp_write(client, "writebot-b1-off")
    off = client.put(
        f"/api/v1/admin/mcp-servers/{setup['server']['id']}",
        headers=ADMIN_HEADERS,
        json={"active": False},
    )
    assert off.status_code == 200, off.text

    summary = client.post("/api/v1/approvals/dispatch", headers=ADMIN_HEADERS).json()
    assert summary == {"executed": 0, "failed": 1, "skipped": 0}

    failed = client.get("/api/v1/approvals?status=failed", headers=ADMIN_HEADERS).json()
    row = next(a for a in failed if a["id"] == setup["approval"]["id"])
    assert "inactive" in row["result"]
    assert "ausgeführt" not in row["result"]


def test_a_declared_read_tool_still_runs_without_approval(client):
    """Otherwise every read query would sit in the approval mailbox — and the approval would become
    a formality
    that people click away."""
    setup_fake_model(client)
    setup_mcp_server(client)
    create_setup(client, "readbot", mode="tool_calling", mcp_servers=["fake-server"])

    fake_llm.plan_tool_calls([("mcp_fake-server_echo_tool", {"text": "hallo"})])
    response = client.post("/api/v1/x/readbot", headers=API_HEADERS, json={"question": "Echo"})
    assert "mcp echo: hallo" in response.json()["answer"]
