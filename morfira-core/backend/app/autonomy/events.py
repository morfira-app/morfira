"""Event engine: dispatches core events to notification channels,
event_handler plugins and declarative event rules.

Convention (binding): `emit_event` is called AFTER the triggering
transaction has committed — never push state that could still roll back.
Dispatch is failure-tolerant per receiver."""

import logging
import uuid
from collections.abc import Awaitable, Callable
from typing import Any, cast

from sqlalchemy import select

from app.autonomy.event_log import protokolliere
from app.core.errors import ApiError
from app.core.secret_config import effective_config as merge_secret_config
from app.db.database import get_session_factory
from app.db.models import EventRule, NotificationChannel, Plugin
from app.pluginkernel.contracts import EventHandlerPlugin, NotifierPlugin
from app.pluginkernel.registry import get_plugin_registry

logger = logging.getLogger(__name__)

# Core event names (an event_types DB registry can follow if needed).
EVENT_APPROVAL_REQUESTED = "approval.requested"
EVENT_APPROVAL_DECIDED = "approval.decided"
EVENT_APPROVAL_EXECUTED = "approval.executed"
EVENT_RUN_FAILED = "run.failed"
#: ADR-117: an agent asks the person responsible for it — Morfira tells them in the bell.
EVENT_QUESTION_ASKED = "question.asked"
EVENT_BUDGET_WARNING = "budget.warning"
EVENT_BUDGET_EXHAUSTED = "budget.exhausted"
EVENT_SYNC_COMPLETED = "sync.completed"
# K4: The four states for which an operator without an IT department wants to be warned. The
# two upper constants have existed since ADR-009 — they just never had a trigger, and an
# event that never fires is a promise nobody keeps.
EVENT_SYNC_FAILED = "sync.failed"
EVENT_PLUGIN_LOAD_FAILED = "plugin.load_failed"
EVENT_MIGRATION_FAILED = "migration.failed"

#: All core events: every `EVENT_*` constant of this module except the test. Morfira assigns
#: **each** of them (Apps `CORE_EREIGNIS_BEHANDLUNG`, the guard there reads these constants),
#: and `GET /v1/morfira/notifications` names them (ADR-073). Built from the names instead of
#: listed: a second list would be a second place to forget — and would count in
#: `test_betrieb_alarme` as a use, where a trigger is meant.
KERN_EREIGNISSE: tuple[str, ...] = tuple(
    str(wert)
    for name, wert in sorted(globals().items())
    if name.startswith("EVENT_") and name != "EVENT_TEST" and isinstance(wert, str)
)


# A test sends this event. It deliberately stands next to the core events and **not** in
# their list: the channel filter is skipped for the test (see `probe_channel`), otherwise a channel
# with a narrow
# event list could never be tried out — that is, exactly the one one is least
# sure about.
EVENT_TEST = "test"


def _matches(subscribed: list[Any], event: str) -> bool:
    return "*" in subscribed or event in subscribed


async def assert_known_notifier(name: str) -> None:
    """A channel needs an **installed** notifier plugin — otherwise 422 with the known names.

    Until ADR-070 Core created every channel, even with `email` (the bundle help suggested it; the
    plugin is called `smtp`). The channel then stood there idle, every event ended as
    `NOTIFIER_NOT_AVAILABLE` in the log. It is checked against the plugin table, not against the
    loaded instances: an installed but currently disabled plugin is not a typo,
    and whether it loads is told by the channel's test.
    """
    async with get_session_factory()() as session:
        known = sorted(
            (
                await session.execute(
                    select(Plugin.name).where(Plugin.type == NotifierPlugin.contract_type)
                )
            )
            .scalars()
            .all()
        )
    if name not in known:
        raise ApiError(
            422,
            "UNKNOWN_NOTIFIER",
            f"Unknown notifier plugin '{name}' — installed: {', '.join(known) or 'none'}",
        )


#: Notifiers for which Core creates **no new channels** anymore (ADR-073): Morfira delivers
#: core events itself — with login, TLS and OAuth2 on the mail server. Core's sending via
#: `smtp` never logs in (`aiosmtplib.send(hostname, port)`, F3) and does not arrive at
#: M365/Gmail. Existing channels keep running (deprecated, not removed); `webhook` stays allowed.
ABGEKUENDIGTE_NOTIFIER: dict[str, str] = {
    "smtp": (
        "SMTP channels are deprecated: Morfira delivers Core events itself (recipients under "
        "Benachrichtigungen › Empfänger & Alarme). Use a webhook channel for other receivers."
    ),
}


