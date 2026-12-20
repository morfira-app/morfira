"""First-party LLM provider via LiteLLM (multi-provider gateway).

`litellm` is imported lazily, in a worker thread — the import is heavy (~30 s on the
appliance) and must neither slow down app startup or plugin reloads nor block the event loop.
`warmup()` loads it in the background right after start (ADR-054).
"""

import asyncio
import importlib
import json
import os
import re
from collections.abc import AsyncIterator
from typing import Any

import httpx

from app.pluginkernel.contracts import (
    ChatMessage,
    CompletionRequest,
    CompletionResult,
    LlmProviderPlugin,
    ModelConfig,
    ReachabilityResult,
    StreamChunk,
    ToolCall,
)


def _convert_message(message: ChatMessage) -> dict[str, Any]:
    if message.role == "tool":
        return {"role": "tool", "tool_call_id": message.tool_call_id, "content": message.content}
    converted: dict[str, Any] = {"role": message.role, "content": message.content}
    if message.tool_calls:
        converted["tool_calls"] = [
            {
                "id": call.id,
                "type": "function",
                "function": {"name": call.name, "arguments": json.dumps(call.arguments)},
            }
            for call in message.tool_calls
        ]
    return converted


_CLAUDE_ID = re.compile(r"^.*?(claude-.*)$")
_CLAUDE_MIT_SAMPLING = re.compile(
    r"^claude-(?:3|(?:opus|sonnet|haiku)-4(?:[-.][0-6])?(?:-\d{8})?$)"
)


def _nimmt_temperatur(litellm_model: str) -> bool:
    """Whether the model accepts `temperature`. Claude models after Opus/Sonnet 4.6 and Haiku 4.5 —
    Opus 4.7/4.8/5/5.5, Sonnet 5/5.5, Haiku 5.5, Fable — reject sampling parameters with HTTP 400
    ("`temperature` is deprecated for this model"). The rule therefore lists the **old** Claude
    models; a new one gets no temperature instead of failing. Other providers unchanged.
    Counterpart in Apps: `acceptsSampling` in the Anthropic driver."""
    treffer = _CLAUDE_ID.match(litellm_model)
    if treffer is None:
        return True
    return _CLAUDE_MIT_SAMPLING.match(treffer.group(1)) is not None


#: What goes into the request body per route (ADR-099) — as `extra_body`, so that LiteLLM passes it
#: on
#: unchanged instead of checking it against its list of the model's known parameters.
_THINKING_OFF: dict[str, dict[str, Any]] = {
    "reasoning_effort": {"reasoning_effort": "none"},
    "enable_thinking": {"chat_template_kwargs": {"enable_thinking": False}},
}


def _ohne_nachdenken(model: Any) -> dict[str, Any] | None:
    """The addition that switches off this model's thinking — or nothing.

    A local model that thinks before every answer uses up the deadline and the token limit
    on text nobody reads: in spike V2 of the personal assistant that produced empty answers
    and timeouts. Unknown values are not passed along (the administration rejects them)."""
    weg = (getattr(model, "capabilities", None) or {}).get("thinking_off")
    return _THINKING_OFF.get(weg) if isinstance(weg, str) else None


def _call_kwargs(request: CompletionRequest) -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "model": request.model.litellm_model,
        "messages": [_convert_message(m) for m in request.messages],
        "timeout": request.timeout_s,
        "num_retries": request.retries,
    }
    if request.tools:
        kwargs["tools"] = request.tools
    if request.model.api_key:
        kwargs["api_key"] = request.model.api_key
    if request.model.api_base:
        kwargs["api_base"] = request.model.api_base
    if request.temperature is not None and _nimmt_temperatur(request.model.litellm_model):
        kwargs["temperature"] = request.temperature
    if request.max_tokens is not None:
        kwargs["max_tokens"] = request.max_tokens
    ohne = _ohne_nachdenken(request.model)
    if ohne is not None:
        kwargs["extra_body"] = ohne
    return kwargs


def _parse_tool_calls(message: Any) -> list[ToolCall]:
    calls = []
    for call in getattr(message, "tool_calls", None) or []:
        raw = call.function.arguments
        try:
            arguments = json.loads(raw) if isinstance(raw, str) and raw else (raw or {})
        except json.JSONDecodeError:
            arguments = {"_raw": raw}
        calls.append(ToolCall(id=call.id, name=call.function.name, arguments=arguments))
    return calls


_litellm_modul: Any = None


