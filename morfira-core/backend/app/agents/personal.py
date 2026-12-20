"""A personal agent **is** its template — on every run, not only on the day of deriving
(ADR-094).

When deriving, ADR-086 copied model, instruction, tools and knowledge into the personal agent.
Since ADR-093 nobody can change the copy any more — so it only aged: if the admin took a tool
from the template, every derived agent kept it, and a new model reached none
of them. Now the registry reads what belongs to the template **from the template**; on the personal
agent only what belongs to the person counts (`bridge.PERSONAL_FIELDS`).
"""

from __future__ import annotations

import dataclasses
import uuid
from collections.abc import Collection
from typing import Any

from app.agents.params import override_errors
from app.agents.registry import ResolvedAgent

#: What a personal agent reads from its template — everything except what belongs to the person.
INHERITED = (
    "model_name",
    "profile_md",
    "playbook_md",
    "temperature",
    "max_iterations",
    "max_tokens_per_day",
    "output_schema",
    "pre_search",
    "prompts",
    "tools",
    "skills",
    "collections",
    "param_policy",
)


def merged_variables(
    template_variables: dict[str, Any], policy: dict[str, Any], own: dict[str, Any]
) -> dict[str, Any]:
    """The variables of the template, overridden only where the template releases them **today**. A
    value
    that the person set while it was still free drops out as soon as the template fixes it."""
    variables = dict(template_variables)
    for name, value in own.items():
        if name in variables and variables[name] == value:
            continue
        if not override_errors(template_variables, policy, {name: value}):
            variables[name] = value
    return variables


def inherit(
    personal: ResolvedAgent,
    template: ResolvedAgent | None,
    forwarding_servers: Collection[uuid.UUID],
) -> ResolvedAgent:
    """The personal agent as it runs. Without an (active) template it does not run
    (``template_missing``) — it would otherwise have the state of a template that no longer exists.

    MCP servers come along only if they work **on behalf of a person** (``forward_end_user``): every
    other one
    carries a fixed access, and that does not belong to the person (ADR-093)."""
    if template is None or not template.is_template:
        return dataclasses.replace(personal, template_missing=True, tools=(), mcp_server_ids=())
    return dataclasses.replace(
        personal,
        **{name: getattr(template, name) for name in INHERITED},
        variables=merged_variables(template.variables, template.param_policy, personal.variables),
        mcp_server_ids=tuple(s for s in template.mcp_server_ids if s in forwarding_servers),
        template_missing=False,
    )
