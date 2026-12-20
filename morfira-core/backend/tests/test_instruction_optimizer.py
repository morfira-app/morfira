"""Eval-driven instruction optimization: playbook override + candidate ranking (suggest-only)."""

import app.agents.optimizer as optimizer
from app.agents.prompt_builder import playbook_override
from app.agents.registry import ResolvedAgent
from tests.conftest import ADMIN_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

EVAL = "/api/v1/admin/eval"
AGENTS = "/api/v1/admin/agents"


def test_playbook_override_replaces_agent_playbook(client):
    from app.agents.prompt_builder import build_system_prompt

    agent = ResolvedAgent(id=None, name="a", parent_id=None, model_name="m", playbook_md="ORIGINAL")
    assert "ORIGINAL" in build_system_prompt(agent)

    token = playbook_override.set("KANDIDAT")
    try:
        prompt = build_system_prompt(agent)
    finally:
        playbook_override.reset(token)
    assert "KANDIDAT" in prompt
    assert "ORIGINAL" not in prompt


def test_optimize_instructions_ranks_and_does_not_mutate(client, monkeypatch):
    setup_fake_model(client)
    create_agent(client, "merker", playbook_md="Tu dies.")
    create_setup(client, "memo", mode="agent", model=None, root_agent="merker")
    ds = client.post(f"{EVAL}/datasets", headers=ADMIN_HEADERS, json={"name": "qa"}).json()
    client.post(
        f"{EVAL}/datasets/{ds['id']}/cases",
        headers=ADMIN_HEADERS,
        json={"input": "merk dir das", "expected": "memory"},
    )

    async def _fake_generate(current, task_hint, n, model):
        return ["Variante A (besser)", "Variante B (schlechter)"]

    scores = {None: 0.5, "Variante A (besser)": 0.9, "Variante B (schlechter)": 0.2}

    async def _fake_score(setup_slug, dataset_id, evaluator, playbook):
        return scores.get(playbook, 0.0)

    monkeypatch.setattr(optimizer, "_generate_candidates", _fake_generate)
    monkeypatch.setattr(optimizer, "_score", _fake_score)

    res = client.post(
        f"{EVAL}/optimize-instructions",
        headers=ADMIN_HEADERS,
        json={"setup": "memo", "dataset": "qa", "evaluator": "tool_used", "num_candidates": 2},
    ).json()

    assert res["agent"] == "merker"
    assert res["best"]["instruction"] == "Variante A (besser)"
    assert res["best"]["score"] == 0.9
    assert res["ranked"][0]["label"] == "candidate_1"
    assert res["ranked"][-1]["score"] == 0.2  # worst last

    # Suggest-only: the agent's playbook is unchanged.
    merker = next(
        a for a in client.get(AGENTS, headers=ADMIN_HEADERS).json() if a["name"] == "merker"
    )
    assert merker["playbook_md"] == "Tu dies."
