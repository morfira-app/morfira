"""ADR-114 — dry run: the agent thinks and reads; whatever it would change is recorded, not done.

Spike V6: every writing path of an agent is stopped at one choke
point (the executor's tool call) — a plugin tool, an MCP tool, the core tools for memory, notes and
skills, a reading tool that needs an approval, and everything a sub-agent does."""

import ast
import json
from pathlib import Path

from tests import fake_llm, fake_mcp
from tests.conftest import ADMIN_HEADERS
from tests.test_agents import _act_as_key, create_agent
from tests.test_knowledge_api import setup_collection
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import setup_mcp_server

B = "/v1/morfira"
ECHO = "mcp_fake-server_echo_tool"
WRITE = "mcp_fake-server_write_tool"
APP = Path(__file__).resolve().parents[1] / "app"


def _bridge(client, user: str = "anna") -> dict[str, str]:
    return {**_act_as_key(client), "X-End-User": user, "X-Morfira-Usage": "apps"}


def _run(client, agent: str, *, dry_run: bool, question: str = "x") -> dict:
    response = client.post(
        f"{B}/agents/{agent}/{'dry-run' if dry_run else 'run'}",
        headers=_bridge(client),
        json={"question": question},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _approvals(client) -> list[dict]:
    return client.get("/api/v1/approvals", headers=ADMIN_HEADERS).json()


def _tasks(client) -> list[dict]:
    return client.get("/api/v1/tasks", headers=ADMIN_HEADERS).json()


def _setting(client, key: str, value: str) -> None:
    response = client.put(
        f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value}
    )
    assert response.status_code == 200, response.text


def _detail(client, run_id: str) -> dict:
    return client.get(f"/api/v1/admin/runs/{run_id}", headers=ADMIN_HEADERS).json()


