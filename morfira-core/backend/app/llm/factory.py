"""LLM factory: the single place that resolves a model name to a provider
plugin and executes completions (ADR-005).

Dispatch goes through the plugin registry (`llm_provider` contract) —
never via provider switches.
"""

import logging
from collections.abc import AsyncIterator, Callable
from dataclasses import replace
from typing import cast

from app.core.errors import ApiError
from app.db.settings_service import get_settings_service
from app.gateway.pii_schutz import schuetze_aufruf
from app.llm.model_registry import get_model_registry
from app.pluginkernel.contracts import (
    ChatMessage,
    CompletionRequest,
    CompletionResult,
    LlmProviderPlugin,
    ModelConfig,
    StreamChunk,
    ToolCall,
)
from app.pluginkernel.registry import get_plugin_registry
from app.tracing import span

logger = logging.getLogger(__name__)


async def _resolve(model_name: str) -> tuple[ModelConfig, LlmProviderPlugin]:
    model = await get_model_registry().get(model_name)
    if model is None:
        raise ApiError(404, "MODEL_NOT_FOUND", f"Unknown model '{model_name}'")
    provider = get_plugin_registry().get(LlmProviderPlugin.contract_type, model.provider)
    if provider is None:
        raise ApiError(
            503,
            "PROVIDER_NOT_AVAILABLE",
            f"LLM provider plugin '{model.provider}' is not loaded",
        )
    return model, cast(LlmProviderPlugin, provider)


def _build_request(
    model: ModelConfig,
    messages: list[ChatMessage],
    temperature: float | None,
    max_tokens: int | None,
    tools: list[dict] | None = None,
) -> CompletionRequest:
    settings = get_settings_service()
    return CompletionRequest(
        model=model,
        messages=messages,
        temperature=temperature if temperature is not None else model.temperature_default,
        max_tokens=max_tokens,
        timeout_s=settings.get_int("llm_timeout_s", 120),
        retries=settings.get_int("llm_max_retries", 2),
        tools=tools or [],
    )


async def complete(
    model_name: str,
    messages: list[ChatMessage],
    temperature: float | None = None,
    max_tokens: int | None = None,
    tools: list[dict] | None = None,
) -> CompletionResult:
    async with span("llm.complete", kind="llm", model=model_name) as sp:
        model, provider = await _resolve(model_name)
        # The chokepoint of the content guardrail (ADR-014, audit S-09): here — and only here —
        # messages leave the house, including RAG context and tool results. A no-op without an
        # active guardrail. Imported lazily, because the guardrail points back to the factory
        # via the execution registry (cycle at module level).
        from app.gateway.guardrails_content import redact_outgoing

        # After that the model's PII protection (ADR-050): if the call goes to an external model,
        # personal values leave the house only as placeholders. First the setup's guardrail, then
        # the model — what the guardrail has already blacked out is no longer a value.
        schutz = schuetze_aufruf(model, redact_outgoing(messages))
        sp.set("pii_action", schutz.aktion)
        if schutz.counts:
            sp.set("pii_counts", schutz.counts)
        request = _build_request(model, schutz.messages, temperature, max_tokens, tools)
        try:
            result = await provider.complete(request)
        except ApiError:
            raise
        except Exception:
            logger.exception("LLM completion failed for model %r", model_name)
            raise ApiError(502, "LLM_ERROR", "LLM call failed") from None
        sp.set("tokens_in", result.tokens_in)
        sp.set("tokens_out", result.tokens_out)
        sp.set("finish_reason", result.finish_reason)
        # Text and tool arguments with the real values — the caller executes the arguments
        # right away. An unknown placeholder is an error, never a value in a record.
        return schutz.zurueck(result)