async def _litellm() -> Any:
    """LiteLLM, loaded in a thread (ADR-054): the import takes ~30 s on the installation and would
    block
    every other request in the event loop for that long. Afterwards the module is ready."""
    global _litellm_modul
    if _litellm_modul is None:
        _litellm_modul = await asyncio.to_thread(importlib.import_module, "litellm")
    return _litellm_modul


# --- Reachability without a language call (ADR-072) --------------------------------------

#: A probe does not wait like a language call (`llm_timeout_s`, default 120 s, plus
#: retries): whoever waits longer than that for a model list has their answer.
PROBE_TIMEOUT_S = 10.0

_ANTHROPIC_BASE = "https://api.anthropic.com"
#: Where the model list lives without a configured address. Another OpenAI-compatible provider
#: without an
#: address stays unchecked instead of failing on a guessed address.
_STANDARD_BASIS = {
    "openai": "https://api.openai.com/v1",
    "openrouter": "https://openrouter.ai/api/v1",
}
_OLLAMA_BASE = "http://localhost:11434"
#: Providers with an OpenAI-compatible model list under `{api_base}/models`.
_OPENAI_LISTE = frozenset(
    {
        "openai",
        "openrouter",
        "hosted_vllm",
        "lm_studio",
        "deepseek",
        "groq",
        "mistral",
        "together_ai",
        "xai",
        "fireworks_ai",
        "litellm_proxy",
        "custom_openai",
        "openai_like",
    }
)
_OLLAMA = frozenset({"ollama", "ollama_chat"})


def _client() -> httpx.AsyncClient:
    """Own, short-lived client — replaced in tests by one with `MockTransport`."""
    return httpx.AsyncClient(timeout=PROBE_TIMEOUT_S, follow_redirects=False)


def _anthropic_basis(api_base: str | None) -> str:
    basis = (api_base or _ANTHROPIC_BASE).rstrip("/")
    for endung in ("/v1/messages", "/v1"):
        if basis.endswith(endung):
            return basis[: -len(endung)]
    return basis


def _http_befund(status: int) -> ReachabilityResult:
    if status in (401, 403):
        return ReachabilityResult(ok=False, detail=f"Schlüssel abgelehnt (HTTP {status})")
    return ReachabilityResult(ok=False, detail=f"Anbieter antwortet mit HTTP {status}")


async def _anthropic(name: str, base: str | None, key: str | None) -> ReachabilityResult:
    if not key:
        return ReachabilityResult(ok=False, detail="kein Schlüssel hinterlegt")
    async with _client() as client:
        antwort = await client.get(
            f"{_anthropic_basis(base)}/v1/models/{name}",
            headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
        )
    if antwort.status_code == 404:
        return ReachabilityResult(
            ok=False, detail=f"Anbieter kennt das Modell „{name}“ nicht", listed=False
        )
    if antwort.status_code >= 300:
        return _http_befund(antwort.status_code)
    return ReachabilityResult(ok=True, detail="Anbieter kennt das Modell", listed=True)


def _ids(body: Any, feld: str, liste: str) -> list[str] | None:
    eintraege = body.get(liste) if isinstance(body, dict) else body
    if not isinstance(eintraege, list):
        return None
    return [str(e.get(feld)) for e in eintraege if isinstance(e, dict) and e.get(feld)]


def _in_liste(name: str, ids: list[str] | None, wo: str) -> ReachabilityResult:
    if ids is None:
        return ReachabilityResult(ok=True, detail=f"{wo} erreichbar")
    if name in ids or f"{name}:latest" in ids:
        return ReachabilityResult(ok=True, detail=f"{wo} erreichbar, Modell gelistet", listed=True)
    return ReachabilityResult(
        ok=True, detail=f"{wo} erreichbar, Modell „{name}“ nicht in der Liste", listed=False
    )


async def _openai_liste(name: str, basis: str, key: str | None) -> ReachabilityResult:
    async with _client() as client:
        antwort = await client.get(
            f"{basis.rstrip('/')}/models",
            headers={"Authorization": f"Bearer {key}"} if key else {},
        )
    if antwort.status_code >= 300:
        return _http_befund(antwort.status_code)
    try:
        ids = _ids(antwort.json(), "id", "data")
    except ValueError:
        ids = None
    return _in_liste(name, ids, "Modellliste")