def test_nothing_that_writes_is_executed_and_everything_is_recorded(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    calls_before = len(fake_mcp.calls) if hasattr(fake_mcp, "calls") else None
    create_agent(
        client,
        "mahner",
        responsible="anna",
        tools=[{"tool": ECHO}, {"tool": WRITE}, {"tool": "create_task"}],
    )
    fake_llm.plan_tool_calls(
        [(ECHO, {"text": "offene Rechnungen"})],
        [(WRITE, {"text": "Mahnung an Meier"})],
        [("create_task", {"title": "Meier anrufen"})],
    )
    result = _run(client, "mahner", dry_run=True)

    assert result["dry_run"] is True
    assert [(a["tool"], a["needs_approval"]) for a in result["dry_actions"]] == [
        (WRITE, True),  # would have waited for a human
        ("create_task", False),  # would have happened at once
    ]
    assert result["dry_actions"][0]["arguments"] == {"text": "Mahnung an Meier"}
    assert result["dry_actions"][0]["agent"] == "mahner"
    # Nothing arose: no approval request, no task.
    assert result["approvals"] == []
    assert _approvals(client) == []
    assert _tasks(client) == []
    # The read really ran, the writes are in the tool chain as recorded.
    chain = [(t["tool_name"], t["status"]) for t in _detail(client, result["run_id"])["tools"]]
    assert chain == [(ECHO, "ok"), (WRITE, "dry"), ("create_task", "dry")]
    if calls_before is not None:
        assert [c[0] for c in fake_mcp.calls[calls_before:]] == ["echo_tool"]


def test_the_same_run_for_real_does_write(client):
    """Counter-check: without `dry_run` the same plan creates the approval and the task."""
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(
        client, "mahner", responsible="anna", tools=[{"tool": WRITE}, {"tool": "create_task"}]
    )
    fake_llm.plan_tool_calls(
        [(WRITE, {"text": "Mahnung an Meier"})], [("create_task", {"title": "Meier anrufen"})]
    )
    result = _run(client, "mahner", dry_run=False)
    assert result["dry_run"] is False
    assert result["dry_actions"] == []
    assert len(_approvals(client)) == 1
    assert [t["title"] for t in _tasks(client)] == ["Meier anrufen"]


def test_reading_tool_that_needs_an_approval_is_not_executed_either(client):
    """`require_approval` on a reading tool: its call would put a request into someone's inbox."""
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(
        client, "vorsichtig", responsible="anna", tools=[{"tool": ECHO, "require_approval": True}]
    )
    fake_llm.plan_tool_calls([(ECHO, {"text": "x"})])
    result = _run(client, "vorsichtig", dry_run=True)
    assert [(a["tool"], a["needs_approval"]) for a in result["dry_actions"]] == [(ECHO, True)]
    assert _approvals(client) == []


def test_memory_notes_and_skills_stay_untouched(client):
    setup_collection(client, "vault")
    setup_fake_model(client)
    _setting(client, "agent_note_authoring", "true")
    _setting(client, "agent_skill_authoring", "true")
    agent = create_agent(client, "lerner", collections=["vault"])
    fake_llm.plan_tool_calls(
        [("memory", {"action": "save", "content": "Meier zahlt immer spät", "kind": "knowledge"})],
        [("write_note", {"title": "Mahnwesen", "body_md": "So mahnen wir."})],
        [("save_skill", {"name": "mahnen", "description": "d", "instructions": "1. 2. 3."})],
    )
    result = _run(client, "lerner", dry_run=True)

    assert [a["tool"] for a in result["dry_actions"]] == ["memory", "write_note", "save_skill"]
    memory = client.get(f"/api/v1/admin/agents/{agent['id']}/memory", headers=ADMIN_HEADERS).json()
    assert memory == [] or memory.get("entries", memory) in ([], {})
    drafts = client.get(
        "/api/v1/admin/notes?collection=vault&drafts=true", headers=ADMIN_HEADERS
    ).json()
    assert [n["title"] for n in drafts] == []
    skills = client.get("/api/v1/admin/skills", headers=ADMIN_HEADERS).json()
    assert "mahnen" not in {s["name"] for s in skills}


def test_listing_the_memory_only_reads_and_runs(client):
    setup_fake_model(client)
    create_agent(client, "leser")
    fake_llm.plan_tool_calls([("memory", {"action": "list"})])
    result = _run(client, "leser", dry_run=True)
    assert result["dry_actions"] == []
    # It ran for real (core tools are not in the tool log, so the result is the witness) — and the
    # tool log has no recorded action.
    assert [(c["tool"], c["error"]) for c in result["tool_calls"]] == [("memory", False)]
    assert _detail(client, result["run_id"])["tools"] == []


def test_a_subagent_of_a_dry_run_is_dry_as_well(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "leitung", responsible="anna")
    create_agent(
        client, "fach", parent="leitung", tools=[{"tool": WRITE}], routing_keywords=["rechnung"]
    )
    fake_llm.plan_tool_calls([(WRITE, {"text": "vom Unteragenten"})])
    result = _run(client, "leitung", dry_run=True, question="Rechnung 7 bitte")
    assert result["agent_path"] == ["leitung", "fach"]
    assert [(a["agent"], a["tool"]) for a in result["dry_actions"]] == [("fach", WRITE)]
    assert _approvals(client) == []


def test_a_dry_run_is_booked_as_one_and_counts_in_no_figure(client):
    setup_fake_model(client)
    create_agent(client, "probe", responsible="anna", max_tokens_per_day=100000)
    dry = _run(client, "probe", dry_run=True)
    assert _detail(client, dry["run_id"])["dry_run"] is True
    h = _bridge(client)

    [figures] = client.get(f"{B}/agent-metrics?agent=probe", headers=h).json()["agents"]
    assert figures["runs"] == 0
    assert figures["last_run"] is None
    # The tokens were really spent: they count towards today's limit.
    assert figures["budget"]["tokens_today"] > 0
    assert client.get(f"{B}/agent-activity?agent=probe", headers=h).json()["total"] == 0
    with_dry = client.get(f"{B}/agent-activity?agent=probe&include_dry_runs=true", headers=h).json()
    assert [(r["id"], r["dry_run"]) for r in with_dry["items"]] == [(dry["run_id"], True)]

    real = _run(client, "probe", dry_run=False)
    [figures] = client.get(f"{B}/agent-metrics?agent=probe", headers=h).json()["agents"]
    assert figures["runs"] == 1
    assert figures["last_run"]["id"] == real["run_id"]


def test_the_stream_names_each_recorded_action(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "strom", responsible="anna", tools=[{"tool": WRITE}])
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    events = []
    with client.stream(
        "POST",
        f"{B}/agents/strom/dry-run",
        headers=_bridge(client),
        json={"question": "x", "mode": "stream"},
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    [recorded] = [e for e in events if e["type"] == "dry_action"]
    assert (recorded["tool"], recorded["needs_approval"]) == (WRITE, True)
    assert events[-1]["type"] == "done"
    assert events[-1]["dry_run"] is True


def test_a_dry_run_is_a_path_and_the_field_is_refused(client):
    """A Core that does not know dry runs ignores an unknown field and runs for real — so the
    switch is the path. The field on the ordinary route is refused, and nothing runs."""
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "feld", responsible="anna", tools=[{"tool": WRITE}])
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    response = client.post(
        f"{B}/agents/feld/run",
        headers=_bridge(client),
        json={"question": "x", "dry_run": True},
    )
    assert response.status_code == 400, response.text
    assert response.json()["code"] == "DRY_RUN_ROUTE"
    assert _approvals(client) == []
    runs = client.get(
        f"{B}/agent-activity?agent=feld&include_dry_runs=true", headers=_bridge(client)
    )
    assert runs.json()["items"] == []


def test_every_core_tool_declares_whether_it_writes():
    """Spike V6 finding: `memory`, `write_note` and `save_skill` carried no category and counted as
    reading (the default) — a dry run would have written through them. Every `BoundTool(...)` in
    the core therefore names its category, or is on the list of tools that only read."""
    only_read = {"search_knowledge", "read_note"}
    missing: list[str] = []
    for path in APP.rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not (isinstance(node, ast.Call) and getattr(node.func, "id", "") == "BoundTool"):
                continue
            keywords = {k.arg: k.value for k in node.keywords}
            if "category" in keywords:
                continue
            name = keywords.get("name")
            literal = name.value if isinstance(name, ast.Constant) else None
            if literal in only_read:
                continue
            # The two generic ones: a sub-agent (its own tools are judged one by one) and the
            # stand-in for an unavailable tool (it never does anything).
            if path.name == "executor.py" or (path.name == "binder.py" and literal is None):
                continue
            missing.append(f"{path.relative_to(APP)}: {literal}")
    assert missing == []
