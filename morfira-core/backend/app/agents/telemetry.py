"""Governance telemetry: per-agent metrics + handoff graph from the durable AgentRun history,
with anomaly alerts (closed-loop surfacing).

AgentRun is always-on (unlike opt-in tracing), so this is a reliable governance view: how often each
agent runs, its error rate, token/latency cost, trigger mix, and how work flows between agents
(handoff graph). Deep per-step detail (which tool, where it failed) comes from the trace spans
(agent.tool) from Schritt 1. Thresholds are caller-supplied so the dashboard can tune them."""

from typing import Any

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import Agent, AgentRun


def aggregate(
    runs: list[dict[str, Any]], *, error_rate_threshold: float = 0.5, min_runs: int = 5
) -> dict[str, Any]:
    """Pure aggregation over run dicts (agent, status, trigger, tokens_in/out, duration_ms,
    agent_path). Handoff edges are counted from root runs only (trigger != 'subagent'), so a single
    request's delegation chain is not double-counted across its per-level rows."""
    per_agent: dict[str, dict[str, Any]] = {}
    handoffs: dict[tuple[str, str], int] = {}
    for run in runs:
        name = run["agent"]
        acc = per_agent.setdefault(
            name,
            {"runs": 0, "errors": 0, "tokens_in": 0, "tokens_out": 0, "duration_ms": 0, "trig": {}},
        )
        acc["runs"] += 1
        if run.get("status") == "error":
            acc["errors"] += 1
        acc["tokens_in"] += run.get("tokens_in", 0) or 0
        acc["tokens_out"] += run.get("tokens_out", 0) or 0
        acc["duration_ms"] += run.get("duration_ms", 0) or 0
        trigger = run.get("trigger") or "chat"
        acc["trig"][trigger] = acc["trig"].get(trigger, 0) + 1
        if trigger != "subagent":
            path = run.get("agent_path") or []
            for source, target in zip(path, path[1:], strict=False):
                handoffs[(source, target)] = handoffs.get((source, target), 0) + 1

    agents: list[dict[str, Any]] = []
    alerts: list[dict[str, Any]] = []
    for name, acc in sorted(per_agent.items()):
        count = acc["runs"]
        error_rate = round(acc["errors"] / count, 3) if count else 0.0
        agents.append(
            {
                "agent": name,
                "runs": count,
                "errors": acc["errors"],
                "error_rate": error_rate,
                "tokens_in": acc["tokens_in"],
                "tokens_out": acc["tokens_out"],
                "avg_duration_ms": round(acc["duration_ms"] / count) if count else 0,
                "by_trigger": acc["trig"],
            }
        )
        if count >= min_runs and error_rate > error_rate_threshold:
            alerts.append(
                {"agent": name, "type": "high_error_rate", "error_rate": error_rate, "runs": count}
            )

    handoff_list = [
        {"from": source, "to": target, "count": count}
        for (source, target), count in sorted(handoffs.items())
    ]
    return {"agents": agents, "handoffs": handoff_list, "alerts": alerts}


async def agent_telemetry(
    *, error_rate_threshold: float = 0.5, min_runs: int = 5, limit: int = 500
) -> dict[str, Any]:
    async with get_session_factory()() as session:
        names = dict((await session.execute(select(Agent.id, Agent.name))).tuples().all())
        rows = list(
            (
                await session.execute(
                    select(AgentRun).order_by(AgentRun.created_at.desc()).limit(max(1, limit))
                )
            )
            .scalars()
            .all()
        )
    runs = [
        {
            "agent": names.get(row.agent_id, str(row.agent_id)),
            "status": row.status,
            "trigger": row.trigger,
            "tokens_in": row.tokens_in,
            "tokens_out": row.tokens_out,
            "duration_ms": row.duration_ms,
            "agent_path": row.agent_path or [],
        }
        for row in rows
    ]
    return aggregate(runs, error_rate_threshold=error_rate_threshold, min_runs=min_runs)
