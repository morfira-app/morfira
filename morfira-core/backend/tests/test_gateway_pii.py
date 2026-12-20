"""PII detector tests (N5) — deterministic detection + checksum gating."""

import re

from app.gateway import pii


def test_email_redaction():
    red, counts = pii.redact("Mail: max@example.com!", ("email",))
    assert counts == {"email": 1}
    assert "example.com" not in red
    assert "[REDACTED:email]" in red


def test_credit_card_luhn_gate():
    # 4111 1111 1111 1111 is a valid Luhn test card; a one-off digit fails the checksum.
    _, valid = pii.redact("Karte 4111 1111 1111 1111 heute", ("credit_card",))
    assert valid.get("credit_card") == 1
    _, invalid = pii.redact("Karte 4111 1111 1111 1112 heute", ("credit_card",))
    assert invalid == {}


def test_iban_mod97_gate_with_spaces():
    _, valid = pii.redact("IBAN DE89 3704 0044 0532 0130 00 bitte", ("iban",))
    assert valid.get("iban") == 1
    # Valid structure, wrong check digits → rejected by mod-97.
    _, invalid = pii.redact("IBAN DE00 3704 0044 0532 0130 00 bitte", ("iban",))
    assert invalid == {}


def test_ipv4_and_multiple_types():
    _, counts = pii.redact("Server 192.168.0.1 und Mail a@b.de", ("ipv4", "email"))
    assert counts.get("ipv4") == 1
    assert counts.get("email") == 1


def test_only_requested_types_are_touched():
    red, counts = pii.redact("Mail a@b.de", ("iban",))
    assert counts == {}
    assert red == "Mail a@b.de"


def test_deny_patterns():
    red, n = pii.redact_patterns("streng geheim intern", (re.compile(r"\bgeheim\b"),))
    assert n == 1
    assert "geheim" not in red
