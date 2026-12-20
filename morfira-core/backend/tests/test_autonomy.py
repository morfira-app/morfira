"""Phase 8 acceptance: approval workflow with audit trail, e-mail only
after approval, heartbeat 4-phase cycle, parallelism cap, events."""

import asyncio
import logging

import email_send as email_send_module
import pytest

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup
from tests.test_tool_calling import register_plugin

DELIVERED: list[dict] = []


@pytest.fixture(autouse=True)
def email_recorder(monkeypatch):
    DELIVERED.clear()

    async def fake_deliver(host, port, sender, to, subject, body):
        DELIVERED.append({"host": host, "to": to, "subject": subject, "body": body})

    monkeypatch.setattr(email_send_module, "_deliver", fake_deliver)


def _configure_email(client):
    client.put(
        "/api/v1/admin/settings/email_domain_whitelist",
        headers=ADMIN_HEADERS,
        json={"value": '["firma.de"]'},
    )
    client.put(
        "/api/v1/admin/settings/smtp_host", headers=ADMIN_HEADERS, json={"value": "mail.local"}
    )


def test_email_only_after_approval_with_audit(client, caplog):
    """Acceptance: e-mail dispatch only after human approval; full audit trail."""
    setup_fake_model(client)
    _configure_email(client)
    create_setup(client, "mailbot", mode="tool_calling", tools=[{"tool": "email_send"}])

    with caplog.at_level(logging.INFO, logger="core.audit"):
        fake_llm.plan_tool_calls(
            [("email_send", {"to": "chef@firma.de", "subject": "Report", "body": "Hallo"})]
        )
        response = client.post(
            "/api/v1/x/mailbot", headers=API_HEADERS, json={"question": "sende den report"}
        )
        assert "requires human approval" in response.json()["answer"]
        assert DELIVERED == []  # nothing sent yet

        pending = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()
        approval = next(a for a in pending if a["action_type"] == "email_send")

        decided = client.post(
            f"/api/v1/approvals/{approval['id']}/approve", headers=ADMIN_HEADERS
        ).json()
        assert decided["status"] == "approved"
        assert DELIVERED == []  # approval alone does not send

        summary = client.post("/api/v1/approvals/dispatch", headers=ADMIN_HEADERS).json()
        assert summary["executed"] == 1

    assert len(DELIVERED) == 1
    assert DELIVERED[0]["to"] == "chef@firma.de"
    executed = client.get("/api/v1/approvals?status=executed", headers=ADMIN_HEADERS).json()
    assert executed[0]["id"] == approval["id"]
    assert "versendet" in executed[0]["result"]
    # Audit trail: requested → decided → executed.
    audit_text = "\n".join(r.message for r in caplog.records if r.name == "core.audit")
    assert "approval_requested" in audit_text
    assert "approval_decided" in audit_text
    assert "approval_executed" in audit_text


def test_rejected_approval_is_never_dispatched(client):
    setup_fake_model(client)
    _configure_email(client)
    create_setup(client, "mailbot2", mode="tool_calling", tools=[{"tool": "email_send"}])
    fake_llm.plan_tool_calls([("email_send", {"to": "chef@firma.de", "subject": "x", "body": "y"})])
    client.post("/api/v1/x/mailbot2", headers=API_HEADERS, json={"question": "send"})
    approval = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()[0]
    client.post(f"/api/v1/approvals/{approval['id']}/reject", headers=ADMIN_HEADERS)
    summary = client.post("/api/v1/approvals/dispatch", headers=ADMIN_HEADERS).json()
    assert summary["executed"] == 0
    assert DELIVERED == []


def test_email_domain_whitelist_enforced_on_dispatch(client):
    setup_fake_model(client)
    _configure_email(client)
    create_setup(client, "mailbot3", mode="tool_calling", tools=[{"tool": "email_send"}])
    fake_llm.plan_tool_calls(
        [("email_send", {"to": "evil@boese.com", "subject": "x", "body": "y"})]
    )
    client.post("/api/v1/x/mailbot3", headers=API_HEADERS, json={"question": "send"})
    approval = client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()[0]
    client.post(f"/api/v1/approvals/{approval['id']}/approve", headers=ADMIN_HEADERS)
    client.post("/api/v1/approvals/dispatch", headers=ADMIN_HEADERS)
    failed = client.get("/api/v1/approvals?status=failed", headers=ADMIN_HEADERS).json()
    assert failed and "allow list" in failed[0]["result"]
    assert DELIVERED == []


