"""Release of the agent parameters for callers (ADR-086).

An agent carries variables (ADR-012) that appear in its prompt layers. Whoever calls it — a
workflow step, a page element, a person through their personal agent — may set a
variable only as far as ``param_policy`` allows:

- ``fixed`` (default for every variable without an entry): cannot be overridden.
- ``choice``: only one of the values from ``choices``.
- ``free``: free, as text up to :data:`FREE_MAX_CHARS` characters.

**One chokepoint** (LLM council §7.2): the check happens here, server-side, on every run — not in
the interface, which only offers what is allowed. A variable that the agent does not know at all
is not a parameter but a typo or an attempt to fill a prompt layer that does not
exist: rejected.
"""

from __future__ import annotations

import dataclasses
from typing import Any

from app.agents.registry import ResolvedAgent
from app.core.errors import ApiError

MODES = ("fixed", "choice", "free")
FREE_MAX_CHARS = 2000


def policy_errors(policy: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for name, rule in policy.items():
        if not isinstance(rule, dict) or rule.get("mode") not in MODES:
            errors.append(f"{name}: mode must be one of {MODES}")
            continue
        if rule["mode"] == "choice":
            choices = rule.get("choices")
            if not isinstance(choices, list) or not choices:
                errors.append(f"{name}: a choice needs choices")
    return errors


def mode_of(agent: ResolvedAgent, name: str) -> str:
    rule = agent.param_policy.get(name)
    return str(rule.get("mode")) if isinstance(rule, dict) else "fixed"


def override_errors(
    variables: dict[str, Any], policy: dict[str, Any], overrides: dict[str, Any]
) -> list[str]:
    """What is not allowed in ``overrides`` — the chokepoint itself, without a resolved agent
    (ADR-093: a paused or inactive personal agent is checked this way too)."""
    errors: list[str] = []
    for name, value in overrides.items():
        if name not in variables and name not in policy:
            errors.append(f"{name}: unknown variable")
            continue
        rule = policy.get(name)
        mode = str(rule.get("mode")) if isinstance(rule, dict) else "fixed"
        if mode == "fixed":
            errors.append(f"{name}: fixed")
        elif mode == "choice":
            choices = policy[name].get("choices") or []
            if value not in choices:
                errors.append(f"{name}: only {choices}")
        elif len(str(value)) > FREE_MAX_CHARS:
            errors.append(f"{name}: at most {FREE_MAX_CHARS} characters")
    return errors


def with_overrides(agent: ResolvedAgent, overrides: dict[str, Any] | None) -> ResolvedAgent:
    """The agent with the allowed overrides — or ``400 PARAM_NOT_ALLOWED``."""
    if not overrides:
        return agent
    errors = override_errors(agent.variables, agent.param_policy, overrides)
    if errors:
        raise ApiError(400, "PARAM_NOT_ALLOWED", "; ".join(errors))
    return dataclasses.replace(agent, variables={**agent.variables, **overrides})


def describe(agent: ResolvedAgent) -> list[dict[str, Any]]:
    """What a caller may set — for selection lists in Morfira."""
    out: list[dict[str, Any]] = []
    for name in sorted(set(agent.variables) | set(agent.param_policy)):
        mode = mode_of(agent, name)
        if mode == "fixed":
            continue
        entry: dict[str, Any] = {"name": name, "mode": mode, "default": agent.variables.get(name)}
        if mode == "choice":
            entry["choices"] = list(agent.param_policy[name].get("choices") or [])
        out.append(entry)
    return out
