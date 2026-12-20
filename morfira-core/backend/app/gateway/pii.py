"""PII detection & redaction for the content guardrail (N5, ADR-014, ADR-040).

Deterministic, dependency-free regex detectors with checksum validation (Luhn for
cards, mod-97 for IBAN) to keep false positives low. Explainable by design — which
matters for the DSGVO / EU-AI-Act story — unlike an opaque ML classifier. Pure
functions only: no I/O, no app imports.

**The shared test file is binding:** `shared/pii/erkennung-testfaelle.json` at the
suite root (ADR-040). Core and the TypeScript port in Apps run against the same cases, otherwise
the two detectors would drift apart. Whoever changes a rule here changes the case there
first — and the Apps side follows.

The rules are written so that they can be carried over to JavaScript literally:
digits always as `[0-9]` (Python's `\\d` also knows other scripts), word characters `\\w` =
Unicode letters, digits and `_` (in JS `[\\p{L}\\p{N}_]` with flag `u`).
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass

# Built-in PII types the operator can enable per setup.
PII_TYPES: tuple[str, ...] = ("email", "iban", "credit_card", "ipv6", "ipv4", "phone")

Span = tuple[int, int]

# --- E-Mail ------------------------------------------------------------------------------------
# Unicode letters in local part and domain: `info@müller.de` is a real address (IDN), the
# old ASCII rule did not detect it at all. The ending is a pure sequence of letters.
_EMAIL = re.compile(r"(?<![\w.%+-])[\w.%+-]+@(?:[\w-]+\.)+[^\W0-9_]{2,}(?![\w-])")
# File names with `@` (`logo@2x.png` is the retina convention) are not addresses. Only endings
# that are **not** a top-level domain — `.zip`, `.md`, `.ai` exist as TLDs and stay detected.
_FILE_ENDINGS = frozenset(
    {
        "png", "jpg", "jpeg", "gif", "svg", "webp", "bmp", "tif", "tiff", "heic",
        "pdf", "txt", "csv", "json", "xml", "html", "htm", "log",
        "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods",
    }
)  # fmt: skip


def _email_spans(text: str) -> list[Span]:
    out: list[Span] = []
    for m in _EMAIL.finditer(text):
        tld = m.group().rsplit(".", 1)[1].lower()
        if tld not in _FILE_ENDINGS:
            out.append((m.start(), m.end()))
    return out


# --- IBAN --------------------------------------------------------------------------------------
# Spaced (“DE89 3704 …”) or in one piece. The candidate is greedy and takes along a following
# word in capitals (“… 0130 00 BITTE”) — that is why it is trimmed to the **length of the country**
# (SWIFT IBAN registry) before the checksum is computed. Before, an IBAN followed by a
# capitalized word or a second IBAN failed the checksum and went undetected.
_IBAN = re.compile(r"(?<![A-Za-z0-9])[A-Z]{2}[0-9]{2}(?:[ ]?[A-Z0-9]){11,30}(?![A-Za-z0-9])")
_IBAN_LENGTHS: dict[str, int] = {
    "AD": 24, "AE": 23, "AL": 28, "AT": 20, "AZ": 28, "BA": 20, "BE": 16, "BG": 22, "BH": 22,
    "BR": 29, "BY": 28, "CH": 21, "CR": 22, "CY": 28, "CZ": 24, "DE": 22, "DK": 18, "DO": 28,
    "EE": 20, "EG": 29, "ES": 24, "FI": 18, "FO": 18, "FR": 27, "GB": 22, "GE": 22, "GI": 23,
    "GL": 18, "GR": 27, "GT": 28, "HR": 21, "HU": 28, "IE": 22, "IL": 23, "IQ": 23, "IS": 26,
    "IT": 27, "JO": 30, "KW": 30, "KZ": 20, "LB": 28, "LC": 32, "LI": 21, "LT": 20, "LU": 20,
    "LV": 21, "MC": 27, "MD": 24, "ME": 22, "MK": 19, "MR": 27, "MT": 31, "MU": 30, "NL": 18,
    "NO": 15, "PK": 24, "PL": 28, "PS": 29, "PT": 25, "QA": 29, "RO": 24, "RS": 22, "SA": 24,
    "SC": 31, "SE": 24, "SI": 19, "SK": 24, "SM": 27, "ST": 25, "SV": 28, "TL": 23, "TN": 24,
    "TR": 26, "UA": 29, "VA": 22, "VG": 24, "XK": 20,
}  # fmt: skip


def _iban_ok(value: str) -> bool:
    """IBAN mod-97 checksum (ISO 13616): first 4 chars to the end, letters to digits, %97 == 1."""
    s = value.replace(" ", "").upper()
    if len(s) < 15 or len(s) > 34:
        return False
    rearranged = s[4:] + s[:4]
    digits = "".join(str(ord(c) - 55) if c.isalpha() else c for c in rearranged)
    if not digits.isdigit():
        return False
    return int(digits) % 97 == 1


def _iban_end(raw: str) -> int | None:
    """Length of the IBAN part in the candidate (characters incl. spaces) or None.

    Known country: exactly as many characters as the country prescribes, followed by a space
    or the end — a group of four is never cut in the middle. Unknown country: the whole
    candidate (the earlier behavior)."""
    want = _IBAN_LENGTHS.get(raw[:2])
    if want is None:
        return len(raw)
    count = 0
    for i, ch in enumerate(raw):
        if ch != " ":
            count += 1
            if count == want:
                end = i + 1
                return end if end == len(raw) or raw[end] == " " else None
    return None


def _iban_spans(text: str) -> list[Span]:
    out: list[Span] = []
    pos = 0
    while (m := _IBAN.search(text, pos)) is not None:
        end = _iban_end(m.group())
        if end is not None and _iban_ok(m.group()[:end]):
            out.append((m.start(), m.start() + end))
            # Continue right after the IBAN: the cut-off rest may be the next one.
            pos = m.start() + end
        else:
            pos = m.end()
    return out


# --- Kreditkarte -------------------------------------------------------------------------------
# Only as cards are written: in one piece (13–19 digits) or **uniformly** grouped —
# 4-4-4-4 (up to three more digits: Maestro/UnionPay 19), 4-6-5 (Amex) and 4-6-4 (Diners).
# `20260905-020000` (8-6) is not a card form; the old rule allowed any separator per digit,
# and every tenth timestamp passed the Luhn check (V4: 8 of them live).
_CARD = re.compile(
    r"(?<![\w-])(?:"
    r"[0-9]{13,19}"
    r"|[0-9]{4}([ -])[0-9]{4}\1[0-9]{4}\1[0-9]{4}(?:\1[0-9]{1,3})?"
    r"|[0-9]{4}([ -])[0-9]{6}\2[0-9]{4,5}"
    r")(?![\w-])"
)


def _luhn_ok(digits: str) -> bool:
    """Luhn checksum — rejects random 13–19 digit runs that are not real card numbers."""
    if not 13 <= len(digits) <= 19:
        return False
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = ord(ch) - 48
        if i % 2 == 1:
            d *= 2
            if d > 9:
                d -= 9
        total += d
    return total % 10 == 0


def _card_network_ok(digits: str) -> bool:
    """Industry identifier of the card networks (ISO/IEC 7812): 3 (Amex/Diners/JCB), 4 (Visa),
    5 (Mastercard/Maestro), 6 (Discover/Maestro/UnionPay) and 2221–2720 (Mastercard 2-series).
    That keeps years out: A timestamp starts with `20…`, and 2000–2220 is no network."""
    if digits[0] in "3456":
        return True
    return digits[0] == "2" and 2221 <= int(digits[:4]) <= 2720


def _card_ok(value: str) -> bool:
    digits = re.sub(r"[^0-9]", "", value)
    return _card_network_ok(digits) and _luhn_ok(digits)


def _card_spans(text: str) -> list[Span]:
    out: list[Span] = []
    for m in _CARD.finditer(text):
        if _card_ok(m.group()):
            out.append((m.start(), m.end()))
        elif m.group(1) and len(m.group()) > 19 and _card_ok(m.group()[:19]):
            # “4111 1111 1111 1111 12 Monate”: the short number after it is not a fifth group.
            out.append((m.start(), m.start() + 19))
    return out


# --- IPv4 --------------------------------------------------------------------------------------
# Four octets 0–255, not part of a longer dotted sequence: `1.2.3.4.5` (version) and
# `v1.2.3.4` stay out, `1.234.567.890` (a billion with thousands dots) fails at 567.
# A bare `1.2.3.4` IS valid as an address and is detected — without a `v` it cannot be told apart
# from
# a four-part version number, and when in doubt, protection wins (ADR-040).
_IPV4 = re.compile(r"(?<![\w.])[0-9]{1,3}(?:\.[0-9]{1,3}){3}(?![\w]|\.[0-9])")


def _ipv4_ok(value: str) -> bool:
    parts = value.split(".")
    return len(parts) == 4 and all(p.isdigit() and len(p) <= 3 and int(p) <= 255 for p in parts)


def _ipv4_spans(text: str) -> list[Span]:
    return [(m.start(), m.end()) for m in _IPV4.finditer(text) if _ipv4_ok(m.group())]


# --- IPv6 --------------------------------------------------------------------------------------
# Candidate: a sequence of hex digits, `:` and `.`; the decision follows the text form from
# RFC 4291 (eight groups, or a `::` abbreviation, optionally with an IPv4 tail). The old rule
# took any sequence of 3–8 hex groups — so every time `12:30:45` and every MAC address.
_IPV6 = re.compile(r"(?<![\w:.])[0-9A-Fa-f:.]*:[0-9A-Fa-f:.]*(?![\w:.])")
_HEX_GROUP = re.compile(r"[0-9A-Fa-f]{1,4}")


def _ipv6_ok(value: str) -> bool:
    """Text form per RFC 4291 with **at least three groups** (an IPv4 tail counts two):
    `::1` and `fe80::1` are loopback and the router address of every network respectively — no
    personal
    reference, but exactly the short forms that also appear in code (`a::b`)."""
    s = value
    if "." in s:
        head, _, tail = s.rpartition(":")
        if not _ipv4_ok(tail):
            return False
        s = f"{head}:0:0"
    if ":::" in s or s.count("::") > 1:
        return False
    if "::" in s:
        left, right = s.split("::")
        parts = (left.split(":") if left else []) + (right.split(":") if right else [])
        if len(parts) > 7:
            return False
    else:
        parts = s.split(":")
        if len(parts) != 8:
            return False
    return len(parts) >= 3 and all(_HEX_GROUP.fullmatch(p) for p in parts)


def _ipv6_spans(text: str) -> list[Span]:
    out: list[Span] = []
    for m in _IPV6.finditer(text):
        value = m.group().rstrip(".")  # Satzende: „… 2001:db8::1.“
        if value.count(":") >= 2 and _ipv6_ok(value):
            out.append((m.start(), m.start() + len(value)))
    return out


# --- Telefon -----------------------------------------------------------------------------------
# A phone number starts with `+`, `00` or `0` (country code or trunk
# prefix) — that is the core of ADR-040. The old rule took any digit sequence of seven or more
# characters
# with `.`, `-`, `/` in it: on a production instance **every** one of its 199 hits was a date
# (`12.03.2024`), plus byte sizes and timestamps. Further barriers:
#   - the dot is no separator (DIN 5008 does not know it; it separates date and amount);
#   - no start in the middle of a token (`ART-2024-00123`, `…T08:05`, `3,0123456`);
#   - groups by spaces, `/`, `-`, area code in parentheses, `(0)` after the country code;
#   - date forms (`03-12-2024`, `01/12/2024`) are never a number;
#   - before `-` with letters after it no number ends (UUID), after `/` none starts with 0;
#   - digit count: internationally 8–15 digits after `+`/`00` (E.164), nationally 7–14 with the 0.
# If a sequence is invalid as a whole, there are usually two numbers (or a number and a figure)
# side by side: It is split before each area-code group (space/`/`, then `0` and two digits),
# and of each piece the longest valid start at a group boundary counts.
_PHONE = re.compile(
    r"(?<![\w+/-])(?<![0-9][.,:])"
    r"(?:"
    # International: +49 / 0049, optionally a first group (also with `(0)` or a wrong 0).
    r"(?:\+|00)[1-9][0-9]*"
    r"(?:(?:[ ]?\(0\)[ ]?|[ ]?[/-][ ]?|[ ])\(?0?[1-9][0-9]*\)?)?"
    # National: 030 …, (030) …
    r"|\(?0[1-9][0-9]*\)?"
    r")"
    r"(?:(?:[ ]?/[ ]?|[ ]-[ ]|[ ])\(?[0-9]+\)?|-[0-9]+)*"
    # A hyphen with word characters after it belongs to an identifier (UUID `04971078-a7aa-…`).
    r"(?!\w|[.,:/-][0-9]|-\w)"
)
_DATE_SHAPE = re.compile(
    r"[0-9]{1,2}([/-])[0-9]{1,2}\1[0-9]{2,4}|[0-9]{4}([/-])[0-9]{1,2}\2[0-9]{1,2}"
)
# Split points for merged numbers: space/slash before a 0-group with
# at least three digits (an area code), e.g. “030 1234567 / 030 1234568”.
_PHONE_SPLIT = re.compile(r"[ ]?/[ ]?(?=\(?0[0-9]{2})|[ ](?=\(?0[0-9]{2})")
# After a slash no phone number starts with 0 (the subscriber number never does): A
# second number starts there — `ADR 0147/0148` is no number, even if the digit count fit
# (measurement week 2026-10).
_PHONE_SLASH_ZERO = re.compile(r"[ ]?/[ ]?\(?0[0-9]{2}")
_PHONE_GROUP_END = re.compile(r"[0-9]\)?(?=[ /-]|$)")


def _phone_ok(value: str) -> bool:
    if _DATE_SHAPE.fullmatch(value):
        return False
    digits = re.sub(r"[^0-9]", "", value.replace("(0)", ""))
    if value.startswith("+"):
        return 8 <= len(digits) <= 15
    if value.startswith("00"):
        return 8 <= len(digits) - 2 <= 15
    return 7 <= len(digits) <= 14


def _phone_prefix(text: str, start: int, end: int) -> Span | None:
    """The piece itself or its longest valid start at a group boundary
    (“0171 1234567 2024” → “0171 1234567”).

    Searched from the front and stopped after 17 digits at most — no valid number has more
    (`00` + 15 per E.164), so every longer start fails for sure. Searching backwards from the
    longest
    group boundary re-checked the whole start at each boundary: quadratic, and a sequence like
    “0171 12 12 12 …” over a RAG context held a worker for ~12 s (ADR-040)."""
    best: int | None = None
    digits = 0
    last = start
    for g in _PHONE_GROUP_END.finditer(text, start, end):
        digits += sum(ch in "0123456789" for ch in text[last : g.end()])
        last = g.end()
        if digits - text.count("(0)", start, last) > 17:
            break
        if _phone_ok(text[start : g.end()]):
            best = g.end()
    return (start, best) if best is not None else None


def _phone_spans(text: str) -> list[Span]:
    out: list[Span] = []
    for m in _PHONE.finditer(text):
        if _phone_ok(m.group()) and not _PHONE_SLASH_ZERO.search(m.group()):
            out.append((m.start(), m.end()))
            continue
        cursor = m.start()
        for cut in [*_PHONE_SPLIT.finditer(m.group()), None]:
            stop = m.start() + cut.start() if cut else m.end()
            if stop > cursor and (span := _phone_prefix(text, cursor, stop)):
                out.append(span)
            if cut:
                cursor = m.start() + cut.end()
    return out


_FINDERS: dict[str, Callable[[str], list[Span]]] = {
    "email": _email_spans,
    "iban": _iban_spans,
    "credit_card": _card_spans,
    "ipv6": _ipv6_spans,
    "ipv4": _ipv4_spans,
    "phone": _phone_spans,
}


@dataclass(frozen=True)
class PiiMatch:
    start: int
    end: int
    type: str


def _overlaps(span: tuple[int, int], taken: list[tuple[int, int]]) -> bool:
    return any(span[0] < end and start < span[1] for start, end in taken)


def detect(text: str, types: tuple[str, ...]) -> list[PiiMatch]:
    """Find PII spans of the requested types, non-overlapping.

    Detection priority is the order of ``PII_TYPES`` (most specific first): a lower-priority
    match that overlaps one already found is dropped, so e.g. an IBAN is not re-counted as phone.
    """
    wanted = [t for t in PII_TYPES if t in types]
    matches: list[PiiMatch] = []
    taken: list[tuple[int, int]] = []
    for t in wanted:
        for span in _FINDERS[t](text):
            if _overlaps(span, taken):
                continue
            matches.append(PiiMatch(span[0], span[1], t))
            taken.append(span)
    matches.sort(key=lambda x: x.start)
    return matches


def _replace_spans(
    text: str, spans: list[tuple[int, int, str]], placeholder: str
) -> tuple[str, dict[str, int]]:
    """Replaces non-overlapping (start, end, label) spans with `placeholder.format(type=label)`."""
    spans = sorted(spans, key=lambda s: s[0])
    counts: dict[str, int] = {}
    out: list[str] = []
    last = 0
    for start, end, label in spans:
        out.append(text[last:start])
        out.append(placeholder.format(type=label))
        counts[label] = counts.get(label, 0) + 1
        last = end
    out.append(text[last:])
    return "".join(out), counts


def redact(
    text: str, types: tuple[str, ...], placeholder: str = "[REDACTED:{type}]"
) -> tuple[str, dict[str, int]]:
    """Redacts detected PII; returns the redacted text + per-type counts (never the values)."""
    matches = detect(text, types)
    if not matches:
        return text, {}
    return _replace_spans(text, [(m.start, m.end, m.type) for m in matches], placeholder)


def redact_patterns(
    text: str, patterns: tuple[re.Pattern[str], ...], placeholder: str = "[REDACTED:deny]"
) -> tuple[str, int]:
    """Redacts operator deny-list regex matches; returns the redacted text + total count."""
    spans: list[tuple[int, int, str]] = []
    taken: list[tuple[int, int]] = []
    for pat in patterns:
        for m in pat.finditer(text):
            span = (m.start(), m.end())
            if m.end() > m.start() and not _overlaps(span, taken):
                spans.append((m.start(), m.end(), "deny"))
                taken.append(span)
    if not spans:
        return text, 0
    redacted, counts = _replace_spans(text, spans, placeholder)
    return redacted, counts.get("deny", 0)
