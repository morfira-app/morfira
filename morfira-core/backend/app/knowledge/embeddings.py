"""Embedding service: dispatches to embedder plugins with an LRU cache.

Cache key includes plugin name + options, so collections with different
models never share cached vectors."""

import hashlib
import json
import logging
from collections import OrderedDict
from typing import cast

from app.core.errors import ApiError
from app.db.models import Collection
from app.db.settings_service import get_settings_service
from app.pluginkernel.contracts import EmbedderPlugin
from app.pluginkernel.registry import get_plugin_registry

logger = logging.getLogger(__name__)

#: Options that do not go to the plugin but prepare the **text** (ADR-043). E5 models
#: are trained with “query: …”/“passage: …”; without the prefixes almost every text lies close to
#: every
#: other (measured on the instance: 0.92–0.95 between unrelated notes). The prefixes belong to
#: the model-determining options — changing them is a migration (ADR-022), because the stored
#: vectors were created without them.
PREFIX_OPTIONS = ("query_prefix", "document_prefix")


def plugin_options(options: dict[str, object] | None) -> dict[str, object]:
    """The options without the prefix keys — the plugin gets only what it understands itself."""
    return {k: v for k, v in (options or {}).items() if k not in PREFIX_OPTIONS}


def with_prefix(options: dict[str, object] | None, texts: list[str], purpose: str) -> list[str]:
    """Puts the prefix of the role (`query` or `document`) before every text (pure)."""
    prefix = str((options or {}).get(f"{purpose}_prefix") or "")
    return [f"{prefix}{text}" for text in texts] if prefix else list(texts)


class EmbeddingService:
    def __init__(self, capacity: int):
        self._capacity = capacity
        self._cache: OrderedDict[str, list[float]] = OrderedDict()

    def _key(self, collection: Collection, text: str) -> str:
        raw = json.dumps(
            [collection.embedder_plugin, collection.embedder_options or {}, text],
            sort_keys=True,
            ensure_ascii=False,
        )
        return hashlib.sha256(raw.encode()).hexdigest()

    def _cache_put(self, key: str, vector: list[float]) -> None:
        self._cache[key] = vector
        self._cache.move_to_end(key)
        while len(self._cache) > self._capacity:
            self._cache.popitem(last=False)

    def _plugin(self, collection: Collection) -> EmbedderPlugin:
        plugin = get_plugin_registry().get(EmbedderPlugin.contract_type, collection.embedder_plugin)
        if plugin is None:
            raise ApiError(
                503,
                "EMBEDDER_NOT_AVAILABLE",
                f"Embedder plugin '{collection.embedder_plugin}' is not loaded",
            )
        return cast(EmbedderPlugin, plugin)

    async def embed_texts(
        self, collection: Collection, texts: list[str], purpose: str = "document"
    ) -> list[list[float]]:
        """Embeds texts. `purpose` is `document` (sections when ingesting) or `query` (a
        search query) — the prefix that some models require depends on it."""
        plugin = self._plugin(collection)
        texts = with_prefix(collection.embedder_options, texts, purpose)
        keys = [self._key(collection, text) for text in texts]
        vectors: dict[int, list[float]] = {}
        missing: list[int] = []
        for index, key in enumerate(keys):
            cached = self._cache.get(key)
            if cached is not None:
                self._cache.move_to_end(key)
                vectors[index] = cached
            else:
                missing.append(index)
        if missing:
            fresh = await plugin.embed(
                [texts[i] for i in missing], plugin_options(collection.embedder_options)
            )
            if len(fresh) != len(missing):
                raise ValueError("embedder returned a different number of vectors than texts")
            for index, vector in zip(missing, fresh, strict=True):
                if len(vector) != collection.embedding_dim:
                    raise ValueError(
                        f"embedder returned dimension {len(vector)}, collection "
                        f"'{collection.name}' expects {collection.embedding_dim}"
                    )
                vectors[index] = vector
                self._cache_put(keys[index], vector)
        return [vectors[i] for i in range(len(texts))]

    async def embed_query(self, collection: Collection, text: str) -> list[float]:
        return (await self.embed_texts(collection, [text], purpose="query"))[0]


_service: EmbeddingService | None = None


def get_embedding_service() -> EmbeddingService:
    global _service
    if _service is None:
        capacity = get_settings_service().get_int("embedding_cache_size", 5000)
        _service = EmbeddingService(capacity)
    return _service


def reset_embedding_service() -> None:
    global _service
    _service = None
