"""LLM-as-a-judge evaluator: response parsing + a scored eval run."""

import app.eval.evaluators as evaluators
from app.eval.evaluators import parse_judge_response
from tests.conftest import ADMIN_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

EVAL = "/api/v1/admin/eval"


def test_parse_judge_response_normalizes_score():
    assert parse_judge_response("SCORE: 8\nREASON: passt gut") == (0.8, "passt gut")
    score, _ = parse_judge_response("SCORE: 10")
    assert score == 1.0
    score, _ = parse_judge_response("score = 0.5\nreason = ok")
    assert score == 0.5


def test_parse_judge_response_missing_score_is_zero():
    score, rationale = parse_judge_response("kein urteil hier")
    assert score == 0.0
    assert "kein urteil" in rationale


def test_unknown_evaluator_is_400(client):
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    client.post(f"{EVAL}/datasets", headers=ADMIN_HEADERS, json={"name": "qa"})
    res = client.post(
        f"{EVAL}/runs",
        headers=ADMIN_HEADERS,
        json={"dataset": "qa", "setup": "faq", "evaluator": "nonsense"},
    )
    assert res.status_code == 400


def test_llm_judge_run_uses_judge_score(client, monkeypatch):
    async def fake_complete(model: str, prompt: str) -> str:
        return "SCORE: 8\nREASON: gut beantwortet"

    monkeypatch.setattr(evaluators, "_complete", fake_complete)

    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    ds = client.post(f"{EVAL}/datasets", headers=ADMIN_HEADERS, json={"name": "qa"}).json()
    client.post(
        f"{EVAL}/datasets/{ds['id']}/cases",
        headers=ADMIN_HEADERS,
        json={"input": "Was ist 2+2?", "expected": "4"},
    )

    run = client.post(
        f"{EVAL}/runs",
        headers=ADMIN_HEADERS,
        json={"dataset": "qa", "setup": "faq", "evaluator": "llm_judge"},
    ).json()
    assert run["evaluator"] == "llm_judge"
    assert run["status"] == "done"
    assert run["score"] == 0.8
    assert run["passed_count"] == 1  # 0.8 >= default threshold 0.6
    result = run["results"][0]
    assert result["score"] == 0.8
    assert result["rationale"] == "gut beantwortet"
