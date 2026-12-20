"""First-party embedder plugin: API embeddings via LiteLLM.

Options (from the collection's `embedder_options`, falling back to the
plugin config): model, api_key, api_base."""

import asyncio
import importlib
from typing import Any

from app.pluginkernel.contracts import EmbedderPlugin

_litellm_modul: Any = None


async def _litellm() -> Any:
    """LiteLLM, loaded in a thread (ADR-054): the import takes ~30 s on the installation and would
    block
    every other request in the event loop for that long. Afterwards the module is ready."""
    global _litellm_modul
    if _litellm_modul is None:
        _litellm_modul = await asyncio.to_thread(importlib.import_module, "litellm")
    return _litellm_modul


class LiteLlmEmbeddings(EmbedderPlugin):
    async def warmup(self) -> None:
        await _litellm()

    async def embed(self, texts: list[str], options: dict[str, Any]) -> list[list[float]]:
        litellm = await _litellm()

        merged = {**self.config, **options}
        model = merged.get("model")
        if not model:
            raise ValueError("embedder option 'model' is required (e.g. 'text-embedding-3-small')")
        kwargs: dict[str, Any] = {"model": model, "input": texts}
        if merged.get("api_key"):
            kwargs["api_key"] = merged["api_key"]
        if merged.get("api_base"):
            kwargs["api_base"] = merged["api_base"]
        response = await litellm.aembedding(**kwargs)
        data = sorted(response.data, key=lambda item: item.get("index", 0))
        return [item["embedding"] for item in data]
