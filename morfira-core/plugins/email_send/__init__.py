"""First-party tool: send an e-mail (EXTERNAL_WRITE — always runs through
the approval workflow; the dispatcher executes it after human approval).

Guards: recipient domain whitelist (empty = deny all), hourly rate cap,
SMTP settings from runtime settings."""

import time
from collections import deque
from email.utils import getaddresses
from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)

_sent_timestamps: deque[float] = deque()


async def _deliver(host: str, port: int, sender: str, to: str, subject: str, body: str) -> None:
    """Actual SMTP delivery (monkeypatched in tests)."""
    from email.message import EmailMessage

    import aiosmtplib  # lazy

    message = EmailMessage()
    message["From"] = sender
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)
    await aiosmtplib.send(message, hostname=host, port=port)


def recipient_domains_blocked(to: str, whitelist: list[str]) -> str | None:
    """Checks **every** recipient against the whitelist (Core ADR-039) — error text or None.

    Before, only the domain after the last `@` counted: `a@fremd.de, b@erlaubt.de` passed the
    check, and the mail went to both. The field is now parsed like a `To:` header; a
    line-break injection (further headers) is rejected, and where an address cannot be
    read cleanly, it counts as not allowed."""
    if "\n" in to or "\r" in to:
        return "Recipient field contains a line break"
    addresses = [addr for _, addr in getaddresses([to]) if addr]
    if not addresses:
        return "Recipient domain '' is not on the allow list"
    for address in addresses:
        domain = address.rsplit("@", 1)[-1].lower() if "@" in address else ""
        if not domain or domain not in whitelist:
            return f"Recipient domain '{domain}' is not on the allow list"
    return None


class EmailSendTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="email_send",
            description=(
                "Send an e-mail to an allow-listed domain. Requires human approval before dispatch."
            ),
            parameters_schema={
                "type": "object",
                "properties": {
                    "to": {"type": "string"},
                    "subject": {"type": "string"},
                    "body": {"type": "string"},
                },
                "required": ["to", "subject", "body"],
            },
            category=ToolCategory.EXTERNAL_WRITE,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        settings = ctx.settings
        to = str(args.get("to") or "")
        whitelist = [d.lower() for d in settings.get_json("email_domain_whitelist", [])]
        blocked = recipient_domains_blocked(to, whitelist)
        if blocked is not None:
            return ToolResult(error=True, content=blocked)
        max_per_hour = settings.get_int("email_max_per_hour", 20)
        now = time.monotonic()
        while _sent_timestamps and _sent_timestamps[0] <= now - 3600:
            _sent_timestamps.popleft()
        if len(_sent_timestamps) >= max_per_hour:
            return ToolResult(error=True, content="E-mail rate limit reached (per hour)")
        host = settings.get_str("smtp_host", "")
        if not host:
            return ToolResult(error=True, content="SMTP is not configured (smtp_host)")
        try:
            await _deliver(
                host,
                settings.get_int("smtp_port", 587),
                settings.get_str("smtp_from", "morfira-core@localhost"),
                to,
                str(args.get("subject") or ""),
                str(args.get("body") or ""),
            )
        except Exception as exc:
            return ToolResult(error=True, content=f"E-Mail-Versand fehlgeschlagen: {exc}")
        _sent_timestamps.append(now)
        return ToolResult(content=f"E-Mail an {to} versendet.")
