"""Async engine, session factory and startup initialization.

PostgreSQL connections pin their search_path to the `core` schema;
SQLite (tests) gets `create_all` instead of Alembic migrations.
"""

import asyncio
from collections.abc import AsyncGenerator
from pathlib import Path

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import StaticPool

from app.core.config import get_config
from app.db.models import Base

_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def build_connect_args() -> dict:
    cfg = get_config()
    if cfg.database_url.startswith("sqlite"):
        return {}
    return {"server_settings": {"search_path": cfg.db_schema}}


def _build_engine() -> AsyncEngine:
    cfg = get_config()
    if cfg.database_url.startswith("sqlite"):
        return create_async_engine(cfg.database_url, poolclass=StaticPool)
    return create_async_engine(
        cfg.database_url,
        pool_size=cfg.db_pool_size,
        max_overflow=cfg.db_max_overflow,
        pool_pre_ping=True,
        pool_recycle=1800,
        connect_args=build_connect_args(),
    )


def get_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        _engine = _build_engine()
    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    global _session_factory
    if _session_factory is None:
        _session_factory = async_sessionmaker(get_engine(), expire_on_commit=False)
    return _session_factory


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    async with get_session_factory()() as session:
        yield session


def _run_migrations_sync() -> None:
    from alembic.config import Config as AlembicConfig

    from alembic import command

    backend_dir = Path(__file__).resolve().parents[2]
    alembic_cfg = AlembicConfig(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    command.upgrade(alembic_cfg, "head")


async def init_db() -> None:
    engine = get_engine()
    if engine.dialect.name == "sqlite":
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        return
    if get_config().auto_migrate:
        # Alembic's async env.py calls asyncio.run() — run it in a thread.
        await asyncio.to_thread(_run_migrations_sync)


async def dispose_engine() -> None:
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
    _engine = None
    _session_factory = None


def reset_state_for_tests() -> None:
    """Drop engine references without disposing (test isolation across event loops)."""
    global _engine, _session_factory
    _engine = None
    _session_factory = None
