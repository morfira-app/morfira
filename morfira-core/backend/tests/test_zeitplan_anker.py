"""ADR-115 — a schedule counts from when it was switched on.

The scheduler took a schedule that never ran as overdue: "Mondays at 07:00", switched on on a
Thursday, ran that Thursday — for real. The same for a schedule resumed after weeks of pause. Now
the moment of arming is the anchor, and the first cycle comes at the next slot after it."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.autonomy import heartbeat as hb
from app.db.database import get_session_factory
from app.db.models import Agent
from tests.conftest import ADMIN_HEADERS
from tests.test_agents import AGENTS_URL, _act_as_key, create_agent
from tests.test_openai_gateway import setup_fake_model

B = "/v1/morfira"
WEEKLY = "0 7 * * 1"


def _row(client, name: str) -> dict:
    async def read() -> dict:
        async with get_session_factory()() as session:
            agent = (await session.execute(select(Agent).where(Agent.name == name))).scalar_one()
            return {"since": agent.heartbeat_since, "last": agent.last_heartbeat_at, "id": agent.id}

    return client.portal.call(read)


def _set_times(client, name: str, *, since: datetime | None, last: datetime | None) -> None:
    async def write() -> None:
        async with get_session_factory()() as session:
            agent = (await session.execute(select(Agent).where(Agent.name == name))).scalar_one()
            agent.heartbeat_since = since
            agent.last_heartbeat_at = last
            await session.commit()

    client.portal.call(write)


def _patch(client, name: str, **changes) -> None:
    agent_id = _row(client, name)["id"]
    response = client.put(f"{AGENTS_URL}/{agent_id}", headers=ADMIN_HEADERS, json=changes)
    assert response.status_code == 200, response.text


def _due(client, monkeypatch) -> list[str]:
    started: list[str] = []

    async def fake_cycle(name: str) -> dict:
        started.append(name)
        return {"agent": name}

    monkeypatch.setattr(hb, "run_heartbeat_cycle", fake_cycle)
    client.portal.call(hb.heartbeat_tick)
    return started


def _next_run(client, name: str) -> datetime | None:
    headers = {**_act_as_key(client), "X-End-User": "anna"}
    agents = client.get(f"{B}/agents", headers=headers).json()["agents"]
    value = {a["name"]: a for a in agents}[name]["next_run_at"]
    return datetime.fromisoformat(value) if value else None


def test_the_anchor_is_the_later_of_last_cycle_and_switching_on():
    early = datetime(2026, 12, 1, 7, tzinfo=UTC)
    late = datetime(2026, 12, 10, 12, 30, tzinfo=UTC)
    assert hb.schedule_anchor(early, late) == late
    assert hb.schedule_anchor(late, early) == late
    assert hb.schedule_anchor(None, late) == late
    # A naive time from SQLite is read as UTC.
    assert hb.schedule_anchor(late.replace(tzinfo=None), None) == late
    assert hb.schedule_anchor(None, None) is None
    # Thursday 12:30 → Mondays at 07:00 is not due until Monday.
    assert hb._is_due(WEEKLY, late, late + timedelta(minutes=1)) is False
    assert hb._is_due(WEEKLY, late, datetime(2026, 12, 14, 7, tzinfo=UTC)) is True


def test_switched_on_at_creation_the_first_run_waits_for_the_slot(client, monkeypatch):
    setup_fake_model(client)
    create_agent(client, "woche", heartbeat_cron=WEEKLY, heartbeat_enabled=True, responsible="anna")
    since = _row(client, "woche")["since"]
    assert since is not None
    assert _due(client, monkeypatch) == []
    due = _next_run(client, "woche")
    assert due is not None and due > datetime.now(UTC)
    assert (due.weekday(), due.hour, due.minute) == (0, 7, 0)


def test_counter_check_without_an_anchor_it_ran_at_once(client, monkeypatch):
    """What B4 found: never ran, no anchor — due at the next tick."""
    setup_fake_model(client)
    create_agent(client, "woche", heartbeat_cron=WEEKLY, heartbeat_enabled=True, responsible="anna")
    _set_times(client, "woche", since=None, last=None)
    assert _due(client, monkeypatch) == ["woche"]


def test_switching_on_later_arms_it_then(client, monkeypatch):
    setup_fake_model(client)
    create_agent(client, "woche", heartbeat_cron=WEEKLY, responsible="anna")
    assert _row(client, "woche")["since"] is None  # off: nothing armed
    _patch(client, "woche", heartbeat_enabled=True)
    assert _row(client, "woche")["since"] is not None
    assert _due(client, monkeypatch) == []


def test_resuming_after_a_long_pause_does_not_catch_up(client, monkeypatch):
    setup_fake_model(client)
    create_agent(client, "woche", heartbeat_cron=WEEKLY, heartbeat_enabled=True, responsible="anna")
    month_ago = datetime.now(UTC) - timedelta(days=30)
    _set_times(client, "woche", since=month_ago, last=month_ago)
    assert _due(client, monkeypatch) == ["woche"], "overdue for weeks: due"
    _set_times(client, "woche", since=month_ago, last=month_ago)
    _patch(client, "woche", paused=True)
    _patch(client, "woche", paused=False)
    assert _due(client, monkeypatch) == []


def test_a_new_cron_counts_from_its_change_an_unrelated_edit_moves_nothing(client):
    setup_fake_model(client)
    create_agent(client, "woche", heartbeat_cron=WEEKLY, heartbeat_enabled=True, responsible="anna")
    past = datetime.now(UTC) - timedelta(days=3)
    _set_times(client, "woche", since=past, last=None)
    _patch(client, "woche", profile_md="Du mahnst.")
    assert _row(client, "woche")["since"].replace(tzinfo=UTC) == past
    _patch(client, "woche", heartbeat_cron="0 6 * * 1-5")
    assert _row(client, "woche")["since"].replace(tzinfo=UTC) > past


def test_the_bridge_arms_it_as_well(client, monkeypatch):
    """The path the Apps take — guided setup and overview (pause/resume)."""
    setup_fake_model(client)
    create_agent(client, "woche", heartbeat_cron=WEEKLY, responsible="anna", app_slug="dach")
    headers = {**_act_as_key(client), "X-End-User": "admin", "X-Morfira-Instance-Admin": "true"}
    response = client.put(f"{B}/agents/woche", headers=headers, json={"heartbeat_enabled": True})
    assert response.status_code == 200, response.text
    assert _row(client, "woche")["since"] is not None
    assert _due(client, monkeypatch) == []


def test_switching_off_leaves_the_anchor(client):
    setup_fake_model(client)
    create_agent(client, "woche", heartbeat_cron=WEEKLY, heartbeat_enabled=True, responsible="anna")
    before = _row(client, "woche")["since"]
    _patch(client, "woche", heartbeat_enabled=False)
    assert _row(client, "woche")["since"] == before