def assert_notifier_not_deprecated(name: str) -> None:
    """New channels with a deprecated notifier are rejected by the Core (422
    `NOTIFIER_DEPRECATED`)."""
    grund = ABGEKUENDIGTE_NOTIFIER.get(name)
    if grund is not None:
        raise ApiError(422, "NOTIFIER_DEPRECATED", grund)


async def send_via_channel(
    channel: NotificationChannel, event: str, payload: dict[str, Any]
) -> None:
    """Send over ONE channel. Raises — the caller decides whether that is fatal.

    `emit_event` swallows every error deliberately (an event must not die on a broken
    recipient). A test wants to know exactly the opposite, so the sending lives here
    without error handling and the tolerance with the caller.
    """
    notifier = get_plugin_registry().get(NotifierPlugin.contract_type, channel.plugin)
    if notifier is None:
        raise ApiError(
            503,
            "NOTIFIER_NOT_AVAILABLE",
            f"Notifier plugin '{channel.plugin}' is not loaded",
        )
    await cast(NotifierPlugin, notifier).send(
        event, payload, merge_secret_config(channel.config, channel.secret_encrypted)
    )


async def probe_channel(channel_id: uuid.UUID) -> dict[str, Any]:
    """Send one test message over a channel and report what happened.

    Response shape as with the MCP test (`app/tools/mcp.py`): a failed attempt is a
    **result**, not a server error — whoever tries out a channel wants to read the reason, not
    a red error page. Only “channel does not exist” remains a 404.
    """
    async with get_session_factory()() as session:
        channel = await session.get(NotificationChannel, channel_id)
    if channel is None:
        raise ApiError(404, "CHANNEL_NOT_FOUND", f"Channel {channel_id} not found")

    payload = {
        "source": "channel-test",
        "channel": channel.name,
        "message": "Testnachricht aus Morfira Core.",
    }
    try:
        await send_via_channel(channel, EVENT_TEST, payload)
    except ApiError as exc:
        # The plugin that is not loaded is the most common case and the only cause the
        # operator can fix themselves — it belongs in the same response, not in a 503.
        return {"ok": False, "error": exc.message[:200]}
    except Exception as exc:
        logger.warning("channel test failed for %r", channel.name, exc_info=True)
        return {"ok": False, "error": str(exc)[:200]}
    return {"ok": True}


async def melde_plugin_ladefehler() -> None:
    """`plugin.load_failed` for everything that was left lying on loading (K4).

    Called **after** `PluginRegistry.load()`, never inside it: there the registry holds its lock,
    and
    the notifier plugins are not yet instantiated at that point — an event would find
    no recipient. The registry writes its failures to `plugins.last_error` anyway; from
    there they are read here.

    An active plugin that does not load is the quietest failure there is: the core keeps running,
    and the capability is simply missing (ADR-023 “active means loaded”).
    """
    try:
        from app.db.models import Plugin

        async with get_session_factory()() as session:
            kaputt = [
                (row.name, row.type, row.last_error)
                for row in (
                    (
                        await session.execute(
                            select(Plugin).where(Plugin.active, Plugin.last_error.is_not(None))
                        )
                    )
                    .scalars()
                    .all()
                )
            ]
        for name, typ, fehler in kaputt:
            await emit_event(
                EVENT_PLUGIN_LOAD_FAILED,
                {"plugin": name, "type": typ, "error": (fehler or "")[:500]},
            )
    except Exception:  # pragma: no cover - an alert must not prevent the start
        logger.warning("failed to report plugin load errors", exc_info=True)


async def emit_event(event: str, payload: dict[str, Any]) -> None:
    """Call only after the triggering transaction committed.

    **Into the log first** (ADR-073), then to channels, handlers and rules: Morfira fetches the
    log and delivers itself — even if not a single channel is waiting here."""
    await protokolliere(event, payload)
    try:
        async with get_session_factory()() as session:
            channels = (
                (
                    await session.execute(
                        select(NotificationChannel).where(NotificationChannel.active)
                    )
                )
                .scalars()
                .all()
            )
            rules = (
                (
                    await session.execute(
                        select(EventRule).where(EventRule.active, EventRule.event == event)
                    )
                )
                .scalars()
                .all()
            )
        registry = get_plugin_registry()
        for channel in channels:
            if not _matches(channel.events or [], event):
                continue
            try:
                await send_via_channel(channel, event, payload)
            except ApiError:
                # Plugin not loaded — `send_via_channel` says so clearly, here it stays
                # a warning: an event does not die on a recipient.
                logger.warning(
                    "notifier plugin %r not loaded (channel %r)", channel.plugin, channel.name
                )
            except Exception:
                logger.warning("notifier %r failed for %r", channel.name, event, exc_info=True)
        for handler in registry.by_type(EventHandlerPlugin.contract_type):
            try:
                await cast(EventHandlerPlugin, handler).handle(event, payload)
            except Exception:
                logger.warning("event handler failed for %r", event, exc_info=True)
        for rule in rules:
            try:
                await _apply_rule(rule, event, payload)
            except Exception:
                logger.warning("event rule %s failed for %r", rule.id, event, exc_info=True)
    except Exception:
        logger.warning("event dispatch failed for %r", event, exc_info=True)


