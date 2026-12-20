"""First-party notifier plugins: webhook (HTTP POST) and SMTP e-mail.

Channel config: webhook → {"url": ...}; smtp → {"to": ..., "host": ...,
"port": ..., "from": ...}."""

from typing import Any

from app.pluginkernel.contracts import NotifierPlugin


class WebhookNotifier(NotifierPlugin):
    async def send(
        self, event: str, payload: dict[str, Any], channel_config: dict[str, Any]
    ) -> None:
        import httpx

        url = channel_config.get("url")
        if not url:
            raise ValueError("webhook channel requires 'url'")
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(url, json={"event": event, "payload": payload})
            response.raise_for_status()


class SmtpNotifier(NotifierPlugin):
    async def send(
        self, event: str, payload: dict[str, Any], channel_config: dict[str, Any]
    ) -> None:
        from email.message import EmailMessage

        import aiosmtplib  # lazy

        to = channel_config.get("to")
        host = channel_config.get("host")
        if not to or not host:
            raise ValueError("smtp channel requires 'to' and 'host'")
        message = EmailMessage()
        message["From"] = channel_config.get("from", "morfira-core@localhost")
        message["To"] = to
        message["Subject"] = f"[Morfira Core] {event}"
        message.set_content(str(payload))
        await aiosmtplib.send(message, hostname=host, port=int(channel_config.get("port", 587)))
