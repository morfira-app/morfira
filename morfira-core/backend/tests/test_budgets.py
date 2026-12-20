"""Daily cost/token budgets: CRUD, status, enforcement, alerting (ADR-013)."""

from tests import fake_notify
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup
from tests.test_tool_calling import register_plugin

BUDGETS_URL = "/api/v1/admin/budgets"


def test_budget_crud_and_validation(client):
    ok = client.post(BUDGETS_URL, headers=ADMIN_HEADERS, json={"limit_cost": 5.0})
    assert ok.status_code == 201, ok.text

    no_ref = client.post(BUDGETS_URL, headers=ADMIN_HEADERS, json={"scope_type": "agent"})
    assert no_ref.status_code == 422

    no_limit = client.post(BUDGETS_URL, headers=ADMIN_HEADERS, json={"scope_type": "global"})
    assert no_limit.status_code == 422

    listing = client.get(BUDGETS_URL, headers=ADMIN_HEADERS).json()
    assert listing[0]["state"] == "ok"
    assert "used_cost" in listing[0]

    budget_id = ok.json()["id"]
    updated = client.put(f"{BUDGETS_URL}/{budget_id}", headers=ADMIN_HEADERS, json={"warn_pct": 50})
    assert updated.json()["warn_pct"] == 50
    assert client.delete(f"{BUDGETS_URL}/{budget_id}", headers=ADMIN_HEADERS).status_code == 204


def _run_agent(client, slug: str) -> int:
    response = client.post(f"/api/v1/x/{slug}", headers=API_HEADERS, json={"question": "hi"})
    return response.status_code


def test_budget_status_and_enforcement(client):
    setup_fake_model(client)
    create_agent(client, "spender")
    create_setup(client, "spender-setup", mode="agent", model=None, root_agent="spender")
    client.post(
        BUDGETS_URL,
        headers=ADMIN_HEADERS,
        json={"scope_type": "agent", "scope_ref": "spender", "limit_tokens": 5, "enforce": True},
    )

    assert _run_agent(client, "spender-setup") == 200  # first run accrues > 5 tokens

    budget = client.get(BUDGETS_URL, headers=ADMIN_HEADERS).json()[0]
    assert budget["state"] == "exhausted"
    assert budget["used_tokens"] >= 5

    assert _run_agent(client, "spender-setup") == 429  # now blocked


def test_budget_alert_emits_event(client):
    setup_fake_model(client)
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": "alle", "plugin": "fake-notifier", "events": ["*"]},
    )
    client.post(BUDGETS_URL, headers=ADMIN_HEADERS, json={"limit_tokens": 5})

    create_agent(client, "melder")
    create_setup(client, "melder-setup", mode="agent", model=None, root_agent="melder")
    fake_notify.reset()
    _run_agent(client, "melder-setup")

    assert any(event == "budget.exhausted" for event, _, _ in fake_notify.notified)


def test_budget_alert_debounced_per_day(client):
    setup_fake_model(client)
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": "alle", "plugin": "fake-notifier", "events": ["*"]},
    )
    client.post(BUDGETS_URL, headers=ADMIN_HEADERS, json={"limit_tokens": 5})
    create_agent(client, "wiederholer")
    create_setup(client, "wdh-setup", mode="agent", model=None, root_agent="wiederholer")

    fake_notify.reset()
    _run_agent(client, "wdh-setup")
    _run_agent(client, "wdh-setup")
    exhausted = [e for e, _, _ in fake_notify.notified if e == "budget.exhausted"]
    assert len(exhausted) == 1  # second run must not re-alert the same state