async def _ollama(name: str, base: str | None) -> ReachabilityResult:
    async with _client() as client:
        antwort = await client.get(f"{(base or _OLLAMA_BASE).rstrip('/')}/api/tags")
    if antwort.status_code >= 300:
        return _http_befund(antwort.status_code)
    try:
        ids = _ids(antwort.json(), "name", "models")
    except ValueError:
        ids = None
    return _in_liste(name, ids, "Ollama")


class LiteLlmProvider(LlmProviderPlugin):
    async def check_reachable(self, model: ModelConfig) -> ReachabilityResult | None:
        """Reachability via the provider's model list or model info — **no**
        language call, hence no tokens (ADR-072). Anthropic: `GET /v1/models/{id}` (key
        and model checked); OpenAI-compatible: `GET {api_base}/models`; Ollama: `/api/tags`.
        Other providers: `None` — unchecked, never "OK"."""
        litellm = await _litellm()
        try:
            name, anbieter, schluessel, base = litellm.get_llm_provider(
                model=model.litellm_model, api_base=model.api_base
            )
        except Exception as exc:
            return ReachabilityResult(ok=False, detail=f"Anbieter nicht erkennbar: {exc}"[:200])
        key = model.api_key or schluessel or os.getenv(f"{str(anbieter).upper()}_API_KEY")
        try:
            if anbieter == "anthropic":
                return await _anthropic(name, base, key)
            if anbieter in _OPENAI_LISTE:
                basis = base or _STANDARD_BASIS.get(anbieter)
                if basis is None:
                    return None
                if model.api_base is None and not key:
                    # A public service without a key: the language call would fail just the same.
                    return ReachabilityResult(ok=False, detail="kein Schlüssel hinterlegt")
                return await _openai_liste(name, basis, key)
            if anbieter in _OLLAMA:
                return await _ollama(name, base)
        except httpx.HTTPError as exc:
            return ReachabilityResult(
                ok=False, detail=f"nicht erreichbar: {type(exc).__name__}: {exc}"[:200]
            )
        return None

    async def warmup(self) -> None:
        await _litellm()

    async def complete(self, request: CompletionRequest) -> CompletionResult:
        litellm = await _litellm()

        response = await litellm.acompletion(**_call_kwargs(request))
        usage = getattr(response, "usage", None)
        choice = response.choices[0]
        return CompletionResult(
            content=choice.message.content or "",
            tokens_in=getattr(usage, "prompt_tokens", 0) or 0,
            tokens_out=getattr(usage, "completion_tokens", 0) or 0,
            finish_reason=choice.finish_reason or "stop",
            tool_calls=_parse_tool_calls(choice.message),
        )

    #: Core ADR-087: tool calls arrive piecemeal in the stream (per index identifier, name and parts
    #: of the arguments) and are assembled here.
    streams_tool_calls = True

    async def stream(self, request: CompletionRequest) -> AsyncIterator[StreamChunk]:
        litellm = await _litellm()

        response = await litellm.acompletion(
            **_call_kwargs(request), stream=True, stream_options={"include_usage": True}
        )
        tokens_in: int | None = None
        tokens_out: int | None = None
        teile: dict[int, dict[str, str]] = {}
        async for chunk in response:
            usage = getattr(chunk, "usage", None)
            if usage is not None:
                tokens_in = getattr(usage, "prompt_tokens", None)
                tokens_out = getattr(usage, "completion_tokens", None)
            if chunk.choices:
                delta_obj = chunk.choices[0].delta
                for tc in getattr(delta_obj, "tool_calls", None) or []:
                    index = getattr(tc, "index", 0) or 0
                    teil = teile.setdefault(index, {"id": "", "name": "", "args": ""})
                    if getattr(tc, "id", None):
                        teil["id"] = tc.id
                    fn = getattr(tc, "function", None)
                    if fn is not None:
                        if getattr(fn, "name", None):
                            teil["name"] += fn.name
                        if getattr(fn, "arguments", None):
                            teil["args"] += fn.arguments
                delta = delta_obj.content or ""
                if delta:
                    yield StreamChunk(delta=delta)
        calls = []
        for index in sorted(teile):
            teil = teile[index]
            try:
                arguments = json.loads(teil["args"]) if teil["args"] else {}
            except json.JSONDecodeError:
                arguments = {"_raw": teil["args"]}
            calls.append(
                ToolCall(id=teil["id"] or f"call_{index}", name=teil["name"], arguments=arguments)
            )
        yield StreamChunk(
            done=True, tokens_in=tokens_in, tokens_out=tokens_out, tool_calls=tuple(calls)
        )
