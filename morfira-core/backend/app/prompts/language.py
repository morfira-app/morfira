"""The answer language: whom the model writes for, in which language (Mehrsprachigkeit AP9).

Everything Core says **to** a model — system prompts, tool descriptions, tool results — is English:
one language for the model, stable across instances. What the model writes **for a person**
(answers, notes, drafts, summaries) is in that person's language, and the prompt says so
explicitly ("Answer in German.") instead of hoping the model mirrors the question.

Where the language comes from, in this order:

1. ``X-End-User-Language`` — Morfira names the language of the person it acts for (like
   ``X-End-User``, ADR-018; a language is no permission, so every caller may send it),
2. ``Accept-Language`` — a browser or a client that says what it reads,
3. the instance language — runs without a person (heartbeat, event, schedule): the setting
   ``default_language`` if an operator set one, else the bundle's ``MORFIRA_DEFAULT_LOCALE``
   (``DEFAULT_LOCALE``, the same value Apps reads), else German.

The request's language lives in a context variable set by ``PrincipalMiddleware``; code outside a
request sees ``None`` and falls back to the instance language.
"""

from __future__ import annotations

import re
from contextvars import ContextVar

#: The header with which Morfira passes the language of the person behind ``X-End-User``.
LANGUAGE_HEADER = "X-End-User-Language"
#: The instance language when the setting is missing or unusable — German, as Core spoke before.
DEFAULT_LANGUAGE = "de"

#: The language of the current request (two letters), or ``None`` outside one / without a header.
current_language: ContextVar[str | None] = ContextVar("current_language", default=None)

_CODE = re.compile(r"^[a-z]{2}$")

#: English names for the prompt — the model reads "Answer in German.", not "Answer in de.".
_NAMES = {
    "cs": "Czech",
    "da": "Danish",
    "de": "German",
    "en": "English",
    "es": "Spanish",
    "fi": "Finnish",
    "fr": "French",
    "it": "Italian",
    "nl": "Dutch",
    "no": "Norwegian",
    "pl": "Polish",
    "pt": "Portuguese",
    "sv": "Swedish",
    "tr": "Turkish",
}


def normalize_language(raw: object) -> str | None:
    """A two-letter language code from a header value (``de-DE,de;q=0.9`` → ``de``), else ``None``.

    ``*`` (what a fetch client sends by default) and anything else that is not a language yield
    ``None`` — then the next source decides."""
    if not isinstance(raw, str):
        return None
    code = raw.split(",")[0].split(";")[0].strip()[:2].lower()
    return code if _CODE.match(code) else None


def language_from_headers(explicit: str | None, accept: str | None) -> str | None:
    """The request's language: the explicit header first, then ``Accept-Language``."""
    return normalize_language(explicit) or normalize_language(accept)


def instance_language() -> str:
    """The language of the instance — for runs without a person.

    The setting wins if an operator set it; empty (the default) follows the bundle's instance
    language, and without that German — so an instance from before keeps its language."""
    from app.core.config import get_config
    from app.db.settings_service import get_settings_service

    try:
        setting = get_settings_service().get_str("default_language", "")
    except RuntimeError:  # settings not initialized (unit tests, early startup)
        setting = ""
    return (
        normalize_language(setting)
        or normalize_language(get_config().default_locale)
        or DEFAULT_LANGUAGE
    )


def answer_language() -> str:
    """The language the model writes in for the person of this request (two letters)."""
    return current_language.get() or instance_language()


def language_name(code: str) -> str:
    """The English name of a language for a prompt; an unknown code is named as a code."""
    return _NAMES.get(code, f"the language with the ISO 639-1 code '{code}'")


def answer_instruction(code: str | None = None) -> str:
    """The sentence that makes the answer language explicit in a system prompt."""
    name = language_name(code or answer_language())
    return (
        f"Answer in {name}. Write everything a person will read (answers, notes, drafts, "
        f"summaries, labels) in {name}."
    )


def is_german(code: str | None = None) -> bool:
    """Whether the person reads German — for the few fixed texts Core itself writes to a person."""
    return (code or answer_language()) == "de"
