"""Deterministic, dependency-free embedder for local demos and air-gapped onboarding.

Turns text into a fixed-size vector from a character histogram — texts sharing words end up close,
disjoint ones far apart. That is enough to exercise the whole knowledge pipeline (chunking,
storage, similarity search, incremental re-embedding) **without** a model download or an API key.

Explicitly **not** a semantic embedder: it knows nothing about meaning, so answers ranked with it
are only as good as literal word overlap. Use `sentence_transformers` or `litellm_embeddings` for
real retrieval quality; this one exists so a fresh install can be tried out at all.
"""

import math
from typing import Any

from app.pluginkernel.contracts import EmbedderPlugin

DEFAULT_DIM = 64


def vectorize(text: str, dim: int) -> list[float]:
    """Normalized character-bucket histogram — pure and stable across processes."""
    counts = [0.0] * dim
    for char in text.lower():
        if char.isalnum():
            counts[ord(char) % dim] += 1.0
    norm = math.sqrt(sum(value * value for value in counts))
    if norm == 0:
        return [1.0] + [0.0] * (dim - 1)
    return [value / norm for value in counts]


class HashEmbedder(EmbedderPlugin):
    # Character histogram, not meaning — the setup status warns about collections using it.
    semantic = False

    async def embed(self, texts: list[str], options: dict[str, Any]) -> list[list[float]]:
        dim = int(options.get("dim", DEFAULT_DIM))
        return [vectorize(text, dim) for text in texts]
