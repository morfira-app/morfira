"""Tool guardrails: pure arg validation + executor rejects invalid tool calls when enabled."""

import tests.fake_llm as fake_llm
from app.agents.guardrails import validate_args
from tests.conftest import ADMIN_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

AGENTS = "/api/v1/admin/agents"
SCHEMA = {
    "type": "object",
    "properties": {
        "action": {"type": "string", "enum": ["save", "list"]},
        "n": {"type": "integer"},
    },
    "required": ["action"],
}


def test_validate_args_accepts_valid():
    assert validate_args({"action": "save", "n": 3}, SCHEMA) is None


def test_validate_args_flags_missing_required():
    assert "action" in (validate_args({"n": 1}, SCHEMA) or "")


def test_validate_args_flags_enum_and_type():
    assert validate_args({"action": "frobnicate"}, SCHEMA) is not None
    assert validate_args({"action": "save", "n": "three"}, SCHEMA) is not None


def test_validate_args_allows_loose_and_empty_schema():
    assert validate_args({"action": "save", "extra": 1}, SCHEMA) is None  # unknown prop allowed
    assert validate_args({"anything": 1}, {}) is None  # no constraints


def test_validate_args_rejects_non_object():
    assert validate_args("nope", SCHEMA) is not None


def _run_with_invalid_memory_call(client):
    setup_fake_model(client)
    agent = create_agent(client, "merker")
    create_setup(client, "memo", mode="agent", model=None, root_agent="merker")
    # action 'frobnicate' is not in the memory tool's enum [save, list].
    fake_llm.plan_tool_calls([("memory", {"action": "frobnicate", "content": "geheim"})])
    # As administration: only it writes agent-wide (ADR-035) — otherwise the missing
    # identity alone would prevent the entry, and the guardrail test below would prove nothing.
    client.post("/api/v1/x/memo", headers=ADMIN_HEADERS, json={"question": "merk dir das"})
    return client.get(f"{AGENTS}/{agent['id']}/memory", headers=ADMIN_HEADERS).json()


def test_invalid_call_is_executed_without_guardrail(client):
    # Default off: 'frobnicate' is treated as a save by the tool → entry is written.
    assert len(_run_with_invalid_memory_call(client)) == 1


def test_invalid_call_is_rejected_with_guardrail(client):
    client.put(
        "/api/v1/admin/settings/agent_tool_arg_validation",
        headers=ADMIN_HEADERS,
        json={"value": "true"},
    )
    # Guardrail rejects the enum violation before execution → nothing written.
    assert _run_with_invalid_memory_call(client) == []
