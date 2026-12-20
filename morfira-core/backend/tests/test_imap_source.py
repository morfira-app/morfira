"""Unit tests for the imap_source data source plugin.

Runs fully offline via a fake IMAP connection — no network, no DB. Covers UID discovery, the
max_documents cap (most recent kept) and message→text extraction."""

import asyncio
from email.message import EmailMessage

from imap_source import ImapSource

from app.pluginkernel.contracts import SourceItem


def _raw(subject: str, body: str) -> bytes:
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = "absender@example.com"
    message.set_content(body)
    return message.as_bytes()


class _FakeImap:
    def __init__(self, messages: dict[str, bytes]) -> None:
        self._messages = messages

    def uid(self, command: str, *args):
        cmd = command.lower()
        if cmd == "search":
            return "OK", [" ".join(self._messages).encode()]
        if cmd == "fetch":
            uid = args[0]
            uid_s = uid.decode() if isinstance(uid, bytes) else str(uid)
            raw = self._messages.get(uid_s)
            if raw is None:
                return "NO", [None]
            return "OK", [(f"{uid_s} (RFC822 {{{len(raw)}}})".encode(), raw)]
        return "BAD", [None]

    def logout(self):
        return "BYE", [b""]


def _plugin(messages: dict[str, bytes]) -> ImapSource:
    return ImapSource(connect=lambda config: _FakeImap(messages))


def test_discover_lists_message_uids():
    plugin = _plugin({"1": _raw("Eins", "x"), "2": _raw("Zwei", "y")})
    items = asyncio.run(plugin.discover({"host": "mail.example", "mailbox": "INBOX"}))
    assert [i.uri for i in items] == [
        "imap://mail.example/INBOX/1",
        "imap://mail.example/INBOX/2",
    ]
    assert items[0].metadata["mailbox"] == "INBOX"


def test_discover_keeps_most_recent_within_cap():
    plugin = _plugin({"1": _raw("a", "x"), "2": _raw("b", "y"), "3": _raw("c", "z")})
    items = asyncio.run(plugin.discover({"host": "m", "max_documents": 1}))
    assert len(items) == 1
    assert items[0].uri.endswith("/3")


def test_fetch_extracts_subject_and_body_as_text():
    plugin = _plugin({"2": _raw("Rechnung Q2", "Bitte zahlen Sie 100 EUR.")})
    doc = asyncio.run(plugin.fetch(SourceItem(uri="imap://m/INBOX/2"), {"host": "m"}))
    assert doc.mime_type == "text/plain"
    text = doc.content.decode("utf-8")
    assert "Subject: Rechnung Q2" in text
    assert "Bitte zahlen Sie 100 EUR." in text
