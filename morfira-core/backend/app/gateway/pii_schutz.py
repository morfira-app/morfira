"""PII protection at the model call: personal data leaves as placeholders (ADR-050).

The setups of the
Knowledge path (`wissen-fragen`, `rat-der-stimmen`) pointed at a model without `api_base`, i.e. at
OpenAI — and none of them had a guardrail. The RAG pieces only come into being here in Core; the
choke point
in Morfira (Apps ADR 0255) never sees them. That is why Core protects its model calls itself, by
the same rules as Apps.

**Where:** at the one place where messages leave the house — `app/llm/factory.py`, after the
content guardrail of the setup (ADR-014). No caller can bypass it: setups, tool loop,
agents, council, eval and the passthrough path of the OpenAI gateway all go through the factory.

**One action per model** (`llm_models.pii_action`, default from the classification `data_location`):

- `pseudonymize` — **default for external.** Every value is replaced by a stable placeholder
  (`⟦EMAIL_1⟧`); response, stream and **tool arguments** come back with the real values. The
  provider never sees the values, responses and tools keep working.
- `redact` — blacked out (`[REDACTED:email]`), without translating back.
- `block` — a call with a detected value does not go out (`422 PII_BLOCKED`).
- `measure` — only count.
- `off` — nothing. A local model always has `off`.

**The mapping lives per run, in memory only.** A setup execution (`run_with_guardrails`) creates
a run with `pii_lauf()`; every model call within it shares the same mapping — the
tool loop sends its history anew with every step, and the council asks several roles.
Without a run (heartbeat, passthrough) it applies to the one call; because every response is
translated
back before it is returned, that is consistent in itself too. Never a value is stored, logged or
reported, only the count per type.

**Failure is loud**: A bracket expression in the response that is not mapped to a value
makes it unusable (`502 PII_UNRESOLVED`) — a tool call with it is not executed.
If detection fails or the content is too large, a protecting call does not go out
(`PII_FAILED`); only `measure` lets it through.

**Not changed:** tool definitions (platform code) and image blocks (a text filter
cannot read a scan; they are counted).
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from typing import Any

from app.core.errors import ApiError
from app.gateway.pii import PII_TYPES, detect
from app.llm.datenort import effective_data_location
from app.pluginkernel.contracts import ChatMessage, CompletionResult, ModelConfig

logger = logging.getLogger(__name__)

PII_ACTIONS: tuple[str, ...] = ("pseudonymize", "redact", "block", "measure", "off")

#: Characters searched per call. As in Apps (`PII_MESS_GRENZE`): A million characters
#: (~250 k tokens) fits no common context window.
MESS_GRENZE = 1_000_000

#: Depth to which nested tool arguments are followed — against stack overflow.
MAX_TIEFE = 64

#: Longest placeholder the stream holds back (`⟦CREDIT_CARD_999⟧` has 17 characters).
MAX_PLATZHALTER = 32

#: Everything in the brackets that carry placeholders — own and foreign (see `PiiZuordnung.fremd`).
KLAMMER = re.compile(r"⟦[^⟦⟧\n]{1,40}⟧")

#: In embedded JSON a `\n` often stands before a number — for detection a word character.
#: Replaced by the same length (two spaces), so that the match positions in the original are right.
_ESCAPE = re.compile(r"\\[nrt]")

PLATZHALTER_HINWEIS = (
    "Privacy: expressions of the form ⟦TYPE_n⟧ (such as ⟦EMAIL_1⟧ or ⟦IBAN_2⟧) stand for real "
    "personal values that are hidden from you. Use them exactly like the value itself — in "
    "answers, JSON and tool arguments. Do not change, shorten or invent any; after the answer "
    "they are replaced by the real values. Tasks that must check or transform the value itself "
    "you cannot solve — say so."
)


def default_pii_action(location: str) -> str:
    """The default without a setting: pseudonymize external, nothing local."""
    return "pseudonymize" if location == "external" else "off"


def effective_pii_action(location: str, festgelegt: str | None) -> str:
    """Local always `off`, external the admin's setting or the default."""
    if location == "local":
        return "off"
    if festgelegt is not None and festgelegt in PII_ACTIONS:
        return festgelegt
    return default_pii_action(location)


def model_pii_action(model: ModelConfig) -> str:
    """The effective action of a resolved model."""
    location = effective_data_location(model.data_location, model.api_base, model.litellm_model)
    return effective_pii_action(location, model.pii_action)


