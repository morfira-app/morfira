"""First-party embedder plugin: local sentence-transformers models.

Requires the optional dependency group (uv sync --extra local-embeddings).
Seeded inactive — activate via the plugin admin once the dependency is
installed. Encoding runs in a thread (CPU-bound)."""

import asyncio
import importlib.util
from typing import Any

from app.pluginkernel.contracts import EmbedderPlugin


class SentenceTransformersEmbedder(EmbedderPlugin):
    def __init__(self) -> None:
        super().__init__()
        self._models: dict[str, Any] = {}

    async def initialize(self, config: dict[str, Any]) -> None:
        """On loading, check whether the optional dependency is there at all.

        The import itself stays below in the embedding (it pulls in torch and takes a while) — here
        the package is only
        LOOKED FOR, which costs milliseconds. Without this check the plugin loaded
        without complaint: the core saw a healthy embedder plugin, the administration showed
        "active", and
        the `ModuleNotFoundError` only came at the first section — that is, when saving a note,
        long after the decision. A plugin with an optional dependency must say on loading
        whether it can carry (ADR-023)."""
        if importlib.util.find_spec("sentence_transformers") is None:
            raise RuntimeError(
                "Die optionale Abhängigkeit 'sentence-transformers' fehlt in diesem Abbild. "
                "Empfohlen ist der mitgelieferte Einbettungs-Dienst "
                "(docker-compose.morfira.embedder.yml, Spike V3: schneller als dieses Plugin); "
                "wer es dennoch hier will, baut das Abbild mit "
                "'uv sync --extra local-embeddings'."
            )
        await super().initialize(config)

    async def embed(self, texts: list[str], options: dict[str, Any]) -> list[list[float]]:
        merged = {**self.config, **options}
        model_name = merged.get(
            "model", "sentence-transformers/paraphrase-multilingual-mpnet-base-v2"
        )

        def _encode() -> list[list[float]]:
            from sentence_transformers import SentenceTransformer  # lazy, heavy import

            model = self._models.get(model_name)
            if model is None:
                model = SentenceTransformer(model_name)
                self._models[model_name] = model
            return model.encode(texts, normalize_embeddings=True).tolist()

        return await asyncio.to_thread(_encode)
