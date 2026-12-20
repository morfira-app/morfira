"""Agent-eval suite: run an eval dataset against an agent setup with step-level evaluators."""

import tests.fake_llm as fake_llm
from tests.conftest import ADMIN_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

EVAL = "/api/v1/admin/eval"


def _setup_agent(client) -> None:
    setup_fake_model(client)
    create_agent(client, "merker")
    create_setup(client, "memo", mode="agent", model=None, root_agent="merker")


def _dataset_with_case(client, name: str, expected: str) -> None:
    ds = client.post(f"{EVAL}/datasets", headers=ADMIN_HEADERS, json={"name": name}).json()
    client.post(
        f"{EVAL}/datasets/{ds['id']}/cases",
        headers=ADMIN_HEADERS,
        json={"input": "merk dir das", "expected": expected},
    )


def _run(client, name: str):
    return client.post(
        f"{EVAL}/runs",
        headers=ADMIN_HEADERS,
        json={"dataset": name, "setup": "memo", "evaluator": "tool_used"},
    ).json()


def test_tool_used_evaluator_passes_when_tool_called(client):
    _setup_agent(client)
    _dataset_with_case(client, "qa", "memory")  # the agent should call the memory tool
    fake_llm.plan_tool_calls([("memory", {"action": "save", "content": "x"})])

    run = _run(client, "qa")
    assert run["status"] == "done"
    assert run["evaluator"] == "tool_used"
    assert run["passed_count"] == 1
    assert run["score"] == 1.0
    assert "used=['memory']" in run["results"][0]["rationale"]


def test_tool_used_evaluator_fails_when_tool_missing(client):
    _setup_agent(client)
    _dataset_with_case(client, "qa", "suche")  # expects a tool the agent does not call
    fake_llm.plan_tool_calls([("memory", {"action": "save", "content": "x"})])

    run = _run(client, "qa")
    assert run["passed_count"] == 0
    assert run["score"] == 0.0
