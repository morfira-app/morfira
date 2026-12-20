"""Model registry: active LLM models from the DB with a TTL cache.

API keys are decrypted on load (Fernet); a model whose key cannot be
decrypted stays usable without key (warning logged). Admin CRUD calls
`invalidate()` so model changes apply without restart.
"""

import asyncio
import logging
import time

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.crypto import get_crypto
from app.db.models import LlmModel
from app.db.settings_service import get_settings_service
from app.pluginkernel.contracts import ModelConfig

logger = logging.getLogger(__name__)


class ModelRegistry:
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]):
        self._session_factory = session_factory
        self._cache: dict[str, ModelConfig] = {}
        self._loaded_at: float | None = None
        self._lock = asyncio.Lock()

    def _is_fresh(self) -> bool:
        if self._loaded_at is None:
            return False
        ttl = get_settings_service().get_int("model_registry_cache_ttl_s", 60)
        return time.monotonic() - self._loaded_at < ttl

    async def _ensure_fresh(self) -> None:
        if self._is_fresh():
            return
        async with self._lock:
            if self._is_fresh():
                return
            async with self._session_factory() as session:
                rows = (
                    (await session.execute(select(LlmModel).where(LlmModel.active))).scalars().all()
                )
            cache: dict[str, ModelConfig] = {}
            for row in rows:
                api_key: str | None = None
                if row.api_key_encrypted:
                    try:
                        api_key = get_crypto().decrypt(row.api_key_encrypted)
                    except Exception:
                        logger.warning("could not decrypt API key for model %r", row.name)
                cache[row.name] = ModelConfig(
                    name=row.name,
                    provider=row.provider,
                    litellm_model=row.litellm_model,
                    api_base=row.api_base,
                    api_key=api_key,
                    capabilities=row.capabilities or {},
                    temperature_default=row.temperature_default,
                    data_location=row.data_location,
                    pii_action=row.pii_action,
                    file_action=row.file_action,
                )
            self._cache = cache
            self._loaded_at = time.monotonic()

    async def get(self, name: str) -> ModelConfig | None:
        await self._ensure_fresh()
        return self._cache.get(name)

    async def list(self) -> list[ModelConfig]:
        await self._ensure_fresh()
        return [self._cache[name] for name in sorted(self._cache)]

    def invalidate(self) -> None:
        self._loaded_at = None


_registry: ModelRegistry | None = None


def init_model_registry(session_factory: async_sessionmaker[AsyncSession]) -> ModelRegistry:
    global _registry
    _registry = ModelRegistry(session_factory)
    return _registry


def get_model_registry() -> ModelRegistry:
    if _registry is None:
        raise RuntimeError("ModelRegistry is not initialized (app startup did not run)")
    return _registry


def reset_model_registry() -> None:
    global _registry
    _registry = None