#: Images and PDFs to an external model (ADR-051): `block` (default external) or
#: `allow`. A text filter cannot read a scan — out of the box it does not go out.
FILE_ACTIONS: tuple[str, ...] = ("block", "allow")


def effective_file_action(location: str, festgelegt: str | None) -> str:
    """Local always `allow`, external the admin's setting or `block`."""
    if location == "local":
        return "allow"
    if festgelegt is not None and festgelegt in FILE_ACTIONS:
        return festgelegt
    return "block"


def _dateien(messages: list[ChatMessage]) -> int:
    """Blocks that are not text — images (`image_url`) and whatever else a client sends along."""
    return sum(
        1
        for m in messages
        if isinstance(m.content, list)
        for b in m.content
        if not (b.get("type") == "text" and isinstance(b.get("text"), str))
    )


def _dateien_gesperrt(n: int) -> ApiError:
    was = "one file" if n == 1 else f"{n} files"
    return ApiError(
        422,
        "FILES_BLOCKED",
        f"Images and PDFs do not go to this model ({was}): it leaves the house, and no filter can "
        "search a scan for personal data. Use a local model or explicitly allow files for the "
        "model (`file_action = allow`).",
    )


class PiiZuordnung:
    """The mapping placeholder ⇄ value of a run. Never stored, never logged."""

    def __init__(self) -> None:
        self._zu_platzhalter: dict[tuple[str, str], str] = {}
        self._zu_wert: dict[str, str] = {}
        self._naechste: dict[str, int] = {}

    @property
    def leer(self) -> bool:
        """Has this run already hidden a value? Then the model needs the hint."""
        return not self._zu_platzhalter

    def platzhalter(self, typ: str, wert: str) -> str:
        """The same value gets the same placeholder throughout the run."""
        bekannt = self._zu_platzhalter.get((typ, wert))
        if bekannt is not None:
            return bekannt
        # A number that already stands in the content as a foreign expression is not assigned again.
        n = self._naechste.get(typ, 0)
        while True:
            n += 1
            p = f"⟦{typ.upper()}_{n}⟧"
            if p not in self._zu_wert:
                break
        self._naechste[typ] = n
        self._zu_platzhalter[(typ, wert)] = p
        self._zu_wert[p] = wert
        return p

    def fremd(self, ausdruck: str) -> None:
        """A bracket expression that already **stood** in the content: It stands for itself. Without
        that
        the translation back would take it for invented as soon as the model quotes it — e.g. a
        placeholder that Morfira already set."""
        self._zu_wert.setdefault(ausdruck, ausdruck)

    def wert(self, platzhalter: str) -> str | None:
        return self._zu_wert.get(platzhalter)


@dataclass
class PiiLauf:
    """Mapping and counting of an execution."""

    zuordnung: PiiZuordnung = field(default_factory=PiiZuordnung)
    #: Action → type → count, over all calls of the run.
    zaehlung: dict[str, dict[str, int]] = field(default_factory=dict)

    def buche(self, aktion: str, counts: dict[str, int]) -> None:
        if not counts:
            return
        ziel = self.zaehlung.setdefault(aktion, {})
        for typ, n in counts.items():
            ziel[typ] = ziel.get(typ, 0) + n

    def bericht(self) -> dict[str, dict[str, int]]:
        """Only counters, never values — for `ExecutionResult.guardrail["pii"]`."""
        return {aktion: dict(counts) for aktion, counts in self.zaehlung.items()}


_lauf: ContextVar[PiiLauf | None] = ContextVar("pii_lauf", default=None)


@contextmanager
def pii_lauf() -> Iterator[PiiLauf]:
    """An execution with **one** mapping. Nested, the inner one uses the outer run
    (an agent that calls a setup stays one run)."""
    vorhanden = _lauf.get()
    if vorhanden is not None:
        yield vorhanden
        return
    lauf = PiiLauf()
    token = _lauf.set(lauf)
    try:
        yield lauf
    finally:
        _lauf.reset(token)


def _fehlgeschlagen(status: int, grund: str) -> ApiError:
    return ApiError(
        status, "PII_FAILED", f"{grund}; the call does not go unchecked to the external model."
    )


