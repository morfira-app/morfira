"""Seeding: idempotent, never overwrites admin changes; every settings key
referenced in code must be registered in SETTINGS_SEED (ADR-003)."""

import re
from pathlib import Path

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.db.models import Base, Setting
from app.db.seed_data import SETTINGS_SEED, seed_settings

APP_DIR = Path(__file__).resolve().parents[1] / "app"
PLUGINS_DIR = Path(__file__).resolve().parents[2] / "plugins"

# svc.get_int("key", ...) etc. + rate_limit("group", "key", ...)
_GETTER_RE = re.compile(r"\.get_(?:str|int|float|bool|json)\(\s*\"([a-z0-9_]+)\"")
_RATE_LIMIT_RE = re.compile(r"rate_limit\(\s*\"[a-z0-9_]+\",\s*\"([a-z0-9_]+)\"")


@pytest.fixture()
async def session_factory():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


async def test_seed_is_idempotent_and_preserves_changes(session_factory):
    async with session_factory() as session:
        first = await seed_settings(session)
        assert first == len(SETTINGS_SEED)

        # Admin changes a value …
        row = await session.get(Setting, "log_retention_days")
        row.value = "30"
        await session.commit()

        # … re-seeding must not overwrite it nor duplicate rows.
        second = await seed_settings(session)
        assert second == 0
        rows = (await session.execute(select(Setting))).scalars().all()
        assert len(rows) == len(SETTINGS_SEED)
        assert (await session.get(Setting, "log_retention_days")).value == "30"


def test_all_referenced_settings_are_seeded():
    seeded = {seed.key for seed in SETTINGS_SEED}
    referenced: set[str] = set()
    for path in [*APP_DIR.rglob("*.py"), *PLUGINS_DIR.rglob("*.py")]:
        source = path.read_text(encoding="utf-8")
        referenced.update(_GETTER_RE.findall(source))
        referenced.update(_RATE_LIMIT_RE.findall(source))
    missing = referenced - seeded
    assert not missing, f"settings used in code but not seeded: {sorted(missing)}"


async def test_seed_zieht_beschreibungen_nach_ohne_den_wert_anzufassen(session_factory):
    """The dividing line is the question of who owns something.

    Before, `seed_settings` skipped existing keys entirely. An improved
    description thus reached **only fresh databases** — whoever has run the instance since the first
    day read the first draft forever. Likewise the default value that
    `default_value` now carries would never have arrived there.
    """
    async with session_factory() as session:
        await seed_settings(session)

        row = await session.get(Setting, "log_retention_days")
        row.value = "30"  # belongs to the operator
        row.description = "alter Entwurf"  # belongs to the code
        row.default_value = ""
        row.unit = ""
        await session.commit()

        assert await seed_settings(session) == 0  # nichts Neues angelegt

        nachher = await session.get(Setting, "log_retention_days")
        assert nachher.value == "30", "der Wert des Betreibers bleibt"
        seed = next(s for s in SETTINGS_SEED if s.key == "log_retention_days")
        assert nachher.description == seed.description, "die Beschreibung wird nachgezogen"
        assert nachher.default_value == seed.value, "der Standard kommt aus dem Seed"
        assert nachher.unit == "days"


def test_einheit_kommt_aus_dem_schluesselnamen():
    """Derived instead of maintained — a new key gets its unit by itself."""
    nach_key = {s.key: s for s in SETTINGS_SEED}
    assert nach_key["log_retention_days"].unit == "days"
    assert nach_key["heartbeat_tick_s"].unit == "seconds"
    assert nach_key["agent_prompt_max_chars"].unit == "characters"
    assert nach_key["rate_limit_default_per_minute"].unit == "per minute"
    # No guessing game: where the name gives nothing away, the unit stays empty.
    assert nach_key["agent_global_prompt"].unit == ""


def test_jeder_wertetyp_ist_einer_der_bekannten():
    """`str` and `string` denoted the same thing — in the UI they were two types.

    The settings page shows the type and lets you filter by it; two spellings
    split related keys into two groups.
    """
    bekannt = {"str", "int", "float", "bool", "json"}
    abweichend = sorted({s.value_type for s in SETTINGS_SEED} - bekannt)
    assert abweichend == [], f"unbekannte Wertetypen: {abweichend}"
