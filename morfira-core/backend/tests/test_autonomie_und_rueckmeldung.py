"""ADR-119 — the autonomy level is derived, a rule suggestion earned, feedback booked to the run.

The level is read from what really decides —
tool categories, approvals asked for on top, approval rules — and never set. A tool that humans
approved often and never rejected is suggested for a rule; creating it stays with the person.
Feedback on a run counts per agent, never per person.
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.agents.autonomy import RULE_SUGGESTION_MIN
from app.db.database import get_session_factory
from app.db.models import Agent, Approval, ApprovalRule
from tests.conftest import ADMIN_HEADERS
from tests.test_agents import _act_as_key, create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import setup_mcp_server

B = "/v1/morfira"
ECHO = "mcp_fake-server_echo_tool"
WRITE = "mcp_fake-server_write_tool"


def _bridge(client, user: str = "anna") -> dict[str, str]:
    return {**_act_as_key(client), "X-End-User": user, "X-Morfira-Usage": "apps"}


def _level(client, name: str) -> dict:
    return client.get(f"{B}/agents/{name}", headers=_bridge(client)).json()["autonomy"]


def _metrics(client, name: str) -> dict:
    body = client.get(f"{B}/agent-metrics?agent={name}", headers=_bridge(client)).json()
    return body["agents"][0]


def _rule(client, agent: str, tool: str) -> None:
    async def write() -> None:
        async with get_session_factory()() as session:
            session.add(ApprovalRule(name=f"{agent}-{tool}", agent=agent, tool=tool, active=True))
            await session.commit()

    client.portal.call(write)


def _approvals(client, agent: str, tool: str, decisions: list[tuple[str, str]]) -> None:
    """Booked approvals of the agent: ``(status, decided_by)`` each."""

    async def write() -> None:
        now = datetime.now(UTC)
        async with get_session_factory()() as session:
            for i, (status, decided_by) in enumerate(decisions):
                session.add(
                    Approval(
                        requester=agent,
                        action_type=tool,
                        payload={"tool": tool, "arguments": {"text": f"#{i}"}},
                        status=status,
                        decided_by=decided_by,
                        decided_at=now,
                        created_at=now - timedelta(minutes=10 + i),
                    )
                )
            await session.commit()

    client.portal.call(write)


# ── The level (I8) ─────────────────────────────────────────────────────────────────────────────


def test_the_level_follows_what_the_tools_can_do(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "leser", responsible="anna", tools=[{"tool": ECHO}])
    create_agent(client, "planer", responsible="anna", tools=[{"tool": "create_task"}])
    create_agent(client, "mahner", responsible="anna", tools=[{"tool": WRITE}])
    # Memory and the question to the responsible person are the same for every agent: a reader
    # stays a reader.
    assert _level(client, "leser") == {"level": "reads", "outward_tools": [], "rules": 0}
    assert _level(client, "planer")["level"] == "proposes"
    assert _level(client, "mahner") == {
        "level": "with_approval",
        "outward_tools": [WRITE],
        "rules": 0,
    }
    _rule(client, "mahner", WRITE)
    assert _level(client, "mahner")["level"] == "by_rules"
    assert _level(client, "mahner")["rules"] == 1


def test_an_approval_asked_for_on_top_counts_as_acting_outward(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(
        client, "vorsichtig", responsible="anna", tools=[{"tool": ECHO, "require_approval": True}]
    )
    assert _level(client, "vorsichtig") == {
        "level": "with_approval",
        "outward_tools": [ECHO],
        "rules": 0,
    }


def test_the_level_stands_in_the_figures_too(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "mahner", responsible="anna", tools=[{"tool": WRITE}])
    assert _metrics(client, "mahner")["autonomy"]["level"] == "with_approval"


# ── The rule suggestion (I8) ───────────────────────────────────────────────────────────────────


def test_a_tool_approved_often_and_never_rejected_is_suggested_for_a_rule(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "mahner", responsible="anna", tools=[{"tool": WRITE}])
    _approvals(client, "mahner", WRITE, [("executed", "morfira:anna")] * RULE_SUGGESTION_MIN)
    # The name the server gave the tool is what a person recognises.
    assert _metrics(client, "mahner")["rule_suggestions"] == [
        {"tool": WRITE, "label": "write_tool", "approved": RULE_SUGGESTION_MIN}
    ]


def test_no_suggestion_below_the_count_after_a_rejection_or_with_a_rule(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    for name in ("knapp", "abgelehnt", "geregelt", "automatisch"):
        create_agent(client, name, responsible="anna", tools=[{"tool": WRITE}])
    yes = ("executed", "morfira:anna")
    _approvals(client, "knapp", WRITE, [yes] * (RULE_SUGGESTION_MIN - 1))
    _approvals(
        client, "abgelehnt", WRITE, [yes] * RULE_SUGGESTION_MIN + [("rejected", "morfira:anna")]
    )
    _approvals(client, "geregelt", WRITE, [yes] * RULE_SUGGESTION_MIN)
    _rule(client, "geregelt", WRITE)
    # What a rule or the system decided is no human's yes.
    _approvals(
        client,
        "automatisch",
        WRITE,
        [("executed", "regel:alt")] * RULE_SUGGESTION_MIN + [("expired", "system:ttl")],
    )
    for name in ("knapp", "abgelehnt", "geregelt", "automatisch"):
        assert _metrics(client, name)["rule_suggestions"] == [], name


# ── Feedback on the result (I9) ────────────────────────────────────────────────────────────────


def _run(client, agent: str) -> str:
    response = client.post(
        f"{B}/agents/{agent}/run", headers=_bridge(client), json={"question": "Mahnlauf"}
    )
    assert response.status_code == 200, response.text
    return response.json()["run_id"]


def _rate(client, run_id: str, rating):
    return client.post(
        f"{B}/agent-runs/{run_id}/rating", headers=_bridge(client), json={"rating": rating}
    )


def _detail(client, run_id: str) -> dict:
    return client.get(f"/api/v1/admin/runs/{run_id}", headers=ADMIN_HEADERS).json()


def test_feedback_is_booked_to_the_run_and_counted_per_agent(client):
    setup_fake_model(client)
    create_agent(client, "mahner", responsible="anna")
    first, second, third = (_run(client, "mahner") for _ in range(3))
    assert _rate(client, first, 1).status_code == 200
    assert _rate(client, second, -1).status_code == 200
    assert _rate(client, third, 1).status_code == 200
    assert _detail(client, first)["rating"] == 1
    figures = _metrics(client, "mahner")
    assert figures["ratings"] == {"up": 2, "down": 1}
    assert figures["helpful_rate"] == round(2 / 3, 3)
    # One feedback per run: a second replaces the first, null takes it back.
    _rate(client, second, 1)
    _rate(client, third, None)
    figures = _metrics(client, "mahner")
    assert figures["ratings"] == {"up": 2, "down": 0}
    assert figures["helpful_rate"] == 1.0
    # Never per person (E5): the figures and the run name no one who gave feedback.
    assert "rated_by" not in str(figures)
    assert "rated_by" not in _detail(client, first)


def test_a_wrong_value_and_a_sub_agent_run_are_refused(client):
    setup_fake_model(client)
    create_agent(client, "mahner", responsible="anna")
    run_id = _run(client, "mahner")
    assert _rate(client, run_id, 5).status_code == 422
    assert _rate(client, str(uuid.uuid4()), 1).status_code == 404

    async def sub_run() -> str:
        from app.db.models import AgentRun

        async with get_session_factory()() as session:
            agent = (
                await session.execute(select(Agent).where(Agent.name == "mahner"))
            ).scalar_one()
            run = AgentRun(agent_id=agent.id, trigger="subagent", question="x")
            session.add(run)
            await session.commit()
            return str(run.id)

    assert _rate(client, client.portal.call(sub_run), 1).status_code == 404
