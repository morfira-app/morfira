"""Admin API for the LLM model registry.

API keys are write-only: accepted on create/update, stored encrypted
(Fernet) and never returned.
"""

import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.crypto import get_crypto
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import LlmModel
from app.gateway.pii_schutz import effective_file_action, effective_pii_action
from app.llm.datenort import effective_data_location
from app.llm.factory import probe
from app.llm.model_registry import get_model_registry
from app.pluginkernel.contracts import THINKING_OFF_MODES

router = APIRouter(
    prefix="/models",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


DataLocation = Literal["local", "external"]
PiiAction = Literal["pseudonymize", "redact", "block", "measure", "off"]
FileAction = Literal["block", "allow"]


class _PiiFelder(BaseModel):
    """Classification and PII protection (ADR-050). `None` — and an empty field from a form — means
    default: classification from the address, action from the classification."""

    data_location: DataLocation | None = None
    pii_action: PiiAction | None = None
    file_action: FileAction | None = None

    @field_validator("data_location", "pii_action", "file_action", mode="before")
    @classmethod
    def _leer_ist_vorgabe(cls, value: Any) -> Any:
        return None if value == "" else value


class ModelIn(_PiiFelder):
    name: str
    litellm_model: str
    provider: str = "litellm"
    api_base: str | None = None
    api_key: str | None = None  # write-only
    capabilities: dict[str, Any] = Field(default_factory=dict)
    temperature_default: float | None = None
    cost_per_1k_in: float | None = None
    cost_per_1k_out: float | None = None
    active: bool = True


class ModelPatch(_PiiFelder):
    litellm_model: str | None = None
    provider: str | None = None
    api_base: str | None = None
    api_key: str | None = None  # write-only; set to "" to clear
    capabilities: dict[str, Any] | None = None
    temperature_default: float | None = None
    cost_per_1k_in: float | None = None
    cost_per_1k_out: float | None = None
    active: bool | None = None


class ModelOut(BaseModel):
    id: uuid.UUID
    name: str
    provider: str
    litellm_model: str
    api_base: str | None
    has_api_key: bool
    capabilities: dict[str, Any]
    temperature_default: float | None
    cost_per_1k_in: float | None
    cost_per_1k_out: float | None
    active: bool
    # Setting (`None` = default) and what actually applies (ADR-050).
    data_location: str | None
    pii_action: str | None
    file_action: str | None
    effective_data_location: str
    effective_pii_action: str
    effective_file_action: str


def _to_out(row: LlmModel) -> ModelOut:
    location = effective_data_location(row.data_location, row.api_base, row.litellm_model)
    return ModelOut(
        id=row.id,
        name=row.name,
        provider=row.provider,
        litellm_model=row.litellm_model,
        api_base=row.api_base,
        has_api_key=row.api_key_encrypted is not None,
        capabilities=row.capabilities or {},
        temperature_default=row.temperature_default,
        cost_per_1k_in=row.cost_per_1k_in,
        cost_per_1k_out=row.cost_per_1k_out,
        active=row.active,
        data_location=row.data_location,
        pii_action=row.pii_action,
        file_action=row.file_action,
        effective_data_location=location,
        effective_pii_action=effective_pii_action(location, row.pii_action),
        effective_file_action=effective_file_action(location, row.file_action),
    )


def _check_capabilities(capabilities: dict[str, Any] | None) -> None:
    """`thinking_off` names a known way (ADR-099) — a typo would otherwise silently have no effect,
    and the model would keep thinking although administration believes it switched off."""
    weg = (capabilities or {}).get("thinking_off")
    if weg is not None and weg not in THINKING_OFF_MODES:
        raise ApiError(
            422,
            "INVALID_CAPABILITY",
            f"capabilities.thinking_off must be one of {', '.join(THINKING_OFF_MODES)}",
        )


@router.get("", response_model=list[ModelOut])
async def list_models() -> list[ModelOut]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(LlmModel).order_by(LlmModel.name))).scalars().all()
    return [_to_out(row) for row in rows]


@router.post("", response_model=ModelOut, status_code=201)
async def create_model(body: ModelIn) -> ModelOut:
    data = body.model_dump()
    _check_capabilities(data.get("capabilities"))
    api_key = data.pop("api_key")
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(LlmModel).where(LlmModel.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "MODEL_EXISTS", f"Model '{body.name}' already exists")
        row = LlmModel(**data)
        if api_key:
            row.api_key_encrypted = get_crypto().encrypt(api_key)
        session.add(row)
        await session.commit()
        result = _to_out(row)
    get_model_registry().invalidate()
    return result


@router.put("/{model_id}", response_model=ModelOut)
async def update_model(model_id: uuid.UUID, body: ModelPatch) -> ModelOut:
    changes = body.model_dump(exclude_unset=True)
    _check_capabilities(changes.get("capabilities"))
    async with get_session_factory()() as session:
        row = await session.get(LlmModel, model_id)
        if row is None:
            raise ApiError(404, "MODEL_NOT_FOUND", f"Model {model_id} not found")
        if "api_key" in changes:
            api_key = changes.pop("api_key")
            row.api_key_encrypted = get_crypto().encrypt(api_key) if api_key else None
        for attr, value in changes.items():
            setattr(row, attr, value)
        await session.commit()
        result = _to_out(row)
    get_model_registry().invalidate()
    return result


@router.post("/{model_id}/test")
async def probe_model_route(model_id: uuid.UUID) -> dict[str, object]:
    """Address the model once and report whether it answers."""
    async with get_session_factory()() as session:
        row = await session.get(LlmModel, model_id)
        if row is None:
            raise ApiError(404, "MODEL_NOT_FOUND", f"Model {model_id} not found")
        name = row.name
    # The factory is the only place that resolves a model name (ADR-005) — that is why
    # the test goes by the name, not by the identifier.
    return await probe(name)


@router.delete("/{model_id}", status_code=204)
async def delete_model(model_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(LlmModel, model_id)
        if row is None:
            raise ApiError(404, "MODEL_NOT_FOUND", f"Model {model_id} not found")
        await session.delete(row)
        await session.commit()
    get_model_registry().invalidate()
