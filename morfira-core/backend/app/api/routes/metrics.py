"""Prometheus metrics endpoint (ROADMAP Block 3 — Betrieb).

Unauthenticated like `/health` (the backend is not published externally — it sits behind the
frontend proxy, scraped from within the deployment). Hand-rolled exposition format → no extra
dependency (sovereign by default), only non-sensitive operational gauges.
"""

from fastapi import APIRouter, Request
from fastapi.responses import PlainTextResponse

from app.db.metrics_service import Metric, collect_metrics

router = APIRouter(tags=["system"])

# Prometheus text exposition content type (version 0.0.4).
_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8"


def _labels(metric: Metric) -> str:
    if not metric.labels:
        return ""
    inner = ",".join(f'{key}="{value}"' for key, value in metric.labels.items())
    return "{" + inner + "}"


def render(metrics: list[Metric], version: str) -> str:
    """Render gauges in the Prometheus text exposition format (HELP + TYPE + sample per metric)."""
    lines: list[str] = [
        "# HELP morfira_up Backend-Prozess antwortet (1).",
        "# TYPE morfira_up gauge",
        "morfira_up 1",
        "# HELP morfira_build_info Build-Information (version als Label).",
        "# TYPE morfira_build_info gauge",
        f'morfira_build_info{{version="{version}"}} 1',
    ]
    for metric in metrics:
        lines.append(f"# HELP {metric.name} {metric.help}")
        lines.append(f"# TYPE {metric.name} gauge")
        lines.append(f"{metric.name}{_labels(metric)} {metric.value:g}")
    return "\n".join(lines) + "\n"


@router.get("/metrics")
async def metrics(request: Request) -> PlainTextResponse:
    collected, _database_up = await collect_metrics()
    return PlainTextResponse(render(collected, request.app.version), media_type=_CONTENT_TYPE)
