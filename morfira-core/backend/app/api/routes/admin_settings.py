"""Admin API for runtime settings (ADR-003)."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.settings_service import get_settings_service

router = APIRouter(
    prefix="/settings",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


class SettingOut(BaseModel):
    key: str
    value: str
    value_type: str
    description: str
    category: str
    # The category's display name in the reader's language; `category` stays the key.
    category_label: str = ""
    # `response_model` is a filter, not a suggestion: whatever is missing here, FastAPI drops from
    # the
    # response — even if the service delivers it. That is exactly how the default and the unit
    # vanished between a correct database and a correct user interface.
    default_value: str = ""
    unit: str = ""
    # K7: A secret setting does not hand out its value — `has_value` says that one is set. (And yes:
    # these two must be listed here as well, or FastAPI filters them out.)
    is_secret: bool = False
    has_value: bool = True


class SettingUpdate(BaseModel):
    value: str


@router.get("", response_model=list[SettingOut])
async def list_settings() -> list[dict[str, str]]:
    return get_settings_service().all()


@router.put("/{key}", response_model=SettingOut)
async def update_setting(key: str, body: SettingUpdate) -> dict[str, str]:
    service = get_settings_service()
    try:
        await service.set(key, body.value)
    except KeyError:
        raise ApiError(404, "SETTING_NOT_FOUND", f"Unknown setting '{key}'") from None
    except ValueError as exc:
        raise ApiError(400, "INVALID_VALUE", f"Invalid value for '{key}': {exc}") from None
    return service.describe(key)
