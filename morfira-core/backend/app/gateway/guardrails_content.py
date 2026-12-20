"""Content guardrail layer (N5, ADR-014).

A cross-cutting PII / deny-list filter wrapped around **every** setup execution
(Execution-Mode-Registry): input redaction *before* the (possibly external) model —
the sovereignty/DSGVO lever — and output redaction/blocking *after*. No mode
branching and no bypass: the three routers (dynamic / openai_gateway / mcp_server)
call ``run_with_guardrails`` / ``stream_with_guardrails`` instead of ``mode.run`` /
``mode.stream``. When no guardrail is configured on the setup, everything passes through
unchanged (no overhead, no behaviour change).

Detection is the deterministic, dependency-free regex detector in ``app.gateway.pii``.
Reports carry only per-type **counts**, never the PII values.
"""

from __future__ import annotations

import logging
import re
from collections.abc import AsyncIterator
from contextvars import ContextVar
from dataclasses import dataclass, replace
from typing import Any

from app.core.errors import ApiError
from app.gateway.execution import RESULT_EVENT, ExecutionMode, ExecutionResult, StreamEvent
from app.gateway.executor import SetupInvocation
from app.gateway.pii import PII_TYPES, redact, redact_patterns
from app.gateway.pii_schutz import bericht_des_laufs, pii_lauf
from app.gateway.resolver import ResolvedSetup
from app.pluginkernel.contracts import ChatMessage

logger = logging.getLogger(__name__)

_DEFAULT_PLACEHOLDER = "[REDACTED:{type}]"
_BLOCK_MESSAGE = "The answer was blocked by the content guardrail."


@dataclass(frozen=True)
class GuardrailConfig:
    pii: tuple[str, ...]
    deny: tuple[re.Pattern[str], ...]
    action: str  # "redact" | "block"
    on_input: bool
    on_output: bool
    placeholder: str


def _compile_deny(patterns: Any) -> tuple[re.Pattern[str], ...]:
    out: list[re.Pattern[str]] = []
    for p in patterns if isinstance(patterns, list) else []:
        if not isinstance(p, str) or not p:
            continue
        try:
            out.append(re.compile(p))
        except re.error:
            logger.warning("content guardrail: ignoring invalid deny pattern")
    return tuple(out)


def parse_guardrail_config(config: dict[str, Any] | None) -> GuardrailConfig | None:
    """Reads ``setup.config['guardrail']``; returns None when absent/empty/disabled (→ no-op)."""
    raw = (config or {}).get("guardrail")
    if not isinstance(raw, dict):
        return None
    pii = tuple(t for t in PII_TYPES if t in (raw.get("pii") or []))
    deny = _compile_deny(raw.get("deny"))
    if not pii and not deny:
        return None
    on_input = raw.get("on_input", True) is not False
    on_output = raw.get("on_output", True) is not False
    if not (on_input or on_output):
        return None
    action = "block" if raw.get("action") == "block" else "redact"
    placeholder = raw.get("placeholder") or _DEFAULT_PLACEHOLDER
    if not isinstance(placeholder, str):
        placeholder = _DEFAULT_PLACEHOLDER
    return GuardrailConfig(pii, deny, action, on_input, on_output, placeholder)


def _scan(cfg: GuardrailConfig, text: str) -> tuple[str, dict[str, int]]:
    """Applies PII redaction then the deny-list to a string; returns (redacted, per-type counts)."""
    counts: dict[str, int] = {}
    out = text
    if cfg.pii:
        out, pii_counts = redact(out, cfg.pii, cfg.placeholder)
        counts.update(pii_counts)
    if cfg.deny:
        deny_ph = (
            cfg.placeholder.format(type="deny") if "{type}" in cfg.placeholder else cfg.placeholder
        )
        out, n = redact_patterns(out, cfg.deny, deny_ph)
        if n:
            counts["deny"] = n
    return out, counts


