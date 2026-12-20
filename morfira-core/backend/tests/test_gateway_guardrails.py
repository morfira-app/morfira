"""Content guardrail layer tests (N5): config parsing, input/output guards, run/stream wrappers."""

import uuid

import pytest

from app.core.errors import ApiError
from app.gateway.execution import RESULT_EVENT, ExecutionMode, ExecutionResult
from app.gateway.executor import SetupInvocation
from app.gateway.guardrails_content import (
    guard_input,
    guard_output,
    parse_guardrail_config,
    run_with_guardrails,
    stream_with_guardrails,
)
from app.gateway.resolver import ResolvedSetup
from app.pluginkernel.contracts import ChatMessage


def _setup(guardrail: dict | None) -> ResolvedSetup:
    config = {"guardrail": guardrail} if guardrail is not None else {}
    return ResolvedSetup(
        id=uuid.uuid4(), slug="s", name="S", mode="rag", model_name="m", config=config
    )


def _inv(text: str) -> SetupInvocation:
    return SetupInvocation(messages=[ChatMessage(role="user", content=text)])


async def _noop_stream(setup, invocation):
    for _ in ():
        yield _


def _mode(run=None, stream=None) -> ExecutionMode:
    async def _default_run(setup, invocation):
        return ExecutionResult(content="")

    return ExecutionMode(name="fake", run=run or _default_run, stream=stream or _noop_stream)


# ── config parsing ────────────────────────────────────────────────────────────


def test_parse_config_disabled():
    assert parse_guardrail_config(None) is None
    assert parse_guardrail_config({}) is None
    assert parse_guardrail_config({"guardrail": {"pii": []}}) is None
    assert (
        parse_guardrail_config(
            {"guardrail": {"pii": ["email"], "on_input": False, "on_output": False}}
        )
        is None
    )


def test_parse_config_enabled():
    cfg = parse_guardrail_config({"guardrail": {"pii": ["email"], "action": "block"}})
    assert cfg is not None
    assert cfg.action == "block"
    assert "email" in cfg.pii


# ── input guard ───────────────────────────────────────────────────────────────


def test_guard_input_redacts_and_reports():
    cfg = parse_guardrail_config({"guardrail": {"pii": ["email"]}})
    inv, report = guard_input(cfg, _inv("Frage von a@b.de"))
    assert report == {"email": 1}
    assert "a@b.de" not in inv.messages[0].content


def test_guard_input_block_raises():
    cfg = parse_guardrail_config({"guardrail": {"pii": ["email"], "action": "block"}})
    with pytest.raises(ApiError):
        guard_input(cfg, _inv("Frage von a@b.de"))


# ── output guard ──────────────────────────────────────────────────────────────


def test_guard_output_redacts_and_merges_report():
    cfg = parse_guardrail_config({"guardrail": {"pii": ["email"]}})
    out = guard_output(cfg, ExecutionResult(content="Antwort an a@b.de"), {"email": 1})
    assert "a@b.de" not in out.content
    assert out.guardrail == {"input": {"email": 1}, "output": {"email": 1}}


def test_guard_output_block_sets_content_filter():
    cfg = parse_guardrail_config({"guardrail": {"pii": ["email"], "action": "block"}})
    out = guard_output(cfg, ExecutionResult(content="Antwort an a@b.de"), {})
    assert out.finish_reason == "content_filter"
    assert "a@b.de" not in out.content


# ── run/stream wrappers ───────────────────────────────────────────────────────


async def test_run_guards_everything_that_goes_to_the_model_and_the_output():
    """**Audit S-09.** What is redacted is no longer the request before the mode, but every message
    at the model call — that is where the RAG context and tool results are present too, which the
    mode only
    adds *within* its execution. The mode here does exactly that."""
    from app.gateway.guardrails_content import redact_outgoing

    seen: dict[str, list[str]] = {}

    async def run(setup, invocation):
        # Like `prepare_setup`: the context only joins here — formerly past the guard.
        messages = [*invocation.messages, ChatMessage(role="system", content="Kontext: rag@b.de")]
        seen["contents"] = [m.content for m in redact_outgoing(messages)]
        return ExecutionResult(content="Antwort an out@b.de")

    setup = _setup({"pii": ["email"]})
    result = await run_with_guardrails(_mode(run=run), setup, _inv("Frage von in@b.de"))
    assert not any("in@b.de" in c for c in seen["contents"])  # the request
    assert not any("rag@b.de" in c for c in seen["contents"])  # the context supplied later
    assert "out@b.de" not in result.content  # the answer
    assert result.guardrail == {"input": {"email": 2}, "output": {"email": 1}}


async def test_without_a_guardrail_nothing_is_touched():
    """Without configuration the chokepoint is a no-op — otherwise it would redact every model call
    of the instance, including those without a guardrail."""
    from app.gateway.guardrails_content import redact_outgoing

    messages = [ChatMessage(role="user", content="a@b.de")]
    assert redact_outgoing(messages) is messages


async def test_run_passthrough_when_unconfigured():
    async def run(setup, invocation):
        return ExecutionResult(content="Antwort an out@b.de")

    result = await run_with_guardrails(_mode(run=run), _setup(None), _inv("in@b.de"))
    assert result.content == "Antwort an out@b.de"  # not redacted
    assert result.guardrail is None


async def test_stream_buffers_tokens_and_redacts_output():
    async def stream(setup, invocation):
        yield {"type": "token", "token": "Teil out@b.de"}
        yield {"type": RESULT_EVENT, "result": ExecutionResult(content="Voll out@b.de")}

    setup = _setup({"pii": ["email"], "on_input": False})  # output-only
    events = [ev async for ev in stream_with_guardrails(_mode(stream=stream), setup, _inv("hi"))]
    tokens = [ev for ev in events if ev.get("type") == "token"]
    assert len(tokens) == 1  # live token suppressed, one redacted token emitted
    assert "out@b.de" not in tokens[0]["token"]
    result_ev = next(ev for ev in events if ev.get("type") == RESULT_EVENT)
    assert "out@b.de" not in result_ev["result"].content
