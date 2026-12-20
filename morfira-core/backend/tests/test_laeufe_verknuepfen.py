"""Linking runs (ADR-074, Morfira ADR 0466): agent runs and traces by identifier.

Morfira gives every run an identifier — also one from the schedule — and sends it with every
call to the Core. Through it the Core finds what it did for that run: the traces (ADR-021)
and now also the agent runs. Conversely both lists name the identifier, so that the administration
can jump back.
"""

import uuid

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

RUNS = "/api/v1/admin/runs"
TRACES = "/api/v1/admin/traces"
# This is how Morfira sends a call over the Core connection (ADR 0463 § 2, Morfira ADR 0466).
AUS_MORFIRA = {**API_HEADERS, "X-Morfira-Usage": "apps"}


def _agent_setup(client) -> None:
    setup_fake_model(client)
    create_agent(client, "verknuepft")
    create_setup(client, "lauf-setup", mode="agent", model=None, root_agent="verknuepft")


def _frage(client, headers: dict[str, str]) -> None:
    res = client.post("/api/v1/x/lauf-setup", headers=headers, json={"question": "hi"})
    assert res.status_code == 200, res.text


def test_agent_runs_filter_by_request_id(client):
    _agent_setup(client)
    # The form Morfira generates for a run without a request: a UUID — the Core accepts it.
    kennung = str(uuid.uuid4())
    _frage(client, {**AUS_MORFIRA, "X-Request-Id": kennung})
    _frage(client, {**AUS_MORFIRA, "X-Request-Id": "anderer-lauf"})
    _frage(client, API_HEADERS)

    alle = client.get(RUNS, headers=ADMIN_HEADERS).json()
    assert len(alle) == 3

    treffer = client.get(f"{RUNS}?request_id={kennung}", headers=ADMIN_HEADERS).json()
    assert len(treffer) == 1
    # The row names origin and identifier — the jump back to Morfira hangs on that.
    assert treffer[0]["request_id"] == kennung
    assert treffer[0]["source"] == "apps"

    seite = client.get(f"{RUNS}/page?request_id={kennung}", headers=ADMIN_HEADERS).json()
    assert seite["total"] == 1
    assert seite["items"][0]["request_id"] == kennung

    csv = client.get(f"{RUNS}.csv?request_id={kennung}", headers=ADMIN_HEADERS).text
    assert kennung in csv
    assert "anderer-lauf" not in csv

    # An identifier that belongs to no run finds nothing — no list of all runs.
    assert client.get(f"{RUNS}?request_id=fremd", headers=ADMIN_HEADERS).json() == []
    assert client.get(f"{RUNS}/page?request_id=fremd", headers=ADMIN_HEADERS).json()["total"] == 0


def test_agent_run_without_caller_id_has_own_id_and_source(client):
    _agent_setup(client)
    _frage(client, API_HEADERS)
    lauf = client.get(RUNS, headers=ADMIN_HEADERS).json()[0]
    # Without an identifier from the caller the Core books one of its own (ADR-071) — origin not
    # `apps`, so
    # the administration offers no jump to Morfira.
    assert lauf["source"] != "apps"
    assert isinstance(lauf["request_id"], str) and lauf["request_id"]


def test_trace_list_names_the_callers_id(client):
    client.put(
        "/api/v1/admin/settings/tracing_enabled", headers=ADMIN_HEADERS, json={"value": "true"}
    )
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    kennung = str(uuid.uuid4())
    body = {"model": "faq", "messages": [{"role": "user", "content": "Hallo"}]}
    assert (
        client.post(
            "/v1/chat/completions", headers={**AUS_MORFIRA, "X-Request-Id": kennung}, json=body
        ).status_code
        == 200
    )
    assert client.post("/v1/chat/completions", headers=API_HEADERS, json=body).status_code == 200

    spuren = client.get(TRACES, headers=ADMIN_HEADERS).json()
    assert len(spuren) == 2
    # The trace with an identifier names it, the one without stays empty (no jump into the void).
    assert sorted((s["request_id"] or "") for s in spuren) == ["", kennung]
    gefiltert = client.get(f"{TRACES}?request_id={kennung}", headers=ADMIN_HEADERS).json()
    assert [s["request_id"] for s in gefiltert] == [kennung]
