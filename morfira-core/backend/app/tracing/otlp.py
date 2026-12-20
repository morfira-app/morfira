"""Optional OTLP/HTTP (JSON) export for in-house spans — opt-in via ``tracing_otlp_endpoint``.

By default tracing stays sovereign in the DB; when the operator points ``tracing_otlp_endpoint`` at
their own OpenTelemetry collector, each trace's spans are additionally POSTed in the OTLP/JSON wire
format (no opentelemetry SDK dependency — just the documented shape). Best-effort: an export failure
is logged and never breaks the traced request."""

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)

# OTel SpanKind: 1 INTERNAL, 2 SERVER, 3 CLIENT — our kinds mapped onto the closest.
_KIND_CODES = {"internal": 1, "request": 2, "llm": 3, "retrieval": 3, "tool": 3}


def _attr_value(value: Any) -> dict[str, Any]:
    if isinstance(value, bool):
        return {"boolValue": value}
    if isinstance(value, int):
        return {"intValue": str(value)}
    if isinstance(value, float):
        return {"doubleValue": value}
    return {"stringValue": str(value)}


def build_otlp_payload(
    spans: list[dict[str, Any]], service_name: str = "morfira-core"
) -> dict[str, Any]:
    """Build an OTLP/JSON ExportTraceServiceRequest from span records."""
    otlp_spans: list[dict[str, Any]] = []
    for span in spans:
        out: dict[str, Any] = {
            "traceId": span["trace_id"].hex,  # 16 bytes → 32 hex
            "spanId": span["span_id"].hex[:16],  # OTLP span id is 8 bytes → 16 hex
            "name": span["name"],
            "kind": _KIND_CODES.get(span["kind"], 1),
            "startTimeUnixNano": str(span["start_unix_nano"]),
            "endTimeUnixNano": str(span["end_unix_nano"]),
            "attributes": [
                {"key": key, "value": _attr_value(value)}
                for key, value in (span.get("attributes") or {}).items()
            ],
            "status": {"code": 2 if span.get("status") == "error" else 1},
        }
        if span.get("parent_id") is not None:
            out["parentSpanId"] = span["parent_id"].hex[:16]
        otlp_spans.append(out)
    return {
        "resourceSpans": [
            {
                "resource": {
                    "attributes": [{"key": "service.name", "value": {"stringValue": service_name}}]
                },
                "scopeSpans": [{"scope": {"name": service_name}, "spans": otlp_spans}],
            }
        ]
    }


async def export_spans(endpoint: str, spans: list[dict[str, Any]]) -> None:
    """POST a trace's spans to an OTLP/HTTP collector (best-effort; never raises)."""
    if not spans:
        return
    url = endpoint.rstrip("/") + "/v1/traces"
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            await client.post(
                url, json=build_otlp_payload(spans), headers={"Content-Type": "application/json"}
            )
    except Exception:  # export is best-effort — never break the traced request
        logger.warning("OTLP span export to %r failed", endpoint, exc_info=True)
