"""Event-rule action registry (ADR-009): actions resolve through a
registry, not a type switch — built-ins and custom actions are additive."""

from typing import Any

from app.autonomy.events import _apply_rule, register_event_action
from app.db.models import EventRule


async def test_custom_event_action_invoked():
    seen: dict[str, Any] = {}

    async def _capture(event: str, payload: dict[str, Any], params: dict[str, Any]) -> None:
        seen["event"] = event
        seen["payload"] = payload
        seen["params"] = params

    register_event_action("capture_test", _capture)
    rule = EventRule(event="x.test", action="capture_test", params={"k": "v"})
    await _apply_rule(rule, "x.test", {"foo": 1})

    assert seen["event"] == "x.test"
    assert seen["payload"] == {"foo": 1}
    assert seen["params"] == {"k": "v"}


async def test_unknown_event_action_is_skipped():
    rule = EventRule(event="x", action="does_not_exist", params={})
    # Must not raise — unknown actions are logged and skipped.
    await _apply_rule(rule, "x", {})
