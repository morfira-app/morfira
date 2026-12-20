"""ADR-116 and ADR-117 — stepping in (spikes V3 and V4).

- **Repeat** a run with a changed task: the repetition names the first run as its predecessor.
- **Approve with a correction** (V3): the tool runs with exactly the corrected arguments; original
  and correction both stay in the approval, with the person; the tool's schema is the check.
- **Ask the responsible person** (V4): the run ends with the question and holds no slot in the run
  register; the answer starts a follow-up run that knows task, question and answer.
"""

import time
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import update

from app.agents import questions
from app.db.database import get_session_factory
from app.db.models import AgentQuestion
from tests import fake_llm, fake_mcp
from tests.conftest import ADMIN_HEADERS
from tests.test_agents import _act_as_key, create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import setup_mcp_server

B = "/v1/morfira"
WRITE = "mcp_fake-server_write_tool"
ASK = questions.TOOL_NAME


def _bridge(client, user: str = "anna") -> dict[str, str]:
    return {**_act_as_key(client), "X-End-User": user, "X-Morfira-Usage": "apps"}


def _run(client, agent: str, question: str = "Mahnlauf", user: str = "anna", **extra) -> dict:
    response = client.post(
        f"{B}/agents/{agent}/run",
        headers=_bridge(client, user),
        json={"question": question, **extra},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _detail(client, run_id: str) -> dict | None:
    response = client.get(f"/api/v1/admin/runs/{run_id}", headers=ADMIN_HEADERS)
    return response.json() if response.status_code == 200 else None


def _wait_for_run(client, run_id: str) -> dict:
    """A follow-up runs in the background — wait until it is booked."""
    for _ in range(100):
        detail = _detail(client, run_id)
        if detail is not None:
            return detail
        time.sleep(0.05)
    raise AssertionError(f"run {run_id} was never booked")


def _questions(client, status: str = "open") -> list[dict]:
    response = client.get(f"{B}/agent-questions?status={status}", headers=_bridge(client))
    assert response.status_code == 200, response.text
    return response.json()


def _answer(client, question_id: str, answer: str, user: str = "anna"):
    return client.post(
        f"{B}/agent-questions/{question_id}/answer",
        headers=_bridge(client, user),
        json={"answer": answer},
    )


def _pending(client) -> list[dict]:
    return client.get("/api/v1/approvals?status=pending", headers=ADMIN_HEADERS).json()


def _approval(client, approval_id: str) -> dict:
    for status in ("executed", "pending", "approved", "rejected", "failed"):
        for row in client.get(f"/api/v1/approvals?status={status}", headers=ADMIN_HEADERS).json():
            if row["id"] == approval_id:
                return row
    raise AssertionError("approval not found")


def _decide(client, approval_id: str, **body):
    return client.post(f"{B}/approvals/{approval_id}/decide", headers=_bridge(client), json=body)


def _asking_agent(client, name: str = "mahner") -> dict:
    setup_fake_model(client)
    create_agent(client, name, responsible="anna", app_slug="dach")
    fake_llm.plan_tool_calls(
        [(ASK, {"question": "Mahnstufe 1 oder 2 für Meier?", "choices": ["Stufe 1", "Stufe 2"]})]
    )
    return _run(client, name)


# ── Repeat (G3) ──────────────────────────────────────────────────────────────────────────────


def test_a_repetition_names_the_first_run(client):
    setup_fake_model(client)
    create_agent(client, "mahner", responsible="anna")
    first = _run(client, "mahner", "Mahne Meier")
    second = _run(client, "mahner", "Mahne Meier, aber freundlich", retry_of=first["run_id"])
    assert _detail(client, second["run_id"])["previous_run_id"] == first["run_id"]
    assert _detail(client, first["run_id"])["previous_run_id"] is None


def test_only_a_run_of_the_same_agent_can_be_repeated(client):
    setup_fake_model(client)
    create_agent(client, "mahner", responsible="anna")
    create_agent(client, "anderer", responsible="anna")
    foreign = _run(client, "anderer")
    for run_id in (foreign["run_id"], str(uuid.uuid4())):
        response = client.post(
            f"{B}/agents/mahner/run",
            headers=_bridge(client),
            json={"question": "x", "retry_of": run_id},
        )
        assert response.status_code == 400, response.text
        assert response.json()["code"] == "RETRY_OF_UNKNOWN"


# ── Approve with a correction (V3, G1) ───────────────────────────────────────────────────────


def _waiting_write(client, monkeypatch) -> tuple[str, list[dict]]:
    executed: list[dict] = []

    async def call_tool(self, config, name, arguments):
        executed.append(dict(arguments))
        return "mcp write: ausgeführt"

    monkeypatch.setattr(fake_mcp.FakeMcpConnector, "call_tool", call_tool)
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "mahner", responsible="anna", tools=[{"tool": WRITE}])
    fake_llm.plan_tool_calls([(WRITE, {"text": "Mahnung an Meier"})])
    result = _run(client, "mahner")
    [approval_id] = result["approvals"]
    return approval_id, executed


