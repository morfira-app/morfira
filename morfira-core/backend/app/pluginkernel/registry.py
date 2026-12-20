"""Plugin registry: loads active plugins from the DB with failure isolation.

The DB table `plugins` is the leading source (plugin.json is
documentation). A failing plugin never breaks startup or reload — it is
skipped and its error stored in `last_error`. Config/activation changes
apply via reload without restart; code changes require a process restart
(Python import cache).
"""

import asyncio
import importlib
import logging
import sys
import time
from pathlib import Path
from typing import cast

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import get_config
from app.core.secret_config import effective_config as merge_secret_config
from app.db.models import Plugin
from app.pluginkernel.contracts import CONTRACTS, BasePlugin, ParserPlugin, ToolPlugin
from app.pluginkernel.security_scan import scan_plugin_report

logger = logging.getLogger(__name__)

_BACKEND_DIR = Path(__file__).resolve().parents[2]


def plugins_root() -> Path:
    """Resolve the configured plugins directory to an absolute path."""
    path = Path(get_config().plugins_dir)
    if not path.is_absolute():
        path = (_BACKEND_DIR / path).resolve()
    return path


def ensure_plugins_importable() -> None:
    path = plugins_root()
    if path.is_dir() and str(path) not in sys.path:
        sys.path.insert(0, str(path))


def _instantiate(row: Plugin) -> BasePlugin:
    contract = CONTRACTS.get(row.type)
    if contract is None:
        raise ValueError(f"unknown contract type {row.type!r} (known: {sorted(CONTRACTS)})")
    module = importlib.import_module(row.module_path)
    cls = getattr(module, row.entrypoint, None)
    if cls is None:
        raise ValueError(f"entrypoint {row.entrypoint!r} not found in module {row.module_path!r}")
    if not (isinstance(cls, type) and issubclass(cls, contract)):
        raise TypeError(
            f"{row.entrypoint!r} does not implement the {row.type!r} contract ({contract.__name__})"
        )
    return cls()


class PluginRegistry:
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]):
        self._session_factory = session_factory
        self._instances: dict[str, BasePlugin] = {}
        self._lock = asyncio.Lock()

    async def load(self) -> None:
        """(Re-)load all active plugins. Individual failures are isolated. Every plugin's
        source is statically security-scanned (N7) and the report stored, whether or not it
        is active — the scan never imports code, so it is safe for inactive plugins too."""
        async with self._lock:
            await self._shutdown_instances()
            ensure_plugins_importable()
            root = plugins_root()
            async with self._session_factory() as session:
                rows = (await session.execute(select(Plugin))).scalars().all()
                for row in rows:
                    row.security_findings = scan_plugin_report(row.module_path, root)
                    if not row.active:
                        continue
                    try:
                        instance = _instantiate(row)
                        await instance.initialize(
                            merge_secret_config(row.config, row.secret_encrypted)
                        )
                    except Exception as exc:
                        row.last_error = str(exc)[:500]
                        logger.warning("plugin %r failed to load: %s", row.name, exc)
                        continue
                    row.last_error = None
                    self._instances[row.name] = instance
                await session.commit()
            logger.info("plugin registry loaded: %s", sorted(self._instances) or "none")

    async def warmup(self) -> None:
        """Warms up every loaded plugin (ADR-054) — one after another, without the lock: a reload
        should not wait half a minute for an import. An error costs only the preparation;
        the plugin then loads on first use, as before."""
        for name, instance in list(self._instances.items()):
            start = time.monotonic()
            try:
                await instance.warmup()
            except Exception:
                logger.warning("plugin %r failed to warm up", name, exc_info=True)
                continue
            dauer = time.monotonic() - start
            if dauer >= 1:
                logger.info("plugin %r warmed up in %.1f s", name, dauer)

    async def _shutdown_instances(self) -> None:
        for name, instance in self._instances.items():
            try:
                await instance.shutdown()
            except Exception:
                logger.warning("plugin %r failed to shut down", name, exc_info=True)
        self._instances = {}

    async def shutdown(self) -> None:
        async with self._lock:
            await self._shutdown_instances()

    def is_loaded(self, name: str) -> bool:
        return name in self._instances

    def get(self, contract_type: str, name: str) -> BasePlugin | None:
        instance = self._instances.get(name)
        if instance is not None and instance.contract_type == contract_type:
            return instance
        return None

    def by_type(self, contract_type: str) -> list[BasePlugin]:
        return [i for i in self._instances.values() if i.contract_type == contract_type]

    def named_by_type(self, contract_type: str) -> list[tuple[str, BasePlugin]]:
        return [
            (name, instance)
            for name, instance in self._instances.items()
            if instance.contract_type == contract_type
        ]

    def get_tool(self, name: str) -> ToolPlugin | None:
        return cast(ToolPlugin | None, self.get(ToolPlugin.contract_type, name))

    def tools(self) -> list[ToolPlugin]:
        return cast(list[ToolPlugin], self.by_type(ToolPlugin.contract_type))

    def parsers(self) -> list[ParserPlugin]:
        return cast(list[ParserPlugin], self.by_type(ParserPlugin.contract_type))


_registry: PluginRegistry | None = None


def init_plugin_registry(session_factory: async_sessionmaker[AsyncSession]) -> PluginRegistry:
    global _registry
    _registry = PluginRegistry(session_factory)
    return _registry


def get_plugin_registry() -> PluginRegistry:
    if _registry is None:
        raise RuntimeError("PluginRegistry is not initialized (app startup did not run)")
    return _registry


def reset_plugin_registry() -> None:
    global _registry
    _registry = None
