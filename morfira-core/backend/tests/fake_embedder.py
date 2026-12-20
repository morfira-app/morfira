"""Deterministic embedder plugin for tests (no network).

Vector = normalized letter histogram: texts sharing words get close
vectors, disjoint alphabets stay far apart — enough for ordering tests."""

import math
from typing import Any

from app.pluginkernel.contracts import EmbedderPlugin

DEFAULT_DIM = 8


def _vectorize(text: str, dim: int) -> list[float]:
    counts = [0.0] * dim
    for char in text.lower():
        if char.isalpha():
            counts[(ord(char) - ord("a")) % dim] += 1.0
    norm = math.sqrt(sum(c * c for c in counts))
    if norm == 0:
        return [1.0] + [0.0] * (dim - 1)
    return [c / norm for c in counts]


class FakeEmbedder(EmbedderPlugin):
    async def embed(self, texts: list[str], options: dict[str, Any]) -> list[list[float]]:
        dim = int(options.get("dim", DEFAULT_DIM))
        return [_vectorize(text, dim) for text in texts]