# An event action reacts to a matched rule: (event, payload, rule params).
EventAction = Callable[[str, dict[str, Any], dict[str, Any]], Awaitable[None]]

_EVENT_ACTIONS: dict[str, EventAction] = {}


def register_event_action(name: str, action: EventAction) -> None:
    """Register (or override) a declarative event-rule action by name."""
    _EVENT_ACTIONS[name] = action


def event_action(name: str) -> Callable[[EventAction], EventAction]:
    """Decorator form of `register_event_action`."""

    def wrap(fn: EventAction) -> EventAction:
        register_event_action(name, fn)
        return fn

    return wrap


@event_action("create_task")
async def _create_task_action(event: str, payload: dict[str, Any], params: dict[str, Any]) -> None:
    from app.autonomy.tasks import create_task  # local import (no cycle)

    title = params.get("title") or f"Event: {event}"
    await create_task(
        created_by="event_engine",
        title=title,
        body=str(payload)[:2000],
        assigned_to=params.get("assigned_to"),
    )


@event_action("send_message")
async def _send_message_action(event: str, payload: dict[str, Any], params: dict[str, Any]) -> None:
    from app.autonomy.messages import send_message  # local import (no cycle)

    recipient = params.get("recipient")
    if not recipient:
        logger.warning("send_message event action requires 'recipient' (event %r) — skipped", event)
        return
    await send_message(
        sender="event_engine",
        recipient=recipient,
        subject=params.get("subject") or f"Event: {event}",
        body=params.get("body") or str(payload)[:2000],
    )


PERSONAL_RULE_MESSAGE = (
    "A personal agent does not start on an event: it would run as its person, even if "
    "Morfira has blocked them (ADR-107)"
)


@event_action("run_agent")
async def _run_agent_action(event: str, payload: dict[str, Any], params: dict[str, Any]) -> None:
    """Starts an agent directly on an event (ADR-085) — before, that only went through a
    task and the recipient's next heartbeat, that is, with the delay of its cron.

    The run starts in the background: event delivery never waits for a model. It carries the
    trigger ``event``, is in the run register (cancelable) and is subject to everything that applies
    to
    every run (emergency stop, pause, budget, approvals). A human creates the rule in
    administration."""
    from app.agents.executor import execute_agent  # local: no cycle
    from app.agents.registry import get_agent_registry
    from app.agents.runs import spawn
    from app.core.errors import ApiError
    from app.pluginkernel.contracts import ChatMessage

    name = params.get("agent")
    agent = await get_agent_registry().get(name) if name else None
    if agent is None:
        logger.warning("run_agent event action: unknown agent %r (event %r) — skipped", name, event)
        return
    if agent.owner:
        # ADR-107: even a rule from before the lock, or an agent that only later became personal,
        # starts no run as the person.
        logger.warning("run_agent event action: %r is personal (event %r) — skipped", name, event)
        return
    instruction = params.get("question") or f"React to the event {event}."
    question = f"{instruction}\n\nEvent: {event}\nData: {str(payload)[:2000]}"

    async def run() -> None:
        try:
            await execute_agent(
                agent, [ChatMessage(role="user", content=question)], trigger="event"
            )
        except ApiError as exc:
            logger.info("event run of %r ended: %s", agent.name, exc.code)

    spawn(run())


#: Actions a rule may trigger — and which information they need.
RULE_ACTION_REQUIRED_PARAMS: dict[str, str | None] = {
    "create_task": None,
    "send_message": "recipient",
    "run_agent": "agent",
}


async def _apply_rule(rule: EventRule, event: str, payload: dict[str, Any]) -> None:
    action = _EVENT_ACTIONS.get(rule.action)
    if action is None:
        logger.warning("unknown event rule action %r — skipped", rule.action)
        return
    await action(event, payload, rule.params or {})
