"""Read a mail — `.eml` and Outlook `.msg` into the same form (ADR-090). Pure, without a database.

`.eml` is read by Python's `email` library. `.msg` is an OLE compound file with MAPI properties;
it is read with `olefile` (BSD) and `compressed-rtf` (MIT) — `extract-msg` was ruled out (GPL-3.0,
spike V3). Limits apply **before** reading (size) and during it (number of attachments), so that a
crafted file does not hold up the service.
"""

from __future__ import annotations

import email.policy
import io
import mimetypes
import re
import struct
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from email.parser import BytesParser, HeaderParser
from email.utils import getaddresses, parsedate_to_datetime
from typing import Any

import compressed_rtf  # type: ignore[import-untyped]  # no type hints (ADR-090)
import olefile  # type: ignore[import-untyped]

from app.core.errors import ApiError

#: At most this many attachments per mail — more is no letter, but an archive.
MAX_MAIL_PARTS = 50

_OLE_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


@dataclass
class MailPart:
    name: str
    mime: str
    data: bytes
    content_id: str | None = None
    inline: bool = False


@dataclass
class Mail:
    subject: str
    sender: str
    to: list[str]
    cc: list[str]
    date: datetime | None
    message_id: str | None
    text: str
    html: str | None
    parts: list[MailPart] = field(default_factory=list)
    #: What does not come out as a file (embedded Outlook message) — named, not silently gone.
    unreadable: list[str] = field(default_factory=list)
    kind: str = "eml"


def _adresse(name: str | None, addr: str | None) -> str:
    name, addr = (name or "").strip(), (addr or "").strip()
    if name and addr and name != addr:
        return f"{name} <{addr}>"
    return addr or name


def _mid(raw: str | None) -> str | None:
    v = (raw or "").strip().strip("<>").strip()
    return v or None


def _mime(raw: str | None, name: str) -> str:
    """MIME type from the mail, otherwise from the ending — `application/octet-stream` says
    nothing."""
    mime = (raw or "").split(";")[0].strip().lower()
    if mime == "image/jpg":
        mime = "image/jpeg"
    if not mime or mime == "application/octet-stream":
        mime = (mimetypes.guess_type(name)[0] or mime or "application/octet-stream").lower()
    return mime


# ── .eml ─────────────────────────────────────────────────────────────────────────────────────


def _blaetter(part: EmailMessage) -> list[EmailMessage]:
    """The leaves of a mail — without descending into attached messages."""
    if part.get_content_maintype() == "multipart":
        out: list[EmailMessage] = []
        for p in part.iter_parts():
            out.extend(_blaetter(p))  # type: ignore[arg-type]
        return out
    return [part]


def read_eml(data: bytes) -> Mail:
    msg = BytesParser(policy=email.policy.default).parsebytes(data)
    assert isinstance(msg, EmailMessage)
    if not any(msg.get(k) for k in ("From", "Subject", "Date", "Message-ID")):
        # Without a single mail header it is no mail — a text file would otherwise become one.
        raise ApiError(400, "MAIL_UNREADABLE", "Not a readable mail")
    plain = msg.get_body(preferencelist=("plain",))
    html = msg.get_body(preferencelist=("html",))
    koerper = {id(p) for p in (plain, html) if p is not None}
    parts: list[MailPart] = []
    for i, teil in enumerate(_blaetter(msg)):
        if id(teil) in koerper:
            continue
        if teil.get_content_maintype() == "text" and not teil.get_filename():
            # Another text part without a name (e.g. the footer of a mailing list) is text.
            continue
        if len(parts) >= MAX_MAIL_PARTS:
            raise ApiError(413, "MAIL_TOO_MANY_PARTS", f"More than {MAX_MAIL_PARTS} attachments")
        if teil.get_content_type() == "message/rfc822":
            inner = teil.get_content()
            roh = inner.as_bytes() if hasattr(inner, "as_bytes") else bytes(inner)
            betreff = str(inner.get("Subject", "") or "").strip() if hasattr(inner, "get") else ""
            parts.append(MailPart(f"{betreff or 'Nachricht'}.eml", "message/rfc822", roh))
            continue
        name = (
            teil.get_filename()
            or f"anhang-{i + 1}{mimetypes.guess_extension(teil.get_content_type()) or ''}"
        )
        nutz = teil.get_payload(decode=True)
        if not isinstance(nutz, bytes) or not nutz:
            continue
        cid = _mid(teil.get("Content-ID"))
        parts.append(
            MailPart(
                name,
                _mime(teil.get_content_type(), name),
                nutz,
                cid,
                inline=teil.get_content_disposition() == "inline" or cid is not None,
            )
        )
    datum: datetime | None = None
    try:
        if msg.get("Date"):
            datum = parsedate_to_datetime(str(msg["Date"]))
    except (TypeError, ValueError):
        datum = None
    return Mail(
        subject=str(msg.get("Subject", "") or "").strip(),
        sender=", ".join(
            _adresse(n, a) for n, a in getaddresses([str(msg.get("From", ""))]) if a or n
        ),
        to=[
            _adresse(n, a)
            for n, a in getaddresses([str(v) for v in msg.get_all("To", [])])
            if a or n
        ],
        cc=[
            _adresse(n, a)
            for n, a in getaddresses([str(v) for v in msg.get_all("Cc", [])])
            if a or n
        ],
        date=datum,
        message_id=_mid(msg.get("Message-ID")),
        text=plain.get_content() if plain is not None else "",
        html=html.get_content() if html is not None else None,
        parts=parts,
        kind="eml",
    )