def _scan_content(
    cfg: GuardrailConfig, content: str | list[dict[str, Any]]
) -> tuple[str | list[dict[str, Any]], dict[str, int]]:
    """Scans a message content: a plain string, or the text blocks of a multimodal array."""
    if isinstance(content, str):
        return _scan(cfg, content)
    if isinstance(content, list):
        total: dict[str, int] = {}
        blocks: list[dict[str, Any]] = []
        for block in content:
            if (
                isinstance(block, dict)
                and block.get("type") == "text"
                and isinstance(block.get("text"), str)
            ):
                red, counts = _scan(cfg, block["text"])
                blocks.append({**block, "text": red})
                for k, v in counts.items():
                    total[k] = total.get(k, 0) + v
            else:
                blocks.append(block)
        return blocks, total
    return content, {}


#: The guardrail of the running setup — set for the duration of an execution, read at the
#: **one** place where messages leave the house (`app/llm/factory.py`).
#:
#: Audit S-09: before, `run_with_guardrails` redacted only `invocation.messages` **before**
#: `mode.run`.
#: The RAG context, however, is only added as a system message **inside** `prepare_setup`,
#: tool results join in follow-up iterations — both bypassed the guard. A RAG setup
#: against a cloud model thereby sent PII from the knowledge base outward unfiltered, that is,
#: exactly
#: the case that ADR-014 is meant to prevent.
active_guardrail: ContextVar[GuardrailConfig | None] = ContextVar("active_guardrail", default=None)

#: Counters of the running execution (the same lifetime as `active_guardrail`).
guardrail_counts: ContextVar[dict[str, int] | None] = ContextVar("guardrail_counts", default=None)


def redact_outgoing(messages: list[ChatMessage]) -> list[ChatMessage]:
    """Redact every message **immediately before the model** — the chokepoint.

    RAG context, tool results and follow-up iterations arrive here; further up there is no
    place where everything is present together. Without an active guardrail a no-op."""
    cfg = active_guardrail.get()
    if cfg is None or not cfg.on_input:
        return messages
    report = guardrail_counts.get()
    out: list[ChatMessage] = []
    for msg in messages:
        red, counts = _scan_content(cfg, msg.content)
        if not counts:
            out.append(msg)
            continue
        if cfg.action == "block":
            raise ApiError(422, "GUARDRAIL_BLOCKED", "Input blocked by the content guardrail.")
        out.append(replace(msg, content=red))
        if report is not None:
            for key, value in counts.items():
                report[key] = report.get(key, 0) + value
    return out


def guard_input(
    cfg: GuardrailConfig, invocation: SetupInvocation
) -> tuple[SetupInvocation, dict[str, int]]:
    """Redacts (or blocks) PII/deny matches in every input message before the model sees them."""
    report: dict[str, int] = {}
    new_messages: list[ChatMessage] = []
    for msg in invocation.messages:
        red, counts = _scan_content(cfg, msg.content)
        if counts:
            if cfg.action == "block":
                raise ApiError(422, "GUARDRAIL_BLOCKED", "Input blocked by the content guardrail.")
            new_messages.append(replace(msg, content=red))
            for k, v in counts.items():
                report[k] = report.get(k, 0) + v
        else:
            new_messages.append(msg)
    if not report:
        return invocation, {}
    return replace(invocation, messages=new_messages), report


def guard_output(
    cfg: GuardrailConfig, result: ExecutionResult, input_report: dict[str, int]
) -> ExecutionResult:
    """Redacts/blocks PII/deny in the final content; attaches the redaction report (counts only)."""
    output_report: dict[str, int] = {}
    if cfg.on_output and isinstance(result.content, str):
        red, counts = _scan(cfg, result.content)
        if counts:
            output_report = counts
            if cfg.action == "block":
                result.content = _BLOCK_MESSAGE
                result.finish_reason = "content_filter"
            else:
                result.content = red
    report: dict[str, Any] = {}
    if input_report:
        report["input"] = input_report
    if output_report:
        report["output"] = output_report
    if report:
        result.guardrail = report
    return result