def test_approve_with_correction_executes_exactly_the_corrected_arguments(client, monkeypatch):
    approval_id, executed = _waiting_write(client, monkeypatch)
    response = _decide(
        client, approval_id, approve=True, arguments={"text": "Mahnung an Meier GmbH"}
    )
    assert response.status_code == 200, response.text
    assert executed == [{"text": "Mahnung an Meier GmbH"}]
    row = _approval(client, approval_id)
    assert row["status"] == "executed"
    assert row["payload"]["arguments"] == {"text": "Mahnung an Meier GmbH"}
    assert row["payload"]["original_arguments"] == {"text": "Mahnung an Meier"}
    assert row["payload"]["corrected_by"] == "morfira:anna"
    assert row["decided_by"] == "morfira:anna"


def test_a_correction_is_checked_against_the_tool_schema(client, monkeypatch):
    approval_id, executed = _waiting_write(client, monkeypatch)
    for wrong in ({"text": 5}, {"text": "x", "an": "alle"}):
        response = _decide(client, approval_id, approve=True, arguments=wrong)
        assert response.status_code == 422, response.text
        assert response.json()["code"] == "INVALID_ARGUMENTS"
    # Nothing ran, nothing was decided: the approval still waits with its original arguments.
    assert executed == []
    [waiting] = [a for a in _pending(client) if a["id"] == approval_id]
    assert waiting["payload"]["arguments"] == {"text": "Mahnung an Meier"}
    assert "original_arguments" not in waiting["payload"]


def test_a_correction_is_an_approval_and_unchanged_is_no_correction(client, monkeypatch):
    approval_id, executed = _waiting_write(client, monkeypatch)
    refused = _decide(client, approval_id, approve=False, arguments={"text": "y"})
    assert refused.status_code == 400
    assert refused.json()["code"] == "CORRECTION_NEEDS_APPROVAL"
    same = _decide(client, approval_id, approve=True, arguments={"text": "Mahnung an Meier"})
    assert same.status_code == 200, same.text
    assert executed == [{"text": "Mahnung an Meier"}]
    assert "original_arguments" not in _approval(client, approval_id)["payload"]


# ── Ask the responsible person (V4, G2) ──────────────────────────────────────────────────────


def test_a_question_ends_the_run_and_waits_for_the_responsible_person(client):
    result = _asking_agent(client)
    assert result["finish_reason"] == "question"
    assert result["question"]["question"] == "Mahnstufe 1 oder 2 für Meier?"
    [waiting] = _questions(client)
    assert waiting["agent"] == "mahner"
    assert waiting["responsible"] == "anna"
    assert waiting["choices"] == ["Stufe 1", "Stufe 2"]
    assert waiting["run_id"] == result["run_id"]
    # The run is over: no slot in the run register while a human thinks.
    running = client.get(f"{B}/agent-runs", headers=_bridge(client)).json()["runs"]
    assert running == []
    assert _detail(client, result["run_id"])["finish_reason"] == "question"
    # The overview counts it.
    queue = client.get(f"{B}/agent-queue?agent=mahner", headers=_bridge(client)).json()
    assert queue["agents"][0]["questions_open"] == 1


