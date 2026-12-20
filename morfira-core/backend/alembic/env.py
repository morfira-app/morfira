"""Async Alembic environment.

Reads the database URL from the bootstrap config (ADR-003), creates the
`core` schema if missing and runs migrations with the search_path
pinned to it — migration files stay schema-agnostic.
"""

import asyncio
from logging.config import fileConfig

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from alembic import context
from app.core.config import get_config
from app.db.database import build_connect_args
from app.db.models import Base

config = context.config
if config.config_file_name is not None:
    # disable_existing_loggers=False: The core runs its migrations at startup through this file
    # (app/db/database.py → command.upgrade). With the default, fileConfig disabled every module
    # logger that already existed — after every start with PostgreSQL the application's warnings
    # were silent. Noticed because caplog tests saw nothing after a Postgres test.
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


#: Transaction advisory lock for the whole run: a second `alembic upgrade` (two upgrades at once,
#: the one-off `core-migrate` started again by hand) waits until the first one committed, then reads
#: the version table and finds nothing left to do. Without it both read the same revision and ran
#: the same migrations in parallel. Held until the commit in `run_async_migrations`.
MIGRATION_LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtext('morfira.core.migrate'))"


def do_run_migrations(connection) -> None:
    cfg = get_config()
    if connection.dialect.name == "postgresql":
        connection.execute(text(MIGRATION_LOCK_SQL))
    # Create only if missing (Core ADR-045): `CREATE SCHEMA IF NOT EXISTS` requires the CREATE
    # privilege on the *database* even when the schema already exists (DB roles spike A1) —
    # the migration role `core_owner` owns its schema but otherwise does not need this privilege.
    exists = connection.execute(
        text("SELECT 1 FROM pg_namespace WHERE nspname = :s"), {"s": cfg.db_schema}
    ).first()
    if exists is None:
        connection.exec_driver_sql(f'CREATE SCHEMA "{cfg.db_schema}"')
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        version_table_schema=cfg.db_schema,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    cfg = get_config()
    engine = create_async_engine(cfg.database_url, connect_args=build_connect_args())
    async with engine.connect() as connection:
        await connection.run_sync(do_run_migrations)
        await connection.commit()
    await engine.dispose()


if context.is_offline_mode():
    raise RuntimeError("Offline migrations are not supported — run against a database.")

asyncio.run(run_async_migrations())
