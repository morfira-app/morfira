"""Which embedder produced a vector — the identity a chunk's vector carries (ADR-022).

A vector only means something next to vectors from the **same** embedder. Two things broke
because nothing recorded which one that was (Spike Second Brain, V2):

* Changing a collection's embedder left every stored vector in the old space. Retrieval searched
  a table the old vectors were not in (other dimension) or compared vectors from two spaces (same
  dimension) — both silently, HTTP 200, no log line.
* The incremental re-embedding (K7a) reuses a chunk whose *text* did not change. After a switch
  it therefore kept old-space vectors forever; one edit moved one chunk out of 2,555.

The fingerprint closes both: the collection update refuses a change that would alter it while
chunks exist, and the chunk diff only reuses a vector that carries the current fingerprint.

Transport options (key, endpoint, timeout, headers) are deliberately **not** part of it. Rotating
an API key or moving the same model behind another host does not change the vectors it produces;
making that a migration would punish a routine operation.
"""

import hashlib
import json
from dataclasses import dataclass
from typing import Any

from app.db.models import Collection

#: Marks a chunk that lost its vector in a migration switch and waits for a new one. Never equal
#: to a real fingerprint, so neither reuse nor retrieval mistakes it for current.
STALE_SPACE = "stale"

#: Options that say how to reach an embedder, not which vectors it produces.
TRANSPORT_OPTION_KEYS = frozenset({"api_key", "api_base", "base_url", "timeout", "headers"})


def embedder_fingerprint(plugin: str, options: dict[str, Any] | None, dim: int) -> str:
    """Stable identity of an embedder configuration — plugin, model-defining options, dimension."""
    relevant = {k: v for k, v in (options or {}).items() if k not in TRANSPORT_OPTION_KEYS}
    raw = json.dumps(
        {"plugin": plugin, "options": relevant, "dim": int(dim)},
        sort_keys=True,
        ensure_ascii=False,
        default=str,
    )
    return hashlib.sha256(raw.encode()).hexdigest()


def collection_fingerprint(collection: Collection) -> str:
    return embedder_fingerprint(
        collection.embedder_plugin, collection.embedder_options, collection.embedding_dim
    )


@dataclass(frozen=True)
class EmbedderTarget:
    """An embedder configuration that is not (yet) a collection's — the goal of a migration."""

    plugin: str
    options: dict[str, Any]
    dim: int

    @property
    def fingerprint(self) -> str:
        return embedder_fingerprint(self.plugin, self.options, self.dim)

    def as_collection(self, collection: Collection) -> Collection:
        """A detached stand-in the embedding service can embed with — never added to a session."""
        return Collection(
            id=collection.id,
            name=collection.name,
            embedder_plugin=self.plugin,
            embedder_options=dict(self.options),
            embedding_dim=self.dim,
            chunk_size=collection.chunk_size,
            chunk_overlap=collection.chunk_overlap,
            active=collection.active,
        )


def reusable_positions(spaces: list[str | None], current: str) -> list[bool]:
    """Which existing chunks may keep their vector: those embedded with the current embedder.

    ``None`` marks a vector stored before fingerprints existed. It counts as current — the embedder
    could not change unnoticed since then without the guard, and treating every legacy chunk as
    stale would re-embed whole collections on the first save after an upgrade."""
    return [space is None or space == current for space in spaces]