def test_the_answer_starts_a_follow_up_that_knows_task_question_and_answer(client):
    asked = _asking_agent(client)
    [waiting] = _questions(client)
    response = _answer(client, waiting["id"], "Stufe 2")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "answered"
    assert body["answered_by"] == "anna"
    followup = _wait_for_run(client, body["followup_run_id"])
    assert followup["trigger"] == "answer"
    assert followup["previous_run_id"] == asked["run_id"]
    assert followup["started_by"] == "anna"
    told = " ".join(str(text) for _, text in fake_llm.received["messages"])
    assert "Mahnlauf" in told  # the task
    assert "Mahnstufe 1 oder 2 für Meier?" in told  # the question
    assert "Stufe 2" in told  # the answer
    assert _questions(client) == []


def test_an_answer_counts_once_and_must_be_one_of_the_choices(client):
    _asking_agent(client)
    [waiting] = _questions(client)
    wrong = _answer(client, waiting["id"], "Stufe 3")
    assert wrong.status_code == 400
    assert wrong.json()["code"] == "ANSWER_NOT_A_CHOICE"
    assert _answer(client, waiting["id"], "Stufe 1").status_code == 200
    again = _answer(client, waiting["id"], "Stufe 2")
    assert again.status_code == 409
    assert again.json()["code"] == "QUESTION_NOT_OPEN"


def test_a_paused_agent_keeps_the_question_open(client):
    _asking_agent(client)
    [waiting] = _questions(client)
    headers = {**_bridge(client, "admin"), "X-Morfira-Instance-Admin": "true"}
    assert (
        client.put(f"{B}/agents/mahner", headers=headers, json={"paused": True}).status_code == 200
    )
    response = _answer(client, waiting["id"], "Stufe 1")
    assert response.status_code == 409
    assert response.json()["code"] == "AGENT_PAUSED"
    [still] = _questions(client)
    assert still["id"] == waiting["id"] and still["answer"] is None


def test_only_a_team_agent_with_a_responsible_person_may_ask(client):
    setup_fake_model(client)
    create_agent(client, "ohne", app_slug="dach")
    create_agent(client, "mit", responsible="anna", app_slug="dach")
    _run(client, "ohne")
    assert ASK not in fake_llm.received["tools"]
    _run(client, "mit")
    assert ASK in fake_llm.received["tools"]


def test_in_a_dry_run_the_question_is_recorded_not_asked(client):
    setup_fake_model(client)
    create_agent(client, "mahner", responsible="anna")
    fake_llm.plan_tool_calls([(ASK, {"question": "Stufe?"})])
    response = client.post(
        f"{B}/agents/mahner/dry-run", headers=_bridge(client), json={"question": "Mahnlauf"}
    )
    assert response.status_code == 200, response.text
    result = response.json()
    assert [a["tool"] for a in result["dry_actions"]] == [ASK]
    assert result["finish_reason"] != "question"
    assert _questions(client) == []


def test_an_unanswered_question_expires(client):
    _asking_agent(client)
    [waiting] = _questions(client)

    async def overdue() -> int:
        async with get_session_factory()() as session:
            await session.execute(
                update(AgentQuestion)
                .where(AgentQuestion.id == uuid.UUID(waiting["id"]))
                .values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
            )
            await session.commit()
        return await questions.expire_due()

    assert client.portal.call(overdue) == 1
    assert _questions(client) == []
    assert [q["id"] for q in _questions(client, "expired")] == [waiting["id"]]