async def stream_complete(
    model_name: str,
    messages: list[ChatMessage],
    temperature: float | None = None,
    max_tokens: int | None = None,
    tools: list[dict] | None = None,
    on_delta: Callable[[str], None] | None = None,
) -> CompletionResult:
    """Like :func:`complete`, but the text arrives **piece by piece** at ``on_delta`` (Core
    ADR-087).

    The same path as ``complete``: guardrail, the model's PII protection (the retainer holds back
    placeholders until they are complete), translating the tool arguments back. A provider
    without ``streams_tool_calls`` gets the request with tools through ``complete`` — the text
    then arrives in one piece. Without tools every provider streams."""
    async with span("llm.stream", kind="llm", model=model_name) as sp:
        model, provider = await _resolve(model_name)
        from app.gateway.guardrails_content import redact_outgoing

        if tools and not getattr(provider, "streams_tool_calls", False):
            result = await complete(model_name, messages, temperature, max_tokens, tools)
            if on_delta is not None and result.content and not result.tool_calls:
                on_delta(result.content)
            return result
        schutz = schuetze_aufruf(model, redact_outgoing(messages))
        sp.set("pii_action", schutz.aktion)
        request = _build_request(model, schutz.messages, temperature, max_tokens, tools)
        halter = schutz.rueckhalter()
        sichtbar: list[str] = []
        tokens_in = tokens_out = 0
        calls: list[ToolCall] = []
        try:
            async for chunk in provider.stream(request):
                text = (
                    chunk.delta
                    if halter is None
                    else (halter.delta(chunk.delta) if chunk.delta else "")
                )
                if chunk.done:
                    if halter is not None:
                        text += halter.ende()
                    tokens_in = chunk.tokens_in or 0
                    tokens_out = chunk.tokens_out or 0
                    calls = list(chunk.tool_calls)
                if text:
                    sichtbar.append(text)
                    if on_delta is not None:
                        on_delta(text)
        except ApiError:
            raise
        except Exception:
            logger.exception("LLM stream failed for model %r", model_name)
            raise ApiError(502, "LLM_ERROR", "LLM call failed") from None
        sp.set("tokens_in", tokens_in)
        sp.set("tokens_out", tokens_out)
        # The text is already translated back (retainer); the tool arguments not yet.
        argumente = schutz.zurueck(CompletionResult(content="", tool_calls=calls))
        return CompletionResult(
            content="".join(sichtbar),
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            finish_reason="tool_calls" if calls else "stop",
            tool_calls=argumente.tool_calls,
        )


async def probe(model_name: str) -> dict[str, object]:
    """Really address a model once and report whether it answers.

    Deliberately **not** via `complete()`: it normalizes every provider error to
    `ApiError(502, "LLM call failed")` and throws the reason away (`from None`) — right for the
    production path, worthless for a test. Whoever presses “Testen” (test) wants to read *why* it
    does not work: a rejected key, an unknown model name and an unreachable host
    require three different remedies.

    Answer shape as with the MCP test (`app/tools/mcp.py:56`): a failed attempt is a
    **result**, not a server error. Only "model does not exist" stays the 404 from `_resolve`.
    """
    model, provider = await _resolve(model_name)
    request = _build_request(
        model,
        [ChatMessage(role="user", content="ping")],
        temperature=None,
        # The cheapest request that goes the whole way: resolution, key decryption,
        # network and the provider's answer. A model that answers here is reachable.
        max_tokens=1,
    )
    try:
        result = await provider.complete(request)
    except Exception as exc:
        logger.warning("model probe failed for %r", model_name, exc_info=True)
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"[:200]}
    return {"ok": True, "tokens_in": result.tokens_in, "tokens_out": result.tokens_out}


async def probe_reachable(model_name: str) -> dict[str, object]:
    """Is the model reachable — **without** a language call (ADR-072)?

    For the operations status that asks regularly. `probe()` above sends “ping” with
    `max_tokens=1` to the model: right for the “Testen” (test) button (a human wants to know whether
    it
    answers), wrong for a check that runs every quarter of an hour — every run would cost tokens
    that no counting point books. Here the plugin asks the provider's model list or model
    information (`LlmProviderPlugin.check_reachable`).

    Answer: `ok` True/False, `None` = this provider cannot say without a language call;
    `listed` False = reachable, but the model is not in the list."""
    model, provider = await _resolve(model_name)
    try:
        befund = await provider.check_reachable(model)
    except Exception as exc:
        logger.warning("reachability probe failed for %r", model_name, exc_info=True)
        return {"ok": False, "detail": f"{type(exc).__name__}: {exc}"[:200]}
    if befund is None:
        return {"ok": None, "detail": "ohne Sprachaufruf nicht prüfbar"}
    return {"ok": befund.ok, "detail": befund.detail, "listed": befund.listed}


async def stream(
    model_name: str,
    messages: list[ChatMessage],
    temperature: float | None = None,
    max_tokens: int | None = None,
) -> AsyncIterator[StreamChunk]:
    from app.gateway.guardrails_content import redact_outgoing  # s. complete(): Import-Zyklus

    model, provider = await _resolve(model_name)
    schutz = schuetze_aufruf(model, redact_outgoing(messages))
    request = _build_request(model, schutz.messages, temperature, max_tokens)
    halter = schutz.rueckhalter()
    async for chunk in provider.stream(request):
        if halter is None:
            yield chunk
            continue
        # A placeholder often arrives spread over several pieces (spike V3): the buffer holds back
        # from `⟦`
        # until it is complete, and passes it on with the real value.
        text = halter.delta(chunk.delta) if chunk.delta else ""
        if chunk.done:
            text += halter.ende()
        if text or chunk.done:
            yield replace(chunk, delta=text)
