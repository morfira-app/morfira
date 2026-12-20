"""The privacy situation for Morfira: which models and setups leave the house (ADR-052).

Morfira classifies Core as **local** —
what Apps sends to Core stays in the house. Whether Core passes it on is decided by Core: per model
classification, text protection (ADR-050) and file rule (ADR-051). So that the operator sees this in
the
“KI-Verbrauch” (AI usage) tab without switching to the Core administration, `GET
/v1/morfira/setup-status`
reports this overview along.

Settings only, never contents and never keys. For the question “through which setup does data go
where?” it suffices which model a setup calls: its own, those of the council roles including
moderator, and
that of the root agent. Sub-agents of an agent setup are not in it — they can have their own
models; the agent is then to be read as “at least” (`partial`).
"""

from __future__ import annotations

import logging
from typing import Any

from app.gateway.council import parse_council_config
from app.gateway.pii_schutz import effective_file_action, effective_pii_action
from app.gateway.resolver import ResolvedSetup
from app.llm.datenort import DATA_LOCATIONS, effective_data_location
from app.pluginkernel.contracts import ModelConfig

logger = logging.getLogger(__name__)


def model_lage(model: ModelConfig) -> dict[str, Any]:
    location = effective_data_location(model.data_location, model.api_base, model.litellm_model)
    return {
        "name": model.name,
        "data_location": location,
        "data_location_source": "set" if model.data_location in DATA_LOCATIONS else "derived",
        "pii_action": effective_pii_action(location, model.pii_action),
        "file_action": effective_file_action(location, model.file_action),
    }


def setup_modelle(setup: ResolvedSetup, agent_modell: str | None) -> tuple[list[str], bool]:
    """The models that a setup calls, and whether the list is complete."""
    namen: list[str | None] = [setup.model_name]
    vollstaendig = True
    if setup.mode == "council":
        try:
            council = parse_council_config(setup.config)
        except Exception:  # a broken configuration fails on the call, not here
            vollstaendig = False
        else:
            namen += [m.model or setup.model_name for m in council.members if not m.agent]
            namen.append(council.moderator_model or setup.model_name)
            if any(m.agent for m in council.members):
                vollstaendig = False  # ADR-087: agents as members have their own models
    if setup.mode == "agent_chain":
        vollstaendig = False  # ADR-087: every station is an agent with its own model
    if setup.mode == "agent":
        namen.append(agent_modell)
        vollstaendig = False  # sub-agents can have their own models
    eindeutig = sorted({n for n in namen if n})
    return eindeutig, vollstaendig


async def datenschutz_lage() -> dict[str, Any]:
    """Models and setups with classification and protection — for `GET /v1/morfira/setup-status`."""
    from app.agents.registry import get_agent_registry
    from app.gateway.resolver import get_setup_resolver
    from app.llm.model_registry import get_model_registry

    modelle = await get_model_registry().list()
    setups = await get_setup_resolver().list()
    agenten = get_agent_registry()
    zeilen = []
    for setup in setups:
        agent_modell = None
        if setup.mode == "agent" and setup.root_agent:
            agent = await agenten.get(setup.root_agent)
            agent_modell = agent.model_name if agent else None
        namen, vollstaendig = setup_modelle(setup, agent_modell)
        zeilen.append(
            {
                "slug": setup.slug,
                "mode": setup.mode,
                "models": namen,
                "partial": not vollstaendig,
                "guardrail": isinstance((setup.config or {}).get("guardrail"), dict),
            }
        )
    return {"models": [model_lage(m) for m in modelle], "setups": zeilen}
