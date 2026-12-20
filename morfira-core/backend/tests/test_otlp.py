"""OTLP export of in-house spans: payload shape (pure) + the opt-in export wiring."""

import uuid

import app.tracing.otlp as otlp_module
from app.tracing.otlp import build_otlp_payload
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup


def test_build_otlp_payload_shape():
    trace_id, span_id, parent_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    spans = [
        {
            "trace_id": trace_id,
            "span_id": span_id,
            "parent_id": parent_id,
            "name": "llm.complete",
            "kind": "llm",
            "status": "ok",
            "attributes": {"model": "x", "tokens_out": 5},
            "start_unix_nano": 1000,
            "end_unix_nano": 2000,
        }
    ]
    payload = build_otlp_payload(spans)
    otlp_span = payload["resourceSpans"][0]["scopeSpans"][0]["spans"][0]
    assert otlp_span["traceId"] == trace_id.hex  # 32 hex
    assert otlp_span["spanId"] == span_id.hex[:16]  # 16 hex
    assert otlp_span["parentSpanId"] == parent_id.hex[:16]
    assert otlp_span["kind"] == 3  # CLIENT
    assert otlp_span["status"]["code"] == 1
    attrs = {attr["key"]: attr["value"] for attr in otlp_span["attributes"]}
    assert attrs["model"] == {"stringValue": "x"}
    assert attrs["tokens_out"] == {"intValue": "5"}


def test_error_span_maps_to_status_error():
    spans = [
        {
            "trace_id": uuid.uuid4(),
            "span_id": uuid.uuid4(),
            "parent_id": None,
            "name": "boom",
            "kind": "request",
            "status": "error",
            "attributes": {},
            "start_unix_nano": 0,
            "end_unix_nano": 1,
        }
    ]
    otlp_span = build_otlp_payload(spans)["resourceSpans"][0]["scopeSpans"][0]["spans"][0]
    assert otlp_span["status"]["code"] == 2
    assert "parentSpanId" not in otlp_span


def test_trace_is_exported_to_otlp_when_configured(client, monkeypatch):
    captured: list[tuple[str, list]] = []

    async def _fake_export(endpoint, spans):
        captured.append((endpoint, spans))

    monkeypatch.setattr(otlp_module, "export_spans", _fake_export)

    for key, value in (
        ("tracing_enabled", "true"),
        ("tracing_otlp_endpoint", "http://collector:4318"),
    ):
        client.put(f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value})

    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    res = client.post(
        "/v1/chat/completions",
        headers=API_HEADERS,
        json={"model": "faq", "messages": [{"role": "user", "content": "Hallo"}]},
    )
    assert res.status_code == 200

    assert len(captured) == 1
    endpoint, spans = captured[0]
    assert endpoint == "http://collector:4318"
    assert {span["name"] for span in spans} == {"gateway.request", "llm.complete"}


def test_no_export_without_endpoint(client, monkeypatch):
    captured: list = []

    async def _fake_export(endpoint, spans):
        captured.append(spans)

    monkeypatch.setattr(otlp_module, "export_spans", _fake_export)
    client.put(
        "/api/v1/admin/settings/tracing_enabled", headers=ADMIN_HEADERS, json={"value": "true"}
    )
    setup_fake_model(client)
    create_setup(client, "faq", mode="passthrough")
    client.post(
        "/v1/chat/completions",
        headers=API_HEADERS,
        json={"model": "faq", "messages": [{"role": "user", "content": "Hallo"}]},
    )
    assert captured == []  # tracing on, but no OTLP endpoint → no export