def test_heartbeat_derives_and_works_tasks(client):
    """Acceptance: heartbeat derives today's tasks from the playbook and
    works them off."""
    setup_fake_model(client)
    create_agent(
        client,
        "fleissig",
        playbook_md="Erstelle täglich den Statusbericht.",
        tools=[{"tool": "create_task"}, {"tool": "list_tasks"}],
    )
    # Phase B: the LLM derives one task via create_task.
    fake_llm.plan_tool_calls([("create_task", {"title": "Statusbericht erstellen"})])
    summary = client.post("/api/v1/admin/heartbeat/fleissig/run", headers=ADMIN_HEADERS).json()
    assert summary["derived"] is True
    assert summary["task_done"] is True  # Phase C worked the task in the same cycle

    tasks = client.get("/api/v1/tasks?assigned_to=fleissig", headers=ADMIN_HEADERS).json()
    assert len(tasks) == 1
    assert tasks[0]["status"] == "done"
    assert tasks[0]["result"]

    # Second cycle the same day: Phase B must NOT derive again.
    fake_llm.plan_tool_calls([("create_task", {"title": "Doppelt"})])
    second = client.post("/api/v1/admin/heartbeat/fleissig/run", headers=ADMIN_HEADERS).json()
    assert second["derived"] is False
    tasks = client.get("/api/v1/tasks?assigned_to=fleissig", headers=ADMIN_HEADERS).json()
    assert len(tasks) == 1


def test_heartbeat_processes_messages(client):
    setup_fake_model(client)
    create_agent(client, "postfach")
    client.post(
        "/api/v1/messages",
        headers=ADMIN_HEADERS,
        json={"recipient": "postfach", "subject": "Frage", "body": "Wie ist der Stand?"},
    )
    summary = client.post("/api/v1/admin/heartbeat/postfach/run", headers=ADMIN_HEADERS).json()
    assert summary["messages"] == 1
    unread = client.get(
        "/api/v1/messages?recipient=postfach&unread=true", headers=ADMIN_HEADERS
    ).json()
    assert unread == []
    assert "Wie ist der Stand?" in fake_llm.received["messages"][-1][1]


