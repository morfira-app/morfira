"""Activity and figures of the agents for Morfira's cockpit (ADR-113).

Up to here a run was visible per agent (the last 200, no period), and figures only behind the admin
key, computed over the last 500 runs of the whole instance. Whoever is responsible for an agent, or
manages its app, had neither.

Three reads, all from what is already booked:

- :func:`list_activity` — runs across agents, with period, filters and paging.
- :func:`agent_metrics` — figures per agent for a period.
- :func:`agent_queue` — what is waiting at each agent right now.

**Whom a row is shown to is decided by Morfira** (ADR-086) and arrives here as a :class:`Scope`.
Two rules are the Core's own, because they hold for every caller:

- **Figures are per agent, never per person.** No figure is grouped by ``started_by``.
- **A personal agent belongs to its person.** Its runs and figures appear only for its owner
  (``Scope.personal_of``) — otherwise "figures of the agent" would be figures of a human.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from datetime import time as dt_time
from typing import Any

from sqlalchemy import and_, case, func, or_, select

from app.agents import autonomy
from app.agents.run_values import (
    RUN_STATUSES,
    RUN_TRIGGERS,
    STATUS_CANCELLED,
    STATUS_ERROR,
    STATUS_OK,
    TRIGGER_SUBAGENT,
)
from app.autonomy.approval_rules import DECIDED_PREFIX
from app.autonomy.usage import COST_CURRENCY, cost_of, price_maps
from app.db.database import get_session_factory
from app.db.models import (
    Agent,
    AgentQuestion,
    AgentRun,
    Approval,
    Message,
    Task,
    ToolExecution,
)
from app.db.monitoring_service import _run_dict

#: Without a period, the figures cover this many days.
DEFAULT_DAYS = 30
#: Approvals are human-paced; this many rows of a period are read at most.
APPROVAL_ROWS_MAX = 20000
#: Decisions that no human took: a rule (ADR-087) or the system (withdrawn on cancel, expiry).
_SYSTEM_PREFIX = "system:"


@dataclass(frozen=True)
class Scope:
    """Which agents and runs a call may see — set by Morfira, applied here.

    - ``agents``/``app`` narrow to named agents and to one app.
    - ``visible_to`` restricts **runs** to what a person oversees: started by her, under her
      responsibility at the time, or of an agent of an app she manages (``visible_apps``).
      ``None`` = no restriction (an instance admin).
    - ``personal_of``: the person whose own personal agents are included.
    """

    agents: tuple[str, ...] | None = None
    app: str | None = None
    visible_to: str | None = None
    visible_apps: tuple[str, ...] = ()
    personal_of: str | None = None


def _agent_conditions(scope: Scope) -> list[Any]:
    conditions: list[Any] = [
        or_(Agent.owner.is_(None), Agent.owner == scope.personal_of)
        if scope.personal_of
        else Agent.owner.is_(None)
    ]
    if scope.agents is not None:
        conditions.append(Agent.name.in_(scope.agents))
    if scope.app:
        conditions.append(Agent.app_slug == scope.app)
    return conditions


def _run_conditions(scope: Scope) -> list[Any]:
    conditions = _agent_conditions(scope)
    if scope.visible_to is not None:
        seen = [AgentRun.responsible == scope.visible_to, AgentRun.started_by == scope.visible_to]
        if scope.visible_apps:
            seen.append(Agent.app_slug.in_(scope.visible_apps))
        conditions.append(or_(*seen))
    return conditions


def _utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def window(since: datetime | None, until: datetime | None) -> tuple[datetime, datetime]:
    """The period of a read: ``until`` defaults to now, ``since`` to :data:`DEFAULT_DAYS` before."""
    end = _utc(until) if until is not None else datetime.now(UTC)
    start = _utc(since) if since is not None else end - timedelta(days=DEFAULT_DAYS)
    return start, end


def _count_if(condition: Any) -> Any:
    return func.coalesce(func.sum(case((condition, 1), else_=0)), 0)


# ── Activity ────────────────────────────────────────────────────────────────────────────────


async def list_activity(
    scope: Scope,
    *,
    since: datetime | None = None,
    until: datetime | None = None,
    status: str | None = None,
    trigger: str | None = None,
    include_subagents: bool = False,
    include_content: bool = True,
    include_dry_runs: bool = False,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """Runs across agents, newest first, with the matching total.

    A row is one run. ``include_subagents`` adds the rows of delegated levels (each level books
    itself); without it the list reads as "what was asked of the agents". ``include_content=False``
    leaves out question and answer — for a caller who may see **that** something ran, not what.
    Dry runs (ADR-114) are left out unless asked for: the list reads as what the agents did, and a
    rehearsal did nothing.
    """
    start, end = window(since, until)
    conditions = [
        AgentRun.created_at >= start,
        AgentRun.created_at <= end,
        *_run_conditions(scope),
    ]
    if status:
        conditions.append(AgentRun.status == status)
    if trigger:
        conditions.append(AgentRun.trigger == trigger)
    elif not include_subagents:
        conditions.append(AgentRun.trigger != TRIGGER_SUBAGENT)
    if not include_dry_runs:
        conditions.append(AgentRun.dry_run.is_(False))

    async with get_session_factory()() as session:
        total = (
            await session.execute(
                select(func.count())
                .select_from(AgentRun)
                .join(Agent, Agent.id == AgentRun.agent_id)
                .where(*conditions)
            )
        ).scalar_one()
        rows = (
            await session.execute(
                select(AgentRun, Agent.name, Agent.app_slug)
                .join(Agent, Agent.id == AgentRun.agent_id)
                .where(*conditions)
                .order_by(AgentRun.created_at.desc(), AgentRun.id)
                .limit(max(1, min(limit, 200)))
                .offset(max(0, offset))
            )
        ).all()
        approvals = await _approvals_by_run(session, [run for run, _, _ in rows])

    items: list[dict[str, Any]] = []
    for run, name, app_slug in rows:
        item = _run_dict(run, name)
        if not include_content:
            item["question"] = None
            item["answer"] = None
        item["app_slug"] = app_slug
        item["approvals"] = approvals.get(str(run.id), {})
        items.append(item)
    return {
        "since": start.isoformat(),
        "until": end.isoformat(),
        "total": int(total),
        "items": items,
    }


async def _approvals_by_run(session: Any, page: list[AgentRun]) -> dict[str, dict[str, int]]:
    """Approvals requested in the runs of one page, counted by status.

    An approval names its run in the payload (ADR-085), not in a column — so the rows since the
    oldest run of the page are read and matched here. Approvals are human-paced; that stays small.
    A run is booked when it **ends**, its approvals arise while it runs: the search starts at the
    run's beginning (booking time minus duration), with a minute of slack for clock resolution.
    """
    if not page:
        return {}
    wanted = {str(run.id) for run in page}
    begins = [
        _utc(run.created_at) - timedelta(milliseconds=run.duration_ms or 0)
        for run in page
        if run.created_at is not None
    ]
    if not begins:
        return {}
    oldest = min(begins) - timedelta(minutes=1)
    rows = (
        await session.execute(
            select(Approval.payload, Approval.status)
            .where(Approval.deleted_at.is_(None), Approval.created_at >= oldest)
            .limit(APPROVAL_ROWS_MAX)
        )
    ).all()
    counted: dict[str, dict[str, int]] = {}
    for payload, status in rows:
        run_id = str((payload or {}).get("run_id") or "")
        if run_id in wanted:
            per_run = counted.setdefault(run_id, {})
            per_run[status] = per_run.get(status, 0) + 1
    return counted


# ── Figures ─────────────────────────────────────────────────────────────────────────────────


def _empty(agent: Agent) -> dict[str, Any]:
    return {
        "agent": agent.name,
        "app_slug": agent.app_slug,
        "responsible": agent.responsible,
        "active": bool(agent.active),
        "paused": bool(agent.paused),
        "personal": agent.owner is not None,
        # Root runs: what was asked of this agent. Delegated: what a parent handed down.
        "runs": 0,
        "delegated_runs": 0,
        "by_status": dict.fromkeys(RUN_STATUSES, 0),
        "by_trigger": {},
        "error_rate": None,
        "cancel_rate": None,
        "tokens_in": 0,
        "tokens_out": 0,
        # Tokens at the price of the agent's model — the same prices as budget and cost overview
        # (ADR-070). ``None`` = no price known: a model without one, or no model of its own (a
        # personal agent takes its template's). Unknown is not zero.
        "cost": None,
        "avg_duration_ms": None,
        "max_duration_ms": None,
        # Successful root runs whose tool count is known, and how many of them called none.
        "runs_tool_calls_known": 0,
        "runs_without_tools": 0,
        # Runs of an agent with an output schema, and how many matched it.
        "output_checked": 0,
        "output_valid": 0,
        "finish_reasons": {},
        "tools": [],
        "approvals": {
            "total": 0,
            "by_status": {},
            "by_rule": 0,
            "avg_decision_seconds": None,
        },
        "interventions": {"cancelled": 0, "rejected": 0, "rate": None},
        "budget": {"tokens_today": 0, "max_tokens_per_day": agent.max_tokens_per_day},
        "last_run": None,
        # ADR-119: how far it acts on its own (derived, never set) and which rule has earned itself.
        "autonomy": None,
        "rule_suggestions": [],
        # ADR-119: feedback of the people who started a run — per agent, never per person (E5).
        "ratings": {"up": 0, "down": 0},
        "helpful_rate": None,
    }


async def agent_metrics(
    scope: Scope, *, since: datetime | None = None, until: datetime | None = None
) -> dict[str, Any]:
    """Figures per agent for a period — every agent of the scope, also one that did not run."""
    start, end = window(since, until)
    in_window = and_(AgentRun.created_at >= start, AgentRun.created_at <= end)
    agent_conditions = [Agent.deleted_at.is_(None), *_agent_conditions(scope)]
    if scope.agents is None:
        # A template is a pattern, not a worker: in the fleet it would be a row of zeros. Whoever
        # names it gets it.
        agent_conditions.append(Agent.is_template.is_(False))
    is_root = AgentRun.trigger != TRIGGER_SUBAGENT
    start_of_day = datetime.combine(datetime.now(UTC).date(), dt_time.min, tzinfo=UTC)

    async with get_session_factory()() as session:
        agents = (
            (await session.execute(select(Agent).where(*agent_conditions).order_by(Agent.name)))
            .scalars()
            .all()
        )
        by_name = {agent.name: _empty(agent) for agent in agents}
        if not by_name:
            return _answer(start, end, [], [])
        ids = [agent.id for agent in agents]
        names = {agent.id: agent.name for agent in agents}
        _, price_by_model = await price_maps(session)
        prices = {
            agent.name: price_by_model[agent.model_id]
            for agent in agents
            if agent.model_id in price_by_model
        }
        # ADR-114: figures are about what the agent did — a dry run did nothing. Its tokens stay in
        # today's budget below, because they were really spent.
        in_scope = and_(AgentRun.agent_id.in_(ids), in_window, AgentRun.dry_run.is_(False))

        grouped = (
            await session.execute(
                select(
                    AgentRun.agent_id,
                    AgentRun.status,
                    AgentRun.trigger,
                    func.count(),
                    func.coalesce(func.sum(AgentRun.tokens_in), 0),
                    func.coalesce(func.sum(AgentRun.tokens_out), 0),
                    func.coalesce(func.sum(AgentRun.duration_ms), 0),
                    func.coalesce(func.max(AgentRun.duration_ms), 0),
                    _count_if(AgentRun.output_valid.is_(True)),
                    _count_if(AgentRun.output_valid.is_(False)),
                    _count_if(AgentRun.tool_calls == 0),
                    _count_if(AgentRun.tool_calls.is_not(None)),
                )
                .where(in_scope)
                .group_by(AgentRun.agent_id, AgentRun.status, AgentRun.trigger)
            )
        ).all()
        reasons = (
            await session.execute(
                select(AgentRun.agent_id, AgentRun.finish_reason, func.count())
                .where(in_scope, is_root, AgentRun.finish_reason.is_not(None))
                .group_by(AgentRun.agent_id, AgentRun.finish_reason)
            )
        ).all()
        tools = (
            await session.execute(
                select(
                    AgentRun.agent_id,
                    ToolExecution.tool_name,
                    func.count(),
                    _count_if(ToolExecution.status != STATUS_OK),
                    func.coalesce(func.sum(ToolExecution.duration_ms), 0),
                )
                .join(AgentRun, AgentRun.id == ToolExecution.run_id)
                .where(in_scope)
                .group_by(AgentRun.agent_id, ToolExecution.tool_name)
            )
        ).all()
        # The last run of **any** kind: an agent that only works when a parent delegates to it has
        # run too — "never" beside it would be wrong (seen on the live copy: two sub-agents).
        latest_at = (
            select(AgentRun.agent_id, func.max(AgentRun.created_at).label("at"))
            .where(in_scope)
            .group_by(AgentRun.agent_id)
            .subquery()
        )
        latest = (
            (
                await session.execute(
                    select(AgentRun)
                    .join(
                        latest_at,
                        and_(
                            AgentRun.agent_id == latest_at.c.agent_id,
                            AgentRun.created_at == latest_at.c.at,
                        ),
                    )
                    # The same rows as the subquery: a dry run booked in the same instant as the
                    # last real one must not take its place (ADR-114).
                    .where(in_scope)
                    # Runs booked in the same instant: the same one wins as in the activity list
                    # (`created_at` descending, then `id`) — otherwise "last run" here and the
                    # first row there could name two different runs.
                    .order_by(AgentRun.id)
                )
            )
            .scalars()
            .all()
        )
        today = (
            await session.execute(
                select(
                    AgentRun.agent_id,
                    func.coalesce(func.sum(AgentRun.tokens_in + AgentRun.tokens_out), 0),
                )
                .where(AgentRun.agent_id.in_(ids), AgentRun.created_at >= start_of_day)
                .group_by(AgentRun.agent_id)
            )
        ).all()
        day = func.date(AgentRun.created_at)
        timeline = (
            await session.execute(
                select(
                    day,
                    _count_if(is_root),
                    _count_if(and_(is_root, AgentRun.status == STATUS_ERROR)),
                    _count_if(and_(is_root, AgentRun.status == STATUS_CANCELLED)),
                    func.coalesce(func.sum(AgentRun.tokens_in + AgentRun.tokens_out), 0),
                )
                .where(in_scope)
                .group_by(day)
                .order_by(day)
            )
        ).all()
        approval_rows = (
            await session.execute(
                select(
                    Approval.requester,
                    Approval.status,
                    Approval.decided_by,
                    Approval.created_at,
                    Approval.decided_at,
                    Approval.payload,
                )
                .where(
                    Approval.deleted_at.is_(None),
                    Approval.created_at >= start,
                    Approval.created_at <= end,
                    Approval.requester.in_(list(by_name)),
                )
                .limit(APPROVAL_ROWS_MAX)
            )
        ).all()
        rated = (
            await session.execute(
                select(AgentRun.agent_id, AgentRun.rating, func.count())
                .where(in_scope, AgentRun.rating.is_not(None))
                .group_by(AgentRun.agent_id, AgentRun.rating)
            )
        ).all()
        rejected_runs = {
            str((payload or {}).get("run_id") or ""): requester
            for requester, status, _, _, _, payload in approval_rows
            if status == "rejected" and (payload or {}).get("run_id")
        }
        cancelled_ids: set[str] = set()
        if rejected_runs:
            cancelled_ids = {
                str(run_id)
                for run_id in (
                    await session.execute(
                        select(AgentRun.id).where(
                            AgentRun.status == STATUS_CANCELLED,
                            AgentRun.agent_id.in_(ids),
                            in_window,
                        )
                    )
                ).scalars()
            }

    durations: dict[str, list[int]] = {name: [0, 0] for name in by_name}  # sum, max (root runs)
    for (
        agent_id,
        status,
        trigger,
        count,
        tokens_in,
        tokens_out,
        duration,
        longest,
        valid,
        invalid,
        without_tools,
        tools_known,
    ) in grouped:
        entry = by_name[names[agent_id]]
        entry["by_trigger"][trigger] = entry["by_trigger"].get(trigger, 0) + int(count)
        entry["tokens_in"] += int(tokens_in)
        entry["tokens_out"] += int(tokens_out)
        entry["output_checked"] += int(valid) + int(invalid)
        entry["output_valid"] += int(valid)
        if trigger == TRIGGER_SUBAGENT:
            entry["delegated_runs"] += int(count)
            continue
        entry["runs"] += int(count)
        entry["by_status"][status] = entry["by_status"].get(status, 0) + int(count)
        totals = durations[names[agent_id]]
        totals[0] += int(duration)
        totals[1] = max(totals[1], int(longest))
        if status == STATUS_OK:
            entry["runs_tool_calls_known"] += int(tools_known)
            entry["runs_without_tools"] += int(without_tools)

    for agent_id, reason, count in reasons:
        by_name[names[agent_id]]["finish_reasons"][reason] = int(count)
    for agent_id, tool, calls, errors, duration in tools:
        by_name[names[agent_id]]["tools"].append(
            {
                "tool": tool,
                "calls": int(calls),
                "errors": int(errors),
                "avg_duration_ms": round(int(duration) / int(calls)) if calls else None,
            }
        )
    for run in latest:
        entry = by_name[names[run.agent_id]]
        if entry["last_run"] is None:  # same instant: the first by `id` stands (see the query)
            entry["last_run"] = {
                "id": str(run.id),
                "at": run.created_at.isoformat() if run.created_at else None,
                "status": run.status,
                "trigger": run.trigger,
                "finish_reason": run.finish_reason,
            }
    for agent_id, tokens in today:
        by_name[names[agent_id]]["budget"]["tokens_today"] = int(tokens)

    decision_seconds: dict[str, list[float]] = {}
    for requester, status, decided_by, created_at, decided_at, _ in approval_rows:
        approvals = by_name[requester]["approvals"]
        approvals["total"] += 1
        approvals["by_status"][status] = approvals["by_status"].get(status, 0) + 1
        decider = decided_by or ""
        if decider.startswith(DECIDED_PREFIX):
            approvals["by_rule"] += 1
        elif decider and not decider.startswith(_SYSTEM_PREFIX) and created_at and decided_at:
            decision_seconds.setdefault(requester, []).append(
                max(0.0, (_utc(decided_at) - _utc(created_at)).total_seconds())
            )
    for requester, seconds in decision_seconds.items():
        by_name[requester]["approvals"]["avg_decision_seconds"] = round(sum(seconds) / len(seconds))
    for run_id, requester in rejected_runs.items():
        if run_id not in cancelled_ids:  # a run that was also cancelled counts once
            by_name[requester]["interventions"]["rejected"] += 1

    levels = await autonomy.autonomy_levels(names)
    asked: dict[str, list[tuple[str, str | None, str | None]]] = {}
    for requester, status, decided_by, _, _, payload in approval_rows:
        asked.setdefault(requester, []).append(
            (str((payload or {}).get("tool") or ""), status, decided_by)
        )
    for agent_id, info in levels.items():
        entry = by_name[names[agent_id]]
        entry["autonomy"] = {k: info[k] for k in ("level", "outward_tools", "rules")}
        entry["rule_suggestions"] = autonomy.rule_suggestions(
            asked.get(names[agent_id], []), info["rule_tools"], info["labels"]
        )
    for agent_id, rating, count in rated:
        ratings = by_name[names[agent_id]]["ratings"]
        ratings["up" if rating > 0 else "down"] += int(count)

    for name, entry in by_name.items():
        entry["tools"].sort(key=lambda t: (-t["calls"], t["tool"]))
        rated_total = entry["ratings"]["up"] + entry["ratings"]["down"]
        if rated_total:
            entry["helpful_rate"] = round(entry["ratings"]["up"] / rated_total, 3)
        if name in prices:
            entry["cost"] = round(cost_of(entry["tokens_in"], entry["tokens_out"], prices[name]), 6)
        runs = entry["runs"]
        cancelled = entry["by_status"].get(STATUS_CANCELLED, 0)
        entry["interventions"]["cancelled"] = cancelled
        if runs:
            entry["error_rate"] = round(entry["by_status"].get(STATUS_ERROR, 0) / runs, 3)
            entry["cancel_rate"] = round(cancelled / runs, 3)
            entry["avg_duration_ms"] = round(durations[name][0] / runs)
            entry["max_duration_ms"] = durations[name][1]
            entry["interventions"]["rate"] = round(
                (cancelled + entry["interventions"]["rejected"]) / runs, 3
            )

    days = [
        {
            "day": str(when),
            "runs": int(runs),
            "errors": int(errors),
            "cancelled": int(cancelled),
            "tokens": int(tokens),
        }
        for when, runs, errors, cancelled, tokens in timeline
    ]
    return _answer(start, end, list(by_name.values()), days)


def _answer(
    start: datetime, end: datetime, agents: list[dict[str, Any]], days: list[dict[str, Any]]
) -> dict[str, Any]:
    runs = sum(a["runs"] for a in agents)
    errors = sum(a["by_status"].get(STATUS_ERROR, 0) for a in agents)
    cancelled = sum(a["by_status"].get(STATUS_CANCELLED, 0) for a in agents)
    return {
        "since": start.isoformat(),
        "until": end.isoformat(),
        # The whole value sets (ADR-113) — a caller offers filters from them, not from a guess.
        "statuses": list(RUN_STATUSES),
        "triggers": list(RUN_TRIGGERS),
        "totals": {
            "agents": len(agents),
            "runs": runs,
            "errors": errors,
            "cancelled": cancelled,
            "error_rate": round(errors / runs, 3) if runs else None,
            "tokens_in": sum(a["tokens_in"] for a in agents),
            "tokens_out": sum(a["tokens_out"] for a in agents),
            # Only what has a price; `cost_unknown` counts the agents without one.
            "cost": round(sum(a["cost"] for a in agents if a["cost"] is not None), 6),
            "cost_unknown": sum(1 for a in agents if a["cost"] is None),
            "currency": COST_CURRENCY,
            "approvals": sum(a["approvals"]["total"] for a in agents),
            "approvals_by_rule": sum(a["approvals"]["by_rule"] for a in agents),
        },
        "agents": agents,
        "timeline": days,
    }


# ── What is waiting ─────────────────────────────────────────────────────────────────────────

#: Open tasks are read to find the next one per agent; more than this many are not looked at.
QUEUE_TASKS_MAX = 2000


async def agent_queue(scope: Scope) -> dict[str, Any]:
    """What is waiting at each agent right now — the look ahead (ADR-113, gap T2).

    Per agent: tasks it still has to work on and the one its next cycle takes (the oldest open
    one, as heartbeat phase C does), unread messages, approvals waiting for a human, and its runs
    that are running. Counts and titles, no bodies: a task or message body is content, and this
    read is an overview. Templates are left out as in the figures; an agent with nothing waiting
    appears with zeros.
    """
    from app.agents import runs

    conditions = [Agent.deleted_at.is_(None), *_agent_conditions(scope)]
    if scope.agents is None:
        conditions.append(Agent.is_template.is_(False))
    async with get_session_factory()() as session:
        names = list(
            (await session.execute(select(Agent.name).where(*conditions).order_by(Agent.name)))
            .scalars()
            .all()
        )
        queue: dict[str, dict[str, Any]] = {
            name: {
                "agent": name,
                "tasks_open": 0,
                "tasks_in_progress": 0,
                "next_task": None,
                "messages_unread": 0,
                "approvals_pending": 0,
                # ADR-117: questions of the agent waiting for its responsible person.
                "questions_open": 0,
                "running": [],
            }
            for name in names
        }
        if not queue:
            return {"agents": []}
        task_counts = (
            await session.execute(
                select(Task.assigned_to, Task.status, func.count())
                .where(Task.assigned_to.in_(names), Task.status.in_(("open", "in_progress")))
                .group_by(Task.assigned_to, Task.status)
            )
        ).all()
        open_tasks = (
            await session.execute(
                select(Task.id, Task.assigned_to, Task.title, Task.created_at)
                .where(Task.assigned_to.in_(names), Task.status == "open")
                .order_by(Task.created_at, Task.id)
                .limit(QUEUE_TASKS_MAX)
            )
        ).all()
        unread = (
            await session.execute(
                select(Message.recipient, func.count())
                .where(Message.recipient.in_(names), Message.read_at.is_(None))
                .group_by(Message.recipient)
            )
        ).all()
        pending = (
            await session.execute(
                select(Approval.requester, func.count())
                .where(
                    Approval.requester.in_(names),
                    Approval.status == "pending",
                    Approval.deleted_at.is_(None),
                )
                .group_by(Approval.requester)
            )
        ).all()
        asked = (
            await session.execute(
                select(Agent.name, func.count())
                .join(AgentQuestion, AgentQuestion.agent_id == Agent.id)
                .where(Agent.name.in_(names), AgentQuestion.status == "open")
                .group_by(Agent.name)
            )
        ).all()

    for assigned_to, status, count in task_counts:
        key = "tasks_open" if status == "open" else "tasks_in_progress"
        queue[assigned_to][key] = int(count)
    for task_id, assigned_to, title, created_at in open_tasks:
        if queue[assigned_to]["next_task"] is None:
            queue[assigned_to]["next_task"] = {
                "id": str(task_id),
                "title": title,
                "created_at": created_at.isoformat() if created_at else None,
            }
    for recipient, count in unread:
        queue[recipient]["messages_unread"] = int(count)
    for requester, count in pending:
        queue[requester]["approvals_pending"] = int(count)
    for name, count in asked:
        queue[name]["questions_open"] = int(count)
    for run in runs.list_active():
        if run["agent"] in queue:
            queue[run["agent"]]["running"].append(run)
    return {"agents": list(queue.values())}
