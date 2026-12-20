"""Cost budget per MCP access (MCP opening, phase 2; extends ADR-013).

These tests close two gaps. First: an MCP call **booked its consumption nowhere** —
unlike every call via the gateway, `tools/call` called no `persist_exchange`, so the
consumption was invisible to every budget and a cost limit via MCP could not be enforced. Second:
all foreign accesses shared the house's quota; a single project with a
loop in its code could have shut down operation, and nobody could have said which."""

from app.autonomy.budgets import SCOPE_MCP_CLIENT
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

BUDGETS_URL = "/api/v1/admin/budgets"

#: Principal of the tests' bootstrap key — the name under which the access books.
ACCESS = "api"


def _enable(client) -> None:
    res = client.put(
        "/api/v1/admin/settings/mcp_server_enabled",
        headers=ADMIN_HEADERS,
        json={"value": "true"},
    )
    assert res.status_code == 200, res.text


def _call(client, name: str = "faq", question: str = "Hallo") -> dict:
    response = client.post(
        "/mcp",
        headers=API_HEADERS,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": name, "arguments": {"input": question}},
        },
    )
    return dict(response.json()["result"])


def _prepare(client) -> None:
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    _enable(client)


def _budget(client, **overrides) -> dict:
    body = {
        "scope_type": SCOPE_MCP_CLIENT,
        "scope_ref": ACCESS,
        "limit_tokens": 1,
        "enforce": True,
        **overrides,
    }
    response = client.post(BUDGETS_URL, headers=ADMIN_HEADERS, json=body)
    assert response.status_code == 201, response.text
    return dict(response.json())


def _status(client, budget_id: str) -> dict:
    listing = client.get(BUDGETS_URL, headers=ADMIN_HEADERS).json()
    return next(b for b in listing if b["id"] == budget_id)


def test_usage_is_booked_for_the_access(client):
    """Before this phase an MCP call booked nothing at all — every budget saw 0."""
    _prepare(client)
    budget = _budget(client, limit_tokens=1000, enforce=False)

    assert _status(client, budget["id"])["used_tokens"] == 0
    _call(client)
    assert _status(client, budget["id"])["used_tokens"] > 0


def test_an_exhausted_access_budget_blocks_the_next_call(client):
    _prepare(client)
    budget = _budget(client)

    first = _call(client)
    assert first["isError"] is False  # the quota was still free at the start

    assert _status(client, budget["id"])["state"] == "exhausted"
    blocked = _call(client)
    assert blocked["isError"] is True
    assert "exhausted" in blocked["content"][0]["text"]


def test_the_refusal_is_recorded_as_such(client):
    """The rejected call appears in the trail with its own outcome — over MCP even
    the refusal is an HTTP 200, a trail full of 200s does not answer the question."""
    _prepare(client)
    _budget(client)
    _call(client)
    _call(client)

    trail = client.get("/api/v1/admin/audit", headers=ADMIN_HEADERS).json()
    codes = [e["status_code"] for e in trail if e["route"] == "/mcp/faq"]
    assert 429 in codes


def test_another_accesss_budget_does_not_block(client):
    """One access must not fail on another's quota — that was the whole point."""
    _prepare(client)
    _budget(client, scope_ref="fremdes-projekt")

    _call(client)
    assert _call(client)["isError"] is False


def test_an_mcp_budget_does_not_block_an_agent_run(client):
    """Regression protection for the coverage check: the selection read “everything except the
    budget
    of a foreign agent" — with a third scope, an MCP access's budget would have
    blocked agent runs that are none of its business."""
    _prepare(client)
    create_agent(client, "spender")
    create_setup(client, "spender-setup", mode="agent", model=None, root_agent="spender")
    budget = _budget(client)

    _call(client)
    assert _status(client, budget["id"])["state"] == "exhausted"

    run = client.post("/api/v1/x/spender-setup", headers=API_HEADERS, json={"question": "hi"})
    assert run.status_code == 200, run.text


def test_the_global_budget_still_covers_mcp(client):
    """The own scope comes **next to** the house budget, not in its place."""
    _prepare(client)
    client.post(
        BUDGETS_URL,
        headers=ADMIN_HEADERS,
        json={"scope_type": "global", "limit_tokens": 1, "enforce": True},
    )

    _call(client)
    blocked = _call(client)
    assert blocked["isError"] is True
    assert "global" in blocked["content"][0]["text"]


def test_cost_is_priced_by_model_name(client):
    """Booking happens under the **model name**, not the setup slug.

    Pricing looks up `llm_models.name`; a slug finds nothing there and would yield a
    cost budget that always measures €0 — that is, one that never takes effect."""
    model = setup_fake_model(client)
    patched = client.put(
        f"/api/v1/admin/models/{model['id']}",
        headers=ADMIN_HEADERS,
        json={"cost_per_1k_in": 1.0, "cost_per_1k_out": 1.0},
    )
    assert patched.status_code == 200, patched.text
    create_setup(client, "faq", mode="passthrough")
    _enable(client)
    budget = _budget(client, limit_cost=100.0, limit_tokens=None, enforce=False)

    _call(client)
    assert _status(client, budget["id"])["used_cost"] > 0


def test_admin_api_knows_the_new_scope(client):
    created = client.post(
        BUDGETS_URL,
        headers=ADMIN_HEADERS,
        json={
            "scope_type": SCOPE_MCP_CLIENT,
            "scope_ref": "partner-projekt",
            "limit_cost": 5.0,
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["scope_ref"] == "partner-projekt"

    # Without a reference it would be a second global budget that would never be found as such.
    without_ref = client.post(
        BUDGETS_URL,
        headers=ADMIN_HEADERS,
        json={"scope_type": SCOPE_MCP_CLIENT, "limit_cost": 5.0},
    )
    assert without_ref.status_code == 422
