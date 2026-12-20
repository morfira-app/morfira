"""Typed access to runtime settings with an in-memory cache (ADR-003).

The cache is loaded once at startup and updated synchronously on every
admin PUT — changes apply without restart.
"""

import json
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import Setting
from app.db.seed_data import CATEGORY_NAMES
from app.db.settings_de import CATEGORIES_DE, DESCRIPTIONS_DE, UNITS_DE
from app.prompts.language import answer_language, is_german


@dataclass
class CachedSetting:
    value: str
    value_type: str
    description: str
    category: str
    # The value the seed provides — it tells the operator where they can go back to.
    default_value: str = ""
    # What the number counts in. Empty where there is no unit.
    unit: str = ""
    # Provision (K7): a setting marked as secret does not hand out its **value** — the
    # response only says that it is set. Today none carries a secret; only the mechanism was
    # missing, and a configuration export needs it.
    is_secret: bool = False


def _valid_time_zone(value: str) -> None:
    """A time zone that exists — otherwise the daily note breaks only on the next opening, and
    the agents' schedules would silently run in UTC (ADR-093)."""
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError(f"unknown time zone {value!r}") from exc


#: Checks beyond the type, per key. A wrong value is rejected when it is set, not
#: only where it is needed (ADR-043: the time zone was accepted as free text).
_KEY_VALIDATORS = {
    "notes_daily_timezone": _valid_time_zone,
    "heartbeat_timezone": _valid_time_zone,
}


def _validate(value_type: str, value: str, key: str = "") -> None:
    if key in _KEY_VALIDATORS:
        _KEY_VALIDATORS[key](value)
    if value_type == "int":
        int(value)
    elif value_type == "float":
        float(value)
    elif value_type == "bool":
        if value.lower() not in ("true", "false"):
            raise ValueError(f"expected 'true' or 'false', got {value!r}")
    elif value_type == "json":
        json.loads(value)


class SettingsService:
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]):
        self._session_factory = session_factory
        self._cache: dict[str, CachedSetting] = {}

    async def load(self) -> None:
        async with self._session_factory() as session:
            rows = (await session.execute(select(Setting))).scalars().all()
        self._cache = {
            row.key: CachedSetting(
                row.value,
                row.value_type,
                row.description,
                row.category,
                row.default_value,
                row.unit,
                row.is_secret,
            )
            for row in rows
        }

    def get_str(self, key: str, default: str = "") -> str:
        entry = self._cache.get(key)
        return entry.value if entry is not None else default

    def get_int(self, key: str, default: int = 0) -> int:
        entry = self._cache.get(key)
        return int(entry.value) if entry is not None else default

    def get_float(self, key: str, default: float = 0.0) -> float:
        entry = self._cache.get(key)
        return float(entry.value) if entry is not None else default

    def get_bool(self, key: str, default: bool = False) -> bool:
        entry = self._cache.get(key)
        return entry.value.lower() == "true" if entry is not None else default

    def get_json(self, key: str, default: Any = None) -> Any:
        entry = self._cache.get(key)
        return json.loads(entry.value) if entry is not None else default

    def _beschreibe(self, key: str, entry: CachedSetting) -> dict[str, str]:
        """A setting for the API — the value of a secret one stays in (K7).

        `has_value` instead of `value`: the operator sees that something is set and can
        overwrite it; they cannot read it. The same stance as with `has_api_key` on the
        models — whoever displays a secret has passed it on.

        Description, unit and category name come in the reader's language (Mehrsprachigkeit
        AP12): the stored ones are English; a German request (`X-End-User-Language` →
        `Accept-Language` → instance language, Core ADR-112) gets them from `settings_de.py`. A key
        the catalog does not know (a setting from a newer seed, a test row) keeps its stored text.
        `category` stays the stable key; `category_label` is what a page shows above the group.
        """
        german = is_german(answer_language())
        description = DESCRIPTIONS_DE.get(key, entry.description) if german else entry.description
        unit = UNITS_DE.get(entry.unit, entry.unit) if german else entry.unit
        names = CATEGORIES_DE if german else CATEGORY_NAMES
        category_label = names.get(entry.category, entry.category)
        return {
            "key": key,
            "value": "" if entry.is_secret else entry.value,
            "value_type": entry.value_type,
            "description": description,
            "category": entry.category,
            "category_label": category_label,
            "default_value": "" if entry.is_secret else entry.default_value,
            "unit": unit,
            "is_secret": entry.is_secret,  # type: ignore[dict-item]
            "has_value": bool(entry.value),  # type: ignore[dict-item]
        }

    def all(self) -> list[dict[str, str]]:
        return [self._beschreibe(key, entry) for key, entry in sorted(self._cache.items())]

    def describe(self, key: str) -> dict[str, str]:
        return self._beschreibe(key, self._cache[key])

    async def set(self, key: str, value: str) -> None:
        """Update a setting in DB and cache. Raises KeyError/ValueError."""
        entry = self._cache.get(key)
        if entry is None:
            raise KeyError(key)
        _validate(entry.value_type, value, key)
        async with self._session_factory() as session:
            row = await session.get(Setting, key)
            if row is None:
                raise KeyError(key)
            row.value = value
            await session.commit()
        entry.value = value


_service: SettingsService | None = None


def init_settings_service(
    session_factory: async_sessionmaker[AsyncSession],
) -> SettingsService:
    global _service
    _service = SettingsService(session_factory)
    return _service


def get_settings_service() -> SettingsService:
    if _service is None:
        raise RuntimeError("SettingsService is not initialized (app startup did not run)")
    return _service


def reset_settings_service() -> None:
    global _service
    _service = None
