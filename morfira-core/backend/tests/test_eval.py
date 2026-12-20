"""Eval loop: datasets/cases + a scored run against a setup (deterministic via the fake LLM)."""

from tests.conftest import ADMIN_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

EVAL = "/api/v1/admin/eval"


def _dataset(client, name: str = "qa") -> dict:
    res = client.post(f"{EVAL}/datasets", headers=ADMIN_HEADERS, json={"name": name})
    assert res.status_code == 201, res.text
    return res.json()


def _case(client, dataset_id: str, **body) -> None:
    res = client.post(f"{EVAL}/datasets/{dataset_id}/cases", headers=ADMIN_HEADERS, json=body)
    assert res.status_code == 201, res.text


def test_dataset_and_case_crud(client):
    ds = _dataset(client, "crud")
    _case(client, ds["id"], input="x", expected="y")
    cases = client.get(f"{EVAL}/datasets/{ds['id']}/cases", headers=ADMIN_HEADERS).json()
    assert len(cases) == 1
    assert cases[0]["input"] == "x"
    datasets = client.get(f"{EVAL}/datasets", headers=ADMIN_HEADERS).json()
    assert any(d["name"] == "crud" for d in datasets)


def test_run_scores_cases(client):
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")  # fake passthrough returns "echo: <input>"
    ds = _dataset(client)
    _case(client, ds["id"], input="Hallo", expected="Hallo")  # output "echo: Hallo" → passes
    _case(client, ds["id"], input="Welt", expected="nicht-vorhanden")  # → fails

    run = client.post(
        f"{EVAL}/runs", headers=ADMIN_HEADERS, json={"dataset": "qa", "setup": "faq"}
    ).json()
    assert run["status"] == "done"
    assert run["total"] == 2
    assert run["passed_count"] == 1
    assert run["score"] == 0.5

    by_input = {r["input"]: r for r in run["results"]}
    assert by_input["Hallo"]["passed"] is True
    assert "echo: Hallo" in by_input["Hallo"]["output"]
    assert by_input["Welt"]["passed"] is False

    # Run is retrievable with its results.
    fetched = client.get(f"{EVAL}/runs/{run['id']}", headers=ADMIN_HEADERS).json()
    assert fetched["score"] == 0.5
    assert len(fetched["results"]) == 2


def test_run_unknown_dataset_is_404(client):
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    res = client.post(
        f"{EVAL}/runs", headers=ADMIN_HEADERS, json={"dataset": "missing", "setup": "faq"}
    )
    assert res.status_code == 404


def test_run_unknown_setup_is_404(client):
    _dataset(client, "empty")
    res = client.post(
        f"{EVAL}/runs", headers=ADMIN_HEADERS, json={"dataset": "empty", "setup": "nope"}
    )
    assert res.status_code == 404
