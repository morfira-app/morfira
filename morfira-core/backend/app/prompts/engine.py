"""Prompt template engine (ADR-012).

Syntax (deliberately tiny and safe — no arbitrary code, no f-strings):

- ``{{ name }}``      variable substitution
- ``{{> name }}``     include the body of a named template

Variables resolve in this order: per-setup/agent static variables
(``ctx.variables``) first, then the built-in variable registry. Unknown
variables and unknown includes are left **as-is** so authors notice typos
instead of silently losing content (and JSON braces in prompts survive).

Like the event/rule action registries, built-in variables register
themselves and further ones are additive via ``register_template_variable`` —
the engine never switches on a variable name.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

_VAR = re.compile(r"\{\{\s*(?!>)([a-zA-Z_][a-zA-Z0-9_.]*)\s*\}\}")
_INCLUDE = re.compile(r"\{\{\s*>\s*([a-zA-Z_][a-zA-Z0-9_.]*)\s*\}\}")
# Legacy single-brace token (pre-ADR-012). Substituted only when the name
# resolves, so JSON/code braces (`{"key": …}`) are never touched.
_LEGACY_VAR = re.compile(r"\{([a-zA-Z_][a-zA-Z0-9_.]*)\}")
_MAX_INCLUDE_DEPTH = 5


@dataclass
class TemplateContext:
    """Values available to variable resolvers during a render."""

    principal: str | None = None
    actor: str | None = None
    agent_name: str | None = None
    setup_slug: str | None = None
    collection: str | None = None
    context: str | None = None  # retrieved RAG context
    variables: dict[str, str] = field(default_factory=dict)
    now: datetime | None = None  # injectable for tests; defaults to UTC now


VariableResolver = Callable[[TemplateContext], str]
_RESOLVERS: dict[str, tuple[VariableResolver, str]] = {}


def register_template_variable(
    name: str, resolver: VariableResolver, description: str = ""
) -> None:
    """Register a built-in template variable. Additive; later registration of
    the same name overrides (used by built-ins on import)."""
    _RESOLVERS[name] = (resolver, description)


def variable_catalog() -> list[dict[str, str]]:
    """List registered variable names + descriptions (admin variable catalog)."""
    return [{"name": name, "description": desc} for name, (_, desc) in sorted(_RESOLVERS.items())]


def _resolve(name: str, ctx: TemplateContext) -> str | None:
    if name in ctx.variables:
        return str(ctx.variables[name])
    entry = _RESOLVERS.get(name)
    if entry is not None:
        return entry[0](ctx)
    return None


def _expand_includes(text: str, templates: dict[str, str], depth: int) -> str:
    if depth >= _MAX_INCLUDE_DEPTH or "{{" not in text:
        return text

    def repl(match: re.Match[str]) -> str:
        name = match.group(1)
        body = templates.get(name)
        if body is None:
            return match.group(0)  # unknown include left as-is
        return _expand_includes(body, templates, depth + 1)

    return _INCLUDE.sub(repl, text)


def render(
    text: str,
    ctx: TemplateContext | None = None,
    templates: dict[str, str] | None = None,
) -> str:
    """Render template text: expand named includes, then substitute variables."""
    if not text or "{" not in text:
        return text
    ctx = ctx or TemplateContext()
    if ctx.now is None:
        ctx.now = datetime.now(UTC)
    if templates:
        text = _expand_includes(text, templates, 0)

    def repl(match: re.Match[str]) -> str:
        value = _resolve(match.group(1), ctx)
        return match.group(0) if value is None else value

    text = _VAR.sub(repl, text)
    # Backward-compat: resolve legacy single-brace tokens (unresolved → as-is).
    return _LEGACY_VAR.sub(repl, text)


# --- Built-in variable catalog ---


def _register_builtins() -> None:
    def _now(ctx: TemplateContext) -> str:
        return (ctx.now or datetime.now(UTC)).isoformat(timespec="seconds")

    def _date(ctx: TemplateContext) -> str:
        return (ctx.now or datetime.now(UTC)).date().isoformat()

    def _time(ctx: TemplateContext) -> str:
        return (ctx.now or datetime.now(UTC)).strftime("%H:%M")

    def _field(attr: str) -> VariableResolver:
        def resolver(ctx: TemplateContext) -> str:
            value: Any = getattr(ctx, attr, None)
            return str(value) if value else ""

        return resolver

    register_template_variable("now", _now, "Aktueller Zeitstempel (ISO, UTC)")
    register_template_variable("date", _date, "Aktuelles Datum (ISO)")
    register_template_variable("time", _time, "Aktuelle Uhrzeit (HH:MM, UTC)")
    register_template_variable("principal", _field("principal"), "Aufrufender Principal")
    register_template_variable("actor", _field("actor"), "Handelnder Akteur (Agent/Setup)")
    register_template_variable("agent_name", _field("agent_name"), "Name des Agenten")
    register_template_variable("setup", _field("setup_slug"), "Slug des Setups")
    register_template_variable("collection", _field("collection"), "Aktive Collection")
    register_template_variable("context", _field("context"), "Vorab-Kontext aus der Wissensbasis")
    register_template_variable("retrieved", _field("context"), "Alias für context")


_register_builtins()
