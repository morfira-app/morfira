"""First-party data source plugin: ingest e-mails from an IMAP mailbox (shared inbox, archive).

Config (the password is merged in from the source's encrypted secret — see effective_config):
  {
    "host": "mail.example",
    "port": 993,                 # default 993 (SSL) / 143 (plain)
    "ssl": true,                 # default true
    "username": "shared@example",
    "password": "…",            # comes from the encrypted secret, never plaintext config
    "mailbox": "INBOX",          # default INBOX
    "search": "ALL",             # IMAP search criteria, default ALL
    "max_documents": 200
  }

Each message becomes a plain-text document (subject/from/date headers + the text/plain body), so
the plaintext parser ingests it. Stable IMAP UIDs are used as the document id, so the incremental
sync detects new/changed/deleted mails correctly. Blocking imaplib calls run in a worker thread."""

import asyncio
import email
import imaplib
from collections.abc import Callable
from contextlib import suppress
from email.message import Message
from typing import Any

from app.pluginkernel.contracts import DataSourcePlugin, RawDocument, SourceItem

DEFAULT_MAX_DOCUMENTS = 200
_HEADER_FIELDS = ("Subject", "From", "Date")


def _default_connect(config: dict[str, Any]) -> imaplib.IMAP4:
    use_ssl = config.get("ssl", True)
    host = config["host"]
    port = int(config.get("port", 993 if use_ssl else 143))
    client: imaplib.IMAP4 = imaplib.IMAP4_SSL(host, port) if use_ssl else imaplib.IMAP4(host, port)
    client.login(config["username"], config["password"])
    client.select(config.get("mailbox", "INBOX"), readonly=True)
    return client


def _decode_part(part: Message) -> str:
    payload = part.get_payload(decode=True)
    if not isinstance(payload, bytes):
        return ""
    charset = part.get_content_charset() or "utf-8"
    try:
        return payload.decode(charset, errors="replace")
    except LookupError:
        return payload.decode("utf-8", errors="replace")


def _message_to_text(message: Message) -> str:
    if message.is_multipart():
        body = "\n".join(
            _decode_part(part)
            for part in message.walk()
            if part.get_content_type() == "text/plain" and not part.get_filename()
        ).strip()
    else:
        body = _decode_part(message).strip()
    headers = [f"{field}: {message.get(field)}" for field in _HEADER_FIELDS if message.get(field)]
    return (("\n".join(headers) + "\n\n") if headers else "") + body


class ImapSource(DataSourcePlugin):
    def __init__(self, connect: Callable[[dict[str, Any]], imaplib.IMAP4] | None = None) -> None:
        super().__init__()
        # Tests inject a fake connection; the registry instantiates no-arg (real imaplib).
        self._connect = connect or _default_connect

    async def discover(self, config: dict[str, Any]) -> list[SourceItem]:
        def _discover() -> list[SourceItem]:
            client = self._connect(config)
            try:
                typ, data = client.uid("search", None, config.get("search", "ALL"))
                if typ != "OK" or not data or data[0] is None:
                    return []
                uids = data[0].split()
                max_docs = int(config.get("max_documents", DEFAULT_MAX_DOCUMENTS))
                uids = uids[-max_docs:]  # search returns ascending → keep the most recent
                host = config.get("host", "")
                mailbox = config.get("mailbox", "INBOX")
                return [
                    SourceItem(
                        uri=f"imap://{host}/{mailbox}/{uid.decode()}",
                        metadata={"mailbox": mailbox},
                    )
                    for uid in uids
                ]
            finally:
                with suppress(Exception):
                    client.logout()

        return await asyncio.to_thread(_discover)

    async def fetch(self, item: SourceItem, config: dict[str, Any]) -> RawDocument:
        def _fetch() -> RawDocument:
            uid = item.uri.rsplit("/", 1)[-1]
            client = self._connect(config)
            try:
                typ, data = client.uid("fetch", uid, "(RFC822)")
                if typ != "OK" or not data or not data[0]:
                    raise ValueError(f"IMAP fetch failed for {item.uri}")
                raw = data[0][1] if isinstance(data[0], tuple) else data[0]
                text = _message_to_text(email.message_from_bytes(raw))
                return RawDocument(
                    content=text.encode("utf-8"), filename=item.uri, mime_type="text/plain"
                )
            finally:
                with suppress(Exception):
                    client.logout()

        return await asyncio.to_thread(_fetch)
