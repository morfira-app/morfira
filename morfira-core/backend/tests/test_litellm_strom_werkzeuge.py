"""ADR-087: LiteLLM delivers tool calls in the stream piece by piece — per index identifier, name
and
parts of the arguments. The plugin assembles them and returns them at the last piece."""

import asyncio
from types import SimpleNamespace as NS
from typing import Any

import litellm_provider


def _chunk(content: str | None = None, tool_calls: list[Any] | None = None, usage: Any = None):
    return NS(choices=[NS(delta=NS(content=content, tool_calls=tool_calls))], usage=usage)


def _tc(index: int, id: str | None = None, name: str | None = None, args: str | None = None):
    return NS(index=index, id=id, function=NS(name=name, arguments=args))


def test_werkzeugaufrufe_werden_zusammengesetzt(monkeypatch) -> None:
    chunks = [
        _chunk("Ich sehe nach"),
        _chunk(tool_calls=[_tc(0, "c1", "suche", '{"q": "Rech')]),
        _chunk(tool_calls=[_tc(0, args='nung"}'), _tc(1, "c2", "zaehle", "")]),
        _chunk(tool_calls=[_tc(1, args="{}")]),
        NS(choices=[], usage=NS(prompt_tokens=11, completion_tokens=4)),
    ]

    async def stream() -> Any:
        for c in chunks:
            yield c

    async def acompletion(**kwargs: Any) -> Any:
        assert kwargs["stream"] is True
        return stream()

    async def fake_litellm() -> Any:
        return NS(acompletion=acompletion)

    monkeypatch.setattr(litellm_provider, "_litellm", fake_litellm)
    request = NS(
        model=NS(litellm_model="openai/gpt-4o-mini", api_key=None, api_base=None),
        messages=[],
        timeout_s=10,
        retries=0,
        tools=[{"type": "function"}],
        temperature=None,
        max_tokens=None,
    )

    async def collect() -> list[Any]:
        return [c async for c in litellm_provider.LiteLlmProvider.stream(None, request)]  # type: ignore[arg-type]

    out = asyncio.run(collect())
    assert [c.delta for c in out if c.delta] == ["Ich sehe nach"]
    last = out[-1]
    assert last.done and last.tokens_in == 11 and last.tokens_out == 4
    assert [(t.id, t.name, t.arguments) for t in last.tool_calls] == [
        ("c1", "suche", {"q": "Rechnung"}),
        ("c2", "zaehle", {}),
    ]
    assert litellm_provider.LiteLlmProvider.streams_tool_calls is True