class _Schuetzer:
    """Searches and handles the outgoing content of a call."""

    def __init__(self, aktion: str, zuordnung: PiiZuordnung) -> None:
        self.aktion = aktion
        self.zuordnung = zuordnung
        self.counts: dict[str, int] = {}
        self.files = 0
        self.unvollstaendig = False
        self._rest = MESS_GRENZE

    @property
    def _schuetzt(self) -> bool:
        return self.aktion != "measure"

    def text(self, value: str) -> str:
        if not value:
            return value
        suchbar = value
        if len(value) > self._rest:
            # A protecting call does not go out half protected.
            if self._schuetzt:
                raise _fehlgeschlagen(413, "The content is too large for the privacy filter")
            suchbar = value[: max(self._rest, 0)]
            self.unvollstaendig = True
        self._rest -= len(suchbar)
        treffer = detect(_ESCAPE.sub("  ", suchbar), PII_TYPES)
        for t in treffer:
            self.counts[t.type] = self.counts.get(t.type, 0) + 1
        if self.aktion in ("measure", "block"):
            return value
        if self.aktion == "pseudonymize":
            for k in KLAMMER.finditer(value):
                self.zuordnung.fremd(k.group())
        if not treffer:
            return value
        teile: list[str] = []
        pos = 0
        for t in treffer:
            teile.append(value[pos : t.start])
            original = value[t.start : t.end]
            teile.append(
                f"[REDACTED:{t.type}]"
                if self.aktion == "redact"
                else self.zuordnung.platzhalter(t.type, original)
            )
            pos = t.end
        teile.append(value[pos:])
        return "".join(teile)

    def wert(self, v: Any, tiefe: int = 0) -> Any:
        """A nested value (tool arguments): every string."""
        if isinstance(v, str):
            return self.text(v)
        if not isinstance(v, (dict, list)):
            return v
        if tiefe >= MAX_TIEFE:
            if self._schuetzt:
                raise _fehlgeschlagen(
                    413, "The content is nested too deeply for the privacy filter"
                )
            self.unvollstaendig = True
            return v
        if isinstance(v, list):
            return [self.wert(x, tiefe + 1) for x in v]
        return {k: self.wert(x, tiefe + 1) for k, x in v.items()}

    def inhalt(self, content: str | list[dict[str, Any]]) -> str | list[dict[str, Any]]:
        """A message: text, or the text blocks of a multimodal array."""
        if isinstance(content, str):
            return self.text(content)
        blocks: list[dict[str, Any]] = []
        for block in content:
            if block.get("type") == "text" and isinstance(block.get("text"), str):
                blocks.append({**block, "text": self.text(block["text"])})
            else:
                self.files += 1
                blocks.append(block)
        return blocks

    def nachricht(self, msg: ChatMessage) -> ChatMessage:
        # The arguments of earlier tool calls stand in the history with **real** values — they
        # were translated back before execution. They go out again as placeholders.
        calls = tuple(replace(c, arguments=self.wert(c.arguments)) for c in msg.tool_calls)
        return replace(msg, content=self.inhalt(msg.content), tool_calls=calls)


def _mit_hinweis(messages: list[ChatMessage]) -> list[ChatMessage]:
    """The hint as its own system message after the existing ones: What stands before it stays
    word for word the same (prefix cache of the provider)."""
    i = 0
    while i < len(messages) and messages[i].role == "system":
        i += 1
    return [*messages[:i], ChatMessage(role="system", content=PLATZHALTER_HINWEIS), *messages[i:]]


def _unaufloesbar(n: int) -> ApiError:
    was = "one placeholder" if n == 1 else f"{n} placeholders"
    return ApiError(
        502,
        "PII_UNRESOLVED",
        f"The model's answer contains {was} that is not assigned to any protected value; "
        "it is not used.",
    )


def zurueckuebersetzen(text: str, zuordnung: PiiZuordnung) -> str:
    """Puts the values back in. An unknown placeholder makes the response unusable."""
    if "⟦" not in text:
        return text
    unbekannt = 0

    def ersetze(m: re.Match[str]) -> str:
        nonlocal unbekannt
        w = zuordnung.wert(m.group())
        if w is None:
            unbekannt += 1
            return m.group()
        return w

    aus = KLAMMER.sub(ersetze, text)
    if unbekannt:
        raise _unaufloesbar(unbekannt)
    return aus


def _zurueck_tief(v: Any, zuordnung: PiiZuordnung, tiefe: int = 0) -> Any:
    if isinstance(v, str):
        return zurueckuebersetzen(v, zuordnung)
    if tiefe >= MAX_TIEFE:
        return v
    if isinstance(v, list):
        return [_zurueck_tief(x, zuordnung, tiefe + 1) for x in v]
    if isinstance(v, dict):
        return {k: _zurueck_tief(x, zuordnung, tiefe + 1) for k, x in v.items()}
    return v


