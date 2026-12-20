"""Operational metrics for Prometheus scraping (ROADMAP Block 3 — Betrieb).

Deliberately CHEAP: a handful of indexed COUNT(*) gauges + DB liveness, nothing windowed or
aggregated (the human monitoring dashboard covers that via `monitoring_service`). A scrape hits this
every 15–60s, so it must stay light. DB errors degrade to `database_up=False` instead of raising —
a scrape should never 500.
"""

from dataclasses import dataclass, field

from sqlalchemy import Select, func, select

from app.db.database import get_session_factory
from app.db.models import Agent, Approval, Collection, LlmModel, Setup, Task


@dataclass
class Metric:
    name: str
    value: float
    help: str
    labels: dict[str, str] = field(default_factory=dict)


# Cheap inventory/backlog gauges: (metric-suffix, help, select-statement-factory).
_COUNTS: list[tuple[str, str]] = [
    ("llm_models_active", "Aktive LLM-Modelle in der Registry."),
    ("setups", "Konfigurierte Setups (Gateway-Endpunkte)."),
    ("agents_active", "Aktive (nicht gelöschte) Agenten."),
    ("collections_active", "Aktive Knowledge-Collections."),
    ("approvals_pending", "Offene Genehmigungsanfragen für externe Schreibaktionen."),
    ("tasks_open", "Offene Agenten-Aufgaben (Backlog)."),
]


def _statements() -> dict[str, Select[tuple[int]]]:
    return {
        "llm_models_active": select(func.count()).select_from(LlmModel).where(LlmModel.active),
        "setups": select(func.count()).select_from(Setup),
        "agents_active": select(func.count())
        .select_from(Agent)
        .where(Agent.active, Agent.deleted_at.is_(None)),
        "collections_active": select(func.count()).select_from(Collection).where(Collection.active),
        "approvals_pending": select(func.count())
        .select_from(Approval)
        .where(Approval.status == "pending", Approval.deleted_at.is_(None)),
        "tasks_open": select(func.count()).select_from(Task).where(Task.status == "open"),
    }


async def collect_metrics() -> tuple[list[Metric], bool]:
    """Returns (metrics, database_up). On a DB error, `database_up` is False and only the
    liveness gauges are emitted — the endpoint stays 200 so Prometheus keeps scraping."""
    database_up = True
    counts: dict[str, int] = {}
    try:
        statements = _statements()
        async with get_session_factory()() as session:
            for key, stmt in statements.items():
                counts[key] = int((await session.execute(stmt)).scalar() or 0)
    except Exception:
        database_up = False

    metrics: list[Metric] = [
        Metric("morfira_database_up", 1.0 if database_up else 0.0, "Datenbank erreichbar (1/0)."),
    ]
    for suffix, help_text in _COUNTS:
        if suffix in counts:
            metrics.append(Metric(f"morfira_{suffix}", float(counts[suffix]), help_text))
    return metrics, database_up
