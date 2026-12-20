"""Reachability of a LiteLLM model without a language call (ADR-072).

The operations report regularly asks whether the models are reachable. A language call (“ping”,
``max_tokens=1``) costs tokens on every run that no counting point books — the probe therefore asks
the provider's model list or model info. What is checked here is **which** request it makes
and how it reads the answer; nothing goes onto the network (``httpx.MockTransport``).
"""

from collections.abc import Callable

import httpx
import litellm_provider
import pytest

from app.pluginkernel.contracts import ModelConfig


def _modell(
    litellm_model: str, api_base: str | None = None, api_key: str | None = "k"
) -> ModelConfig:
    return ModelConfig(
        name="m",
        provider="litellm",
        litellm_model=litellm_model,
        api_base=api_base,
        api_key=api_key,
    )


@pytest.fixture()
def anfragen(monkeypatch) -> Callable[[Callable[[httpx.Request], httpx.Response]], list]:
    """Replaces the probe's client; returns the list of requests made."""

    def setzen(antwort: Callable[[httpx.Request], httpx.Response]) -> list[httpx.Request]:
        gestellt: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            gestellt.append(request)
            return antwort(request)

        monkeypatch.setattr(
            litellm_provider,
            "_client",
            lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
        )
        return gestellt

    return setzen


async def _pruefe(model: ModelConfig):
    return await litellm_provider.LiteLlmProvider().check_reachable(model)


async def test_anthropic_fragt_die_modellauskunft(anfragen):
    gestellt = anfragen(lambda r: httpx.Response(200, json={"id": "claude-sonnet-5-5"}))
    befund = await _pruefe(_modell("anthropic/claude-sonnet-5-5"))
    assert befund is not None and befund.ok and befund.listed is True
    assert len(gestellt) == 1
    assert gestellt[0].method == "GET"
    assert str(gestellt[0].url) == "https://api.anthropic.com/v1/models/claude-sonnet-5-5"
    assert gestellt[0].headers["x-api-key"] == "k"


async def test_anthropic_mit_eigener_adresse_und_messages_endung(anfragen):
    gestellt = anfragen(lambda r: httpx.Response(200, json={}))
    await _pruefe(_modell("anthropic/claude-x", api_base="https://proxy.example/v1/messages"))
    assert str(gestellt[0].url) == "https://proxy.example/v1/models/claude-x"


@pytest.mark.parametrize(
    ("code", "ok", "teil"),
    [
        (404, False, "kennt das Modell"),
        (401, False, "Schlüssel abgelehnt"),
        (500, False, "HTTP 500"),
    ],
)
async def test_anthropic_fehler_sind_befunde(anfragen, code, ok, teil):
    anfragen(lambda r: httpx.Response(code, json={}))
    befund = await _pruefe(_modell("anthropic/claude-x"))
    assert befund is not None and befund.ok is ok
    assert teil in befund.detail


async def test_ohne_schluessel_keine_anfrage(anfragen, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    gestellt = anfragen(lambda r: httpx.Response(200, json={}))
    for modell in ("anthropic/claude-x", "gpt-4o-mini"):
        befund = await _pruefe(_modell(modell, api_key=None))
        assert befund is not None and befund.ok is False
        assert "kein Schlüssel" in befund.detail
    assert gestellt == []


async def test_openai_kompatibel_liest_die_modellliste(anfragen):
    liste = {"data": [{"id": "qwen"}, {"id": "llama"}]}
    gestellt = anfragen(lambda r: httpx.Response(200, json=liste))
    befund = await _pruefe(_modell("openai/qwen", api_base="http://vllm:8000/v1/"))
    assert str(gestellt[0].url) == "http://vllm:8000/v1/models"
    assert gestellt[0].headers["authorization"] == "Bearer k"
    assert befund is not None and befund.ok and befund.listed is True

    befund = await _pruefe(_modell("openai/fehlt", api_base="http://vllm:8000/v1"))
    assert befund is not None and befund.ok and befund.listed is False
    assert "nicht in der Liste" in befund.detail


async def test_openrouter_ohne_adresse_nimmt_die_bekannte(anfragen):
    gestellt = anfragen(
        lambda r: httpx.Response(200, json={"data": [{"id": "anthropic/claude-x"}]})
    )
    befund = await _pruefe(_modell("openrouter/anthropic/claude-x"))
    assert str(gestellt[0].url) == "https://openrouter.ai/api/v1/models"
    assert befund is not None and befund.listed is True


async def test_ollama_liest_die_tags(anfragen):
    gestellt = anfragen(lambda r: httpx.Response(200, json={"models": [{"name": "llama3:latest"}]}))
    befund = await _pruefe(_modell("ollama/llama3", api_base="http://ollama:11434"))
    assert str(gestellt[0].url) == "http://ollama:11434/api/tags"
    assert befund is not None and befund.ok and befund.listed is True


async def test_unerreichbar_ist_ein_befund(anfragen):
    def weg(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("Name or service not known", request=request)

    anfragen(weg)
    befund = await _pruefe(_modell("openai/x", api_base="http://embedder:80/v1"))
    assert befund is not None and befund.ok is False
    assert "nicht erreichbar" in befund.detail


async def test_bekannte_adresse_aus_litellm(anfragen):
    """For providers like Groq LiteLLM knows the address itself — the probe takes it."""
    gestellt = anfragen(lambda r: httpx.Response(200, json={"data": [{"id": "llama-x"}]}))
    befund = await _pruefe(_modell("groq/llama-x"))
    assert str(gestellt[0].url) == "https://api.groq.com/openai/v1/models"
    assert befund is not None and befund.listed is True


async def test_unbekannter_anbieter_bleibt_ungeprueft(anfragen):
    """Without a known list the probe does not guess an address — it says “unchecked” (`None`)."""
    gestellt = anfragen(lambda r: httpx.Response(200, json={}))
    assert await _pruefe(_modell("bedrock/anthropic.claude-x")) is None
    assert await _pruefe(_modell("gemini/gemini-2")) is None
    assert gestellt == []