def _log(setup: ResolvedSetup, result: ExecutionResult) -> None:
    if result.guardrail:
        logger.info("content guardrail: setup=%s redactions=%s", setup.slug, result.guardrail)


def _mit_pii_bericht(result: ExecutionResult) -> ExecutionResult:
    """Attaches the counters of PII protection (ADR-050): action → type → count, never values."""
    bericht = bericht_des_laufs()
    if bericht:
        result.guardrail = {**(result.guardrail or {}), "pii": bericht}
    return result


async def run_with_guardrails(
    mode: ExecutionMode, setup: ResolvedSetup, invocation: SetupInvocation
) -> ExecutionResult:
    """Drop-in for ``mode.run`` with input+output content guardrails (no-op if unconfigured).

    Every execution is **one** run of PII protection (ADR-050): all model calls in it — the
    steps of the tool loop, the roles of a council — share the same assignment of
    placeholders, and the report adds them up."""
    with pii_lauf():
        return _mit_pii_bericht(await _run_with_guardrails(mode, setup, invocation))


async def _run_with_guardrails(
    mode: ExecutionMode, setup: ResolvedSetup, invocation: SetupInvocation
) -> ExecutionResult:
    cfg = parse_guardrail_config(setup.config)
    if cfg is None:
        return await mode.run(setup, invocation)
    input_report: dict[str, int] = {}
    # No longer redact here, but at the model call (S-09): RAG context and
    # tool results are present there too. The guardrail travels along as a context variable — no
    # signature change to the modes, no second way past it.
    cfg_token = active_guardrail.set(cfg)
    counts_token = guardrail_counts.set(input_report)
    try:
        result = await mode.run(setup, invocation)
    finally:
        active_guardrail.reset(cfg_token)
        guardrail_counts.reset(counts_token)
    result = guard_output(cfg, result, input_report)
    _log(setup, result)
    return result


async def stream_with_guardrails(
    mode: ExecutionMode, setup: ResolvedSetup, invocation: SetupInvocation
) -> AsyncIterator[StreamEvent]:
    """Drop-in for ``mode.stream``. Input guard applies before the model; with an output guard
    active the token deltas are buffered and the redacted content is emitted once (no unredacted
    token leak — live streaming is intentionally traded for compliance).

    Like ``run_with_guardrails`` one run of PII protection (ADR-050); a failure of the protection
    (blocked, not assignable) becomes the error event."""
    with pii_lauf():
        try:
            async for ev in _stream_with_guardrails(mode, setup, invocation):
                if ev.get("type") == RESULT_EVENT:
                    ev = {**ev, "result": _mit_pii_bericht(ev["result"])}
                yield ev
        except ApiError as exc:
            yield {"type": "error", "code": exc.code, "message": exc.message}


async def _stream_with_guardrails(
    mode: ExecutionMode, setup: ResolvedSetup, invocation: SetupInvocation
) -> AsyncIterator[StreamEvent]:
    cfg = parse_guardrail_config(setup.config)
    if cfg is None:
        async for ev in mode.stream(setup, invocation):
            yield ev
        return

    input_report: dict[str, int] = {}
    # As in the non-streaming path: redaction happens at the model call (S-09), not beforehand — RAG
    # context and tool results are present there. A block becomes the error event, as before.
    cfg_token = active_guardrail.set(cfg)
    counts_token = guardrail_counts.set(input_report)
    buffer_tokens = cfg.on_output
    try:
        async for ev in mode.stream(setup, invocation):
            if buffer_tokens and ev.get("type") == "token":
                continue  # suppress live tokens; the redacted content is emitted with the result
            if ev.get("type") == RESULT_EVENT:
                result = guard_output(cfg, ev["result"], input_report)
                if buffer_tokens and isinstance(result.content, str):
                    yield {"type": "token", "token": result.content}
                _log(setup, result)
                yield {**ev, "result": result}
                continue
            yield ev
    except ApiError as exc:
        yield {"type": "error", "code": exc.code, "message": exc.message}
    finally:
        active_guardrail.reset(cfg_token)
        guardrail_counts.reset(counts_token)
