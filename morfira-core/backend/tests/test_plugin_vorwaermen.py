"""Warming up the plugins (ADR-054): LiteLLM loads in the background after startup, not on the
first request — measured, the first knowledge search after a restart took 28.7 s instead of 0.7 s.

Three promises: startup does not wait for the warm-up; a failing plugin does not hold the others
up; the LiteLLM plugins load the module exactly once and in a thread, never in the
event loop."""

import threading
from types import SimpleNamespace
from typing import Any

import litellm_embeddings
import litellm_provider
import pytest

from app.pluginkernel.contracts import BasePlugin
from app.pluginkernel.registry import PluginRegistry


class _Plugin(BasePlugin):
    contract_type = "tool"

    def __init__(self, log: list[str], name: str, fail: bool = False) -> None:
        super().__init__()
        self._log, self._name, self._fail = log, name, fail

    async def warmup(self) -> None:
        self._log.append(self._name)
        if self._fail:
            raise RuntimeError("kaputt")


async def test_every_loaded_plugin_is_warmed_up_and_a_failure_stops_none() -> None:
    log: list[str] = []
    registry = PluginRegistry(session_factory=None)  # type: ignore[arg-type]
    registry._instances = {
        "a": _Plugin(log, "a"),
        "b": _Plugin(log, "b", fail=True),
        "c": _Plugin(log, "c"),
    }
    await registry.warmup()
    assert log == ["a", "b", "c"]
    assert registry.is_loaded("b"), "ein gescheitertes Vorwärmen entlädt das Plugin nicht"


def test_startup_does_not_wait_for_the_warmup(make_client, monkeypatch) -> None:
    gestartet = threading.Event()
    fertig = threading.Event()

    async def langsam(self) -> None:
        gestartet.set()
        import asyncio

        await asyncio.sleep(2)
        fertig.set()

    monkeypatch.setattr(PluginRegistry, "warmup", langsam)
    client = make_client()
    assert gestartet.wait(5), "das Vorwärmen wurde beim Start nicht angestoßen"
    assert not fertig.is_set(), "der Start hat auf das Vorwärmen gewartet"
    assert client.get("/health").status_code == 200


@pytest.mark.parametrize("modul", [litellm_embeddings, litellm_provider])
async def test_litellm_loads_once_in_a_worker_thread(modul, monkeypatch) -> None:
    aufrufe: list[tuple[Any, ...]] = []
    attrappe = SimpleNamespace(name="litellm-attrappe")

    async def to_thread(func, *args):
        aufrufe.append((func, *args))
        return attrappe

    monkeypatch.setattr(modul, "_litellm_modul", None)
    monkeypatch.setattr(modul.asyncio, "to_thread", to_thread)

    plugin_klasse = (
        modul.LiteLlmEmbeddings if modul is litellm_embeddings else modul.LiteLlmProvider
    )
    plugin = plugin_klasse()
    await plugin.warmup()
    assert aufrufe == [(modul.importlib.import_module, "litellm")], "warmup() lädt LiteLLM"
    await plugin.warmup()
    assert await modul._litellm() is attrappe
    assert aufrufe == [(modul.importlib.import_module, "litellm")]


async def test_the_embedder_uses_the_preloaded_module(monkeypatch) -> None:
    async def aembedding(**kwargs):
        return SimpleNamespace(data=[{"index": 0, "embedding": [0.5, 0.25]}])

    monkeypatch.setattr(
        litellm_embeddings, "_litellm_modul", SimpleNamespace(aembedding=aembedding)
    )
    plugin = litellm_embeddings.LiteLlmEmbeddings()
    await plugin.initialize({"model": "test-modell"})
    assert await plugin.embed(["hallo"], {}) == [[0.5, 0.25]]
