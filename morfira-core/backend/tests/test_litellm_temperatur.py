"""Which models get `temperature`: newer Claude models reject sampling parameters with
HTTP 400 (“`temperature` is deprecated for this model”). The rule lists the old Claude
models, so that a newly released one does not fail before someone adds it."""

from types import SimpleNamespace
from typing import Any

import litellm_provider
import pytest


def _kwargs(litellm_model: str, temperature: float | None = 0.3) -> dict[str, Any]:
    request = SimpleNamespace(
        model=SimpleNamespace(litellm_model=litellm_model, api_key=None, api_base=None),
        messages=[],
        timeout_s=10,
        retries=0,
        tools=[],
        temperature=temperature,
        max_tokens=None,
    )
    return litellm_provider._call_kwargs(request)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "model",
    [
        "anthropic/claude-sonnet-4-6",
        "anthropic/claude-haiku-4-5",
        "anthropic/claude-opus-4-20250514",
        "claude-3-7-sonnet-20250219",
        "openrouter/anthropic/claude-sonnet-4.5",
        "openai/gpt-4o-mini",
        "ollama/llama3.1",
    ],
)
def test_temperatur_bleibt_wo_das_modell_sie_annimmt(model: str) -> None:
    assert _kwargs(model)["temperature"] == 0.3


@pytest.mark.parametrize(
    "model",
    [
        "anthropic/claude-opus-5-5",
        "anthropic/claude-sonnet-5-5",
        "anthropic/claude-haiku-5-5",
        "anthropic/claude-opus-4-8",
        "claude-fable-5-1",
        "openrouter/anthropic/claude-opus-4.7",
    ],
)
def test_neuere_claude_modelle_bekommen_keine_temperatur(model: str) -> None:
    assert "temperature" not in _kwargs(model)


def test_ohne_temperatur_wird_keine_gesetzt() -> None:
    assert "temperature" not in _kwargs("openai/gpt-4o-mini", temperature=None)
