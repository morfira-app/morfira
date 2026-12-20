"""Span tracing: a gateway request records an in-house OTel-shaped span tree (opt-in)."""

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

TRACES = "/api/v1/admin/traces"


def _enable(client) -> None:
    res = client.put(
        "/api/v1/admin/settings/tracing_enabled", headers=ADMIN_HEADERS, json={"value": "true"}
    )
    assert res.status_code == 200, res.text


def _chat(client):
    return client.post(
        "/v1/chat/completions",
        headers=API_HEADERS,
        json={"model": "faq", "messages": [{"role": "user", "content": "Hallo"}]},
    )


def test_no_spans_when_disabled(client):
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    assert _chat(client).status_code == 200
    assert client.get(TRACES, headers=ADMIN_HEADERS).json() == []


def test_gateway_request_records_span_tree(client):
    _enable(client)
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    assert _chat(client).status_code == 200

    traces = client.get(TRACES, headers=ADMIN_HEADERS).json()
    assert len(traces) == 1
    assert traces[0]["name"] == "gateway.request"
    assert traces[0]["spans"] == 2
    trace_id = traces[0]["trace_id"]

    spans = client.get(f"{TRACES}/{trace_id}", headers=ADMIN_HEADERS).json()
    by_name = {s["name"]: s for s in spans}
    assert set(by_name) == {"gateway.request", "llm.complete"}

    root = by_name["gateway.request"]
    llm = by_name["llm.complete"]
    assert root["parent_id"] is None
    assert root["kind"] == "request"
    assert root["attributes"]["setup"] == "faq"
    assert llm["parent_id"] == root["id"]  # the LLM call nests under the request
    assert llm["kind"] == "llm"
    assert llm["attributes"]["tokens_out"] == 5  # from the fake provider


def test_incoming_request_id_is_carried_and_findable(client):
    """Spike V3 (Morfira ADR 0144): the thread across the Apps → Core seam.

    Core had a trace ID that Apps did not know, and Apps a request ID that Core did not
    know — the only link was the time of day. Now the root span carries the caller's
    identifier, and the trace list finds it through that.
    """
    _enable(client)
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")

    res = client.post(
        "/v1/chat/completions",
        headers={**API_HEADERS, "X-Request-Id": "apps-abc-123"},
        json={"model": "faq", "messages": [{"role": "user", "content": "Hallo"}]},
    )
    assert res.status_code == 200
    # The identifier comes back — the caller sees that it arrived.
    assert res.headers.get("X-Request-Id") == "apps-abc-123"

    gefunden = client.get(f"{TRACES}?request_id=apps-abc-123", headers=ADMIN_HEADERS).json()
    assert len(gefunden) == 1
    spans = client.get(f"{TRACES}/{gefunden[0]['trace_id']}", headers=ADMIN_HEADERS).json()
    root = next(s for s in spans if s["parent_id"] is None)
    assert root["attributes"]["request_id"] == "apps-abc-123"
    # Only the root carries it: the identifier belongs to the request, not to every step in it.
    assert all("request_id" not in s["attributes"] for s in spans if s["parent_id"] is not None)

    # A foreign identifier finds nothing.
    assert client.get(f"{TRACES}?request_id=fremd", headers=ADMIN_HEADERS).json() == []


def test_forged_request_id_is_ignored(client):
    """An identifier that does not look like one is not adopted (no log forging)."""
    _enable(client)
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")

    res = client.post(
        "/v1/chat/completions",
        headers={**API_HEADERS, "X-Request-Id": "boese zeile mit leerzeichen"},
        json={"model": "faq", "messages": [{"role": "user", "content": "Hallo"}]},
    )
    assert res.status_code == 200
    assert "X-Request-Id" not in res.headers

    spans = client.get(f"{TRACES}", headers=ADMIN_HEADERS).json()
    trace = client.get(f"{TRACES}/{spans[0]['trace_id']}", headers=ADMIN_HEADERS).json()
    root = next(s for s in trace if s["parent_id"] is None)
    assert "request_id" not in root["attributes"]