class PiiRueckhalter:
    """The stream with a hold-back buffer (spike V3): `gpt-4o-mini` sends placeholders
    spread over
    several pieces. From an open `⟦` on it is held back until `⟧` comes or the
    expression is too long for a placeholder — then it passes on unchanged."""

    def __init__(self, zuordnung: PiiZuordnung) -> None:
        self._zuordnung = zuordnung
        self._puffer = ""

    def delta(self, text: str) -> str:
        self._puffer += text
        offen = self._puffer.rfind("⟦")
        bis = len(self._puffer)
        if offen >= 0 and "⟧" not in self._puffer[offen:] and bis - offen <= MAX_PLATZHALTER:
            bis = offen
        if bis == 0:
            return ""
        raus, self._puffer = self._puffer[:bis], self._puffer[bis:]
        return zurueckuebersetzen(raus, self._zuordnung)

    def ende(self) -> str:
        """At the end of the stream: what was still held back."""
        rest, self._puffer = self._puffer, ""
        return zurueckuebersetzen(rest, self._zuordnung) if rest else ""


@dataclass(frozen=True)
class Schutz:
    """What the protection yielded for a call."""

    aktion: str
    #: What actually goes to the provider.
    messages: list[ChatMessage]
    counts: dict[str, int]
    #: Only when pseudonymizing: the mapping with which the response is translated back.
    zuordnung: PiiZuordnung | None = None

    def zurueck(self, result: CompletionResult) -> CompletionResult:
        """The response with real values: text and **tool arguments** — the caller executes those
        right away."""
        if self.zuordnung is None:
            return result
        z = self.zuordnung
        calls = [replace(c, arguments=_zurueck_tief(c.arguments, z)) for c in result.tool_calls]
        return replace(result, content=zurueckuebersetzen(result.content, z), tool_calls=calls)

    def rueckhalter(self) -> PiiRueckhalter | None:
        return PiiRueckhalter(self.zuordnung) if self.zuordnung is not None else None


def schuetze_aufruf(model: ModelConfig, messages: list[ChatMessage]) -> Schutz:
    """The outgoing content of a call to `model`, handled according to its action."""
    location = effective_data_location(model.data_location, model.api_base, model.litellm_model)
    # Images and PDFs first (ADR-051) — even when the text protection is off.
    if effective_file_action(location, model.file_action) == "block":
        dateien = _dateien(messages)
        if dateien:
            logger.info("pii: model=%s files=%d blocked", model.name, dateien)
            raise _dateien_gesperrt(dateien)
    aktion = effective_pii_action(location, model.pii_action)
    if aktion == "off":
        return Schutz(aktion, messages, {})
    lauf = _lauf.get() or PiiLauf()
    s = _Schuetzer(aktion, lauf.zuordnung)
    try:
        geschuetzt = [s.nachricht(m) for m in messages]
    except ApiError:
        raise
    except Exception as exc:
        # Only the error type into the log: A parser's message may quote the content.
        logger.warning("pii: Erkennung fehlgeschlagen (%s), Aktion %s", type(exc).__name__, aktion)
        if aktion != "measure":
            raise _fehlgeschlagen(500, "The privacy filter failed") from None
        return Schutz(aktion, messages, {})
    lauf.buche(aktion, s.counts)
    if s.counts or s.files or s.unvollstaendig:
        # Counters, never values (ADR-014, ADR-050).
        logger.info(
            "pii: model=%s action=%s counts=%s files=%d incomplete=%s",
            model.name,
            aktion,
            s.counts,
            s.files,
            s.unvollstaendig,
        )
    if aktion == "block" and s.counts:
        typen = ", ".join(sorted(s.counts))
        raise ApiError(
            422,
            "PII_BLOCKED",
            f"The content contains personal data ({typen}); this model does not let such "
            "calls out.",
        )
    if aktion == "measure":
        # Measuring changes nothing — the provider gets the same messages.
        return Schutz(aktion, messages, s.counts)
    if aktion == "pseudonymize":
        if not lauf.zuordnung.leer:
            geschuetzt = _mit_hinweis(geschuetzt)
        return Schutz(aktion, geschuetzt, s.counts, lauf.zuordnung)
    return Schutz(aktion, geschuetzt, s.counts)


def bericht_des_laufs() -> dict[str, dict[str, int]]:
    """The counters of the running execution (empty without a run or without hits)."""
    lauf = _lauf.get()
    return lauf.bericht() if lauf is not None else {}