def test_heartbeat_reflection_proposes_playbook(client):
    """ADR-085 (E5): The reflection proposes — only a human changes the work instruction."""
    setup_fake_model(client)
    created = create_agent(
        client, "reflektiert", playbook_md="Alte Anweisung", reflection_enabled=True
    )
    # No open tasks, playbook set, reflection on → Phase D runs; also block
    # phase B by marking a task created today as done.
    client.post(
        "/api/v1/tasks",
        headers=ADMIN_HEADERS,
        json={"title": "fertig", "assigned_to": "reflektiert"},
    )
    tasks = client.get("/api/v1/tasks?assigned_to=reflektiert", headers=ADMIN_HEADERS).json()
    client.put(f"/api/v1/tasks/{tasks[0]['id']}", headers=ADMIN_HEADERS, json={"status": "done"})
    summary = client.post("/api/v1/admin/heartbeat/reflektiert/run", headers=ADMIN_HEADERS).json()
    # Phase B skipped? Tasks created today exist only by human... created_by is human → derive runs.
    agent = next(
        a
        for a in client.get("/api/v1/admin/agents", headers=ADMIN_HEADERS).json()
        if a["name"] == "reflektiert"
    )
    assert summary["reflected"] is True
    assert agent["playbook_md"] == "Alte Anweisung", "die Reflexion schreibt nicht selbst um"
    assert agent["playbook_suggestion"].startswith("echo:")

    applied = client.post(
        f"/api/v1/admin/agents/{created['id']}/apply-suggestion", headers=ADMIN_HEADERS
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["playbook_md"].startswith("echo:")


async def _armed_an_hour_ago(names: list[str]) -> None:
    """Moves the moment the schedules were switched on back by an hour (ADR-115)."""
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import update

    from app.db.database import get_session_factory
    from app.db.models import Agent

    async with get_session_factory()() as session:
        await session.execute(
            update(Agent)
            .where(Agent.name.in_(names))
            .values(heartbeat_since=datetime.now(UTC) - timedelta(hours=1))
        )
        await session.commit()


async def test_heartbeat_parallelism_capped(client, monkeypatch):
    """Acceptance: heartbeat cycles run capped by the semaphore."""
    from app.autonomy import heartbeat as hb

    setup_fake_model(client)
    for name in ("p1", "p2", "p3"):
        create_agent(
            client,
            name,
            heartbeat_enabled=True,
            heartbeat_cron="* * * * *",
            responsible="admin:test",
        )
    client.put(
        "/api/v1/admin/settings/heartbeat_max_parallel",
        headers=ADMIN_HEADERS,
        json={"value": "1"},
    )

    running = 0
    max_running = 0

    async def fake_cycle(name: str):
        nonlocal running, max_running
        running += 1
        max_running = max(max_running, running)
        await asyncio.sleep(0.01)
        running -= 1
        return {"agent": name}

    monkeypatch.setattr(hb, "run_heartbeat_cycle", fake_cycle)
    portal = client.portal  # run inside the app's event loop
    # ADR-115: switched on just now, the first cycle waits for the next slot — let it have come.
    portal.call(_armed_an_hour_ago, ["p1", "p2", "p3"])
    result = portal.call(hb.heartbeat_tick)
    assert sorted(result["due"]) == ["p1", "p2", "p3"]
    assert max_running == 1


def test_events_notify_channels_handlers_and_rules(client):
    from tests import fake_notify

    setup_fake_model(client)
    _configure_email(client)
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    register_plugin(
        client, "fake-handler", "event_handler", "tests.fake_notify", "FakeEventHandler"
    )
    client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": "alle", "plugin": "fake-notifier", "events": ["*"]},
    )
    client.post(
        "/api/v1/admin/event-rules",
        headers=ADMIN_HEADERS,
        json={
            "event": "approval.requested",
            "action": "create_task",
            "params": {"title": "Genehmigung prüfen", "assigned_to": "human:admin"},
        },
    )

    create_setup(client, "mailer4", mode="tool_calling", tools=[{"tool": "email_send"}])
    fake_llm.plan_tool_calls([("email_send", {"to": "a@firma.de", "subject": "x", "body": "y"})])
    client.post("/api/v1/x/mailer4", headers=API_HEADERS, json={"question": "send"})

    assert any(event == "approval.requested" for event, _, _ in fake_notify.notified)
    assert any(event == "approval.requested" for event, _ in fake_notify.handled)
    tasks = client.get("/api/v1/tasks?assigned_to=human:admin", headers=ADMIN_HEADERS).json()
    assert any(t["title"] == "Genehmigung prüfen" for t in tasks)


def test_agent_messaging_tools(client):
    setup_fake_model(client)
    create_agent(client, "sender-agent", tools=[{"tool": "send_message"}])
    create_setup(client, "msg", mode="agent", model=None, root_agent="sender-agent")
    fake_llm.plan_tool_calls(
        [("send_message", {"recipient": "empfaenger", "subject": "Hi", "body": "Hallo!"})]
    )
    client.post("/api/v1/x/msg", headers=API_HEADERS, json={"question": "sag hallo"})
    inbox = client.get("/api/v1/messages?recipient=empfaenger", headers=ADMIN_HEADERS).json()
    assert len(inbox) == 1
    assert inbox[0]["sender"] == "sender-agent"


def test_approval_expiry(client):
    from datetime import UTC, datetime, timedelta

    setup_fake_model(client)

    async def _create_expired():
        from app.autonomy.approvals import expire_due
        from app.db.database import get_session_factory
        from app.db.models import Approval

        async with get_session_factory()() as session:
            session.add(
                Approval(
                    requester="x",
                    action_type="manual",
                    payload={},
                    status="pending",
                    expires_at=datetime.now(UTC) - timedelta(hours=1),
                )
            )
            await session.commit()
        return await expire_due()

    expired = client.portal.call(_create_expired)
    assert expired == 1
    rows = client.get("/api/v1/approvals?status=expired", headers=ADMIN_HEADERS).json()
    assert len(rows) == 1