# ── .msg (MS-OXMSG) ──────────────────────────────────────────────────────────────────────────

_PT_UNICODE, _PT_STRING8, _PT_BINARY, _PT_LONG, _PT_SYSTIME = 0x1F, 0x1E, 0x102, 0x3, 0x40
_CODEPAGES = {65001: "utf-8", 1252: "cp1252", 932: "cp932", 20127: "ascii", 28591: "latin-1"}


def _filetime(v: int) -> datetime:
    return datetime(1601, 1, 1, tzinfo=UTC) + timedelta(microseconds=v // 10)


class _Speicher:
    """A storage of the OLE file — the message, a recipient, an attachment."""

    def __init__(self, ole: Any, prefix: list[str], header: int, codepage: str | None = None):
        self.ole, self.prefix, self.codepage = ole, prefix, codepage
        self.props: dict[int, tuple[int, int]] = {}
        pfad = [*prefix, "__properties_version1.0"]
        if ole.exists("/".join(pfad)):
            roh = ole.openstream(pfad).read()
            for off in range(header, len(roh) - 15, 16):
                tag, _flags, wert = struct.unpack_from("<IIQ", roh, off)
                self.props[tag >> 16] = (tag & 0xFFFF, wert)

    def _strom(self, pid: int, ptype: int) -> bytes | None:
        pfad = [*self.prefix, f"__substg1.0_{pid:04X}{ptype:04X}"]
        return self.ole.openstream(pfad).read() if self.ole.exists("/".join(pfad)) else None

    def text(self, pid: int) -> str | None:
        b = self._strom(pid, _PT_UNICODE)
        if b is not None:
            return b.decode("utf-16-le", errors="replace").rstrip("\x00")
        b = self._strom(pid, _PT_STRING8)
        if b is not None:
            return b.decode(self.codepage or "cp1252", errors="replace").rstrip("\x00")
        return None

    def binaer(self, pid: int) -> bytes | None:
        return self._strom(pid, _PT_BINARY)

    def zahl(self, pid: int) -> int | None:
        t = self.props.get(pid)
        return t[1] & 0xFFFFFFFF if t and t[0] == _PT_LONG else None

    def zeit(self, pid: int) -> datetime | None:
        t = self.props.get(pid)
        return _filetime(t[1]) if t and t[0] == _PT_SYSTIME and t[1] else None

    def unter(self, art: str) -> list[str]:
        namen: set[str] = set()
        for eintrag in self.ole.listdir(streams=True, storages=True):
            if eintrag[: len(self.prefix)] == self.prefix and len(eintrag) > len(self.prefix):
                name = eintrag[len(self.prefix)]
                if name.startswith(art):
                    namen.add(name)
        return sorted(namen)


def _html_aus_rtf(rtf: bytes) -> str | None:
    """Recover HTML from RTF (MS-OXRTFEX, `\\fromhtml1`) — spike V3: 24 of 27 exact."""
    if b"\\fromhtml1" not in rtf[:2048]:
        return None
    m = re.search(rb"\\ansicpg(\d+)", rtf[:2048])
    cp = f"cp{int(m.group(1))}" if m else "cp1252"
    token = re.compile(
        rb"\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\(.)|([{}])|([^\\{}\r\n]+)|[\r\n]+", re.S
    )
    ueberspringen = {b"fonttbl", b"colortbl", b"stylesheet", b"info", b"pict", b"generator"}
    out: list[str] = []
    offen = bytearray()
    stapel: list[dict[str, Any]] = [{"htmlrtf": False, "skip": False, "uc": 1, "tag": False}]
    rest = 0
    stern = False

    def leeren() -> None:
        if offen:
            out.append(offen.decode(cp, errors="replace"))
            offen.clear()

    for t in token.finditer(rtf):
        wort, arg, hexv, sym, klammer, text = t.groups()
        st = stapel[-1]
        sichtbar = not st["skip"] and (not st["htmlrtf"] or st["tag"])
        if hexv is None:
            leeren()
        if rest and (text or hexv or sym):
            if text:
                n = min(rest, len(text))
                rest -= n
                text = text[n:]
                if not text:
                    continue
            else:
                rest -= 1
                continue
        if klammer == b"{":
            stapel.append({**st, "tag": False})
            stern = False
        elif klammer == b"}":
            if len(stapel) > 1:
                stapel.pop()
        elif wort is not None:
            if wort == b"htmltag":
                st["tag"] = True
                st["skip"] = stapel[-2]["skip"] if len(stapel) > 1 else False
            elif wort == b"htmlrtf":
                st["htmlrtf"] = arg != b"0"
            elif wort in ueberspringen or (stern and wort != b"htmltag"):
                st["skip"] = True
            elif wort == b"uc":
                st["uc"] = int(arg or 1)
            elif wort == b"u" and arg is not None:
                v = int(arg)
                if sichtbar:
                    out.append(chr(v + 65536 if v < 0 else v))
                rest = st["uc"]
            elif wort in (b"par", b"line") and sichtbar:
                out.append("\r\n")
            elif wort == b"tab" and sichtbar:
                out.append("\t")
            stern = False
        elif sym is not None:
            if sym == b"*":
                stern = True
            elif sym in (b"\\", b"{", b"}") and sichtbar:
                out.append(sym.decode())
        elif hexv is not None:
            if sichtbar:
                offen.append(int(hexv, 16))
        elif text and sichtbar:
            out.append(text.decode(cp, errors="replace"))
    leeren()
    return "".join(out) or None


def read_msg(data: bytes) -> Mail:
    """Read an Outlook message. Every disturbance in the structure is “not readable” (400), no
    500."""
    try:
        return _read_msg(data)
    except ApiError:
        raise
    except Exception as exc:  # noqa: BLE001 — a broken file is an input error
        raise ApiError(400, "MAIL_UNREADABLE", "Not a readable Outlook message") from exc


def _read_msg(data: bytes) -> Mail:
    # Always as a file object: olefile takes bytes under 1536 bytes for a **file name** and opens
    # a file on disk — a crafted short file would be a read access in Core that way.
    ole = olefile.OleFileIO(io.BytesIO(data))
    with ole:
        m = _Speicher(ole, [], 32)
        # ANSI texts by PR_MESSAGE_CODEPAGE — not by the Internet code page (spike V3).
        cp_nr = m.zahl(0x3FFD)
        m.codepage = _CODEPAGES.get(cp_nr, f"cp{cp_nr}") if cp_nr else None
        kopf = m.text(0x007D)
        transport = HeaderParser(policy=email.policy.default).parsestr(kopf) if kopf else None
        an: list[str] = []
        cc: list[str] = []
        for name in m.unter("__recip_version1.0_#"):
            r = _Speicher(ole, [name], 8, m.codepage)
            adresse = _adresse(r.text(0x3001), r.text(0x39FE) or r.text(0x3003))
            if adresse:
                (cc if r.zahl(0x0C15) == 2 else an if r.zahl(0x0C15) != 3 else []).append(adresse)
        html: str | None = None
        h = m.binaer(0x1013)
        if h:
            meta = re.search(rb"charset=[\"']?([A-Za-z0-9_-]+)", h[:4096])
            enc = meta.group(1).decode() if meta else (m.codepage or "utf-8")
            try:
                html = h.decode(enc, errors="replace")
            except LookupError:
                html = h.decode("utf-8", errors="replace")
        text = m.text(0x1000) or ""
        # Without an HTML version, the HTML from the RTF — embedded images stand at their place
        # there.
        if not html:
            r_ = m.binaer(0x1009)
            if r_:
                try:
                    html = _html_aus_rtf(compressed_rtf.decompress(r_))
                except Exception:  # noqa: BLE001 — broken RTF: then without text
                    html = None
        parts: list[MailPart] = []
        unlesbar: list[str] = []
        for name in m.unter("__attach_version1.0_#"):
            if len(parts) >= MAX_MAIL_PARTS:
                raise ApiError(
                    413, "MAIL_TOO_MANY_PARTS", f"More than {MAX_MAIL_PARTS} attachments"
                )
            a = _Speicher(ole, [name], 8, m.codepage)
            dateiname = a.text(0x3707) or a.text(0x3704) or a.text(0x3001) or name
            inhalt = a.binaer(0x3701)
            if inhalt is None:
                # Method 5: an embedded message — cannot be extracted as a file.
                unlesbar.append(dateiname)
                continue
            cid = _mid(a.text(0x3712))
            versteckt = bool((a.props.get(0x7FFE) or (0, 0))[1])
            parts.append(
                MailPart(
                    dateiname, _mime(a.text(0x370E), dateiname), inhalt, cid, versteckt or bool(cid)
                )
            )
        return Mail(
            subject=(m.text(0x0037) or "").strip(),
            sender=_adresse(
                m.text(0x0042) or m.text(0x0C1A), m.text(0x5D01) or m.text(0x0065) or m.text(0x0C1F)
            ),
            to=an,
            cc=cc,
            date=m.zeit(0x0039) or m.zeit(0x0E06),
            message_id=_mid(
                m.text(0x1035) or (str(transport.get("Message-ID")) if transport else None)
            ),
            text=text,
            html=html,
            parts=parts,
            unreadable=unlesbar,
            kind="msg",
        )


def read_mail(data: bytes) -> Mail:
    """`.msg` by the OLE marker, otherwise `.eml` — the ending says nothing reliable."""
    if data[:8] == _OLE_MAGIC:
        return read_msg(data)
    try:
        return read_eml(data)
    except (ValueError, LookupError, UnicodeError) as exc:
        raise ApiError(400, "MAIL_UNREADABLE", "Not a readable mail") from exc


# ── Text of the note ─────────────────────────────────────────────────────────────────────────

#: Where the history of a reply begins — Outlook, Thunderbird, Gmail, Apple Mail; German/English.
_VERLAUF = [
    re.compile(
        r"^-{2,}\s*(original message|ursprüngliche nachricht|originalnachricht)\s*-{2,}\s*$", re.I
    ),
    re.compile(r"^-{2,}\s*(weitergeleitete nachricht|forwarded message)\s*-{2,}\s*$", re.I),
    re.compile(r"^Am .{4,200}schrieb .{1,200}:\s*$"),
    re.compile(r"^On .{4,200}wrote:\s*$"),
    re.compile(r"^_{10,}\s*$"),
]
_OUTLOOK_KOPF = re.compile(r"^\**(Von|From):\**\s")
_OUTLOOK_FOLGE = re.compile(r"^\**(Gesendet|Sent|Datum|Date):\**\s")
_SCHLAGWORT = re.compile(r"(?<!\S)#(?=[\w/-]*[^\W\d])")


def fold_history(text: str) -> str:
    """The history of a reply as a collapsed box at the end — only if own text
    stands before it; a pure forward would otherwise stay empty."""
    zeilen = text.split("\n")
    for i, zeile in enumerate(zeilen):
        z = zeile.strip()
        treffer = any(p.match(z) for p in _VERLAUF) or (
            _OUTLOOK_KOPF.match(z)
            and any(_OUTLOOK_FOLGE.match(x.strip()) for x in zeilen[i + 1 : i + 5])
        )
        if (
            not treffer
            and z.startswith(">")
            and all(not x.strip() or x.lstrip().startswith(">") for x in zeilen[i:])
        ):
            treffer = True
        if treffer:
            eigen = "\n".join(zeilen[:i]).rstrip()
            if not eigen.strip():
                return text
            verlauf = "\n".join(f"> {x}" if x.strip() else ">" for x in zeilen[i:])
            return f"{eigen}\n\n> [!quote]- Frühere Nachrichten\n{verlauf}"
    return text


def escape_tags(text: str) -> str:
    """`#word` from foreign text does not become a tag (`\\#` is not read by Core as one)."""
    out: list[str] = []
    im_code = False
    for zeile in text.split("\n"):
        if zeile.lstrip().startswith("```"):
            im_code = not im_code
        out.append(zeile if im_code else _SCHLAGWORT.sub(r"\\#", zeile))
    return "\n".join(out)
