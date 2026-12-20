"""Named-template cache + render helper (ADR-012).

Mirrors ``SettingsService``: an in-memory cache loaded at startup and
invalidated on CRUD, so ``render_prompt`` stays synchronous at the call sites
(prompt building). Tolerant when uninitialised (unit tests): named includes
resolve to empty/unknown rather than raising.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import PromptTemplate
from app.prompts.engine import TemplateContext, render


class PromptTemplateService:
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]):
        self._session_factory = session_factory
        self._cache: dict[str, str] = {}

    async def load(self) -> None:
        async with self._session_factory() as session:
            rows = (
                await session.execute(
                    select(PromptTemplate.name, PromptTemplate.body).where(
                        PromptTemplate.active.is_(True)
                    )
                )
            ).all()
        self._cache = {name: body for name, body in rows}

    def invalidate(self) -> None:
        """Schedule a reload on next access by clearing — callers reload via
        ``load`` after CRUD; kept explicit to mirror the resolver pattern."""
        self._cache = {}

    def templates(self) -> dict[str, str]:
        return self._cache


_service: PromptTemplateService | None = None


def init_prompt_template_service(
    session_factory: async_sessionmaker[AsyncSession],
) -> PromptTemplateService:
    global _service
    _service = PromptTemplateService(session_factory)
    return _service


def get_prompt_template_service() -> PromptTemplateService:
    if _service is None:
        raise RuntimeError("PromptTemplateService is not initialized (app startup did not run)")
    return _service


def reset_prompt_template_service() -> None:
    global _service
    _service = None


def _templates_map() -> dict[str, str]:
    return _service.templates() if _service is not None else {}


def render_prompt(text: str, ctx: TemplateContext | None = None) -> str:
    """Render with the named-template cache injected (the core entry point)."""
    return render(text, ctx, _templates_map())
