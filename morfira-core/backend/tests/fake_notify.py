"""Fake notifier + event handler plugins for tests."""

from typing import Any

from app.pluginkernel.contracts import EventHandlerPlugin, NotifierPlugin

notified: list[tuple[str, dict, dict]] = []
handled: list[tuple[str, dict]] = []


def reset() -> None:
    notified.clear()
    handled.clear()


class FakeNotifier(NotifierPlugin):
    async def send(
        self, event: str, payload: dict[str, Any], channel_config: dict[str, Any]
    ) -> None:
        notified.append((event, payload, channel_config))


class FakeEventHandler(EventHandlerPlugin):
    async def handle(self, event: str, payload: dict[str, Any]) -> None:
        handled.append((event, payload))
