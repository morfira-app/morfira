"""ADR-096 — Removing and re-creating a personal agent.

Up to here (findings B6–B8): “Remove”
promised to delete the memory but left it in place (soft delete, the cascade does not apply)
— and nobody could reach it anymore. “You can set up a new one at any time” was not true:
the name stayed taken. No test walked the path “remove, then set up” against the Core.
"""

import asyncio
import uuid

from sqlalchemy import func, select

from app.db.database import get_session_factory
from app.db.models import Agent, AgentMemory
from tests import fake_llm
from tests.conftest import ADMIN_HEADERS
from tests.test_agenten_bruecke import _bridge
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_persoenliche_agenten_grenzen import B, _ableiten, _vorlage
from tests.test_tool_calling import setup_mcp_server


def _merke(client, text: str, person: str = "anna", agent: str = "annas") -> None:
    fake_llm.plan_tool_calls([("memory", {"action": "save", "content": text})])
    res = client.post(
        f"{B}/agents/{agent}/run", headers=_bridge(client, person), json={"question": "merk dir"}
    )
    assert res.status_code == 200, res.text


def _gedaechtnis_zeilen(agent_id: str | None = None) -> int:
    async def zaehle() -> int:
        async with get_session_factory()() as session:
            stmt = select(func.count()).select_from(AgentMemory)
            if agent_id is not None:
                stmt = stmt.join(Agent, Agent.id == AgentMemory.agent_id).where(
                    Agent.name == agent_id
                )
            return int((await session.execute(stmt)).scalar_one())

    return asyncio.run(zaehle())


def _vorbereitet(client) -> dict:
    setup_fake_model(client)
    setup_mcp_server(client)
    _vorlage(client)
    return _ableiten(client, instructions="Nur Kundenpost.")


def test_beim_entfernen_bleibt_nichts_unerreichbar_am_agenten_liegen(client):
    """B6/B7: Whatever still hangs on the agent itself (from before ADR-097) goes with it — after
    the soft removal nobody could reach it anymore. The person's memory stays with them; that is
    checked by ``test_person_memory.py``."""
    agent = _vorbereitet(client)

    async def altlast() -> None:
        async with get_session_factory()() as session:
            session.add(
                AgentMemory(agent_id=uuid.UUID(agent["id"]), content="alt", user_key="anna")
            )
            await session.commit()

    asyncio.run(altlast())
    assert _gedaechtnis_zeilen("annas") == 1

    weg = client.delete(f"{B}/agents/annas", headers=_bridge(client, "anna"))
    assert weg.status_code == 204, weg.text

    assert _gedaechtnis_zeilen("annas") == 0
    assert client.get(f"{B}/agents/annas", headers=_bridge(client, "anna")).status_code == 404


def test_nach_dem_entfernen_laesst_er_sich_neu_einrichten(client):
    """B8: The name of a removed assistant does not lock the person out."""
    erster = _vorbereitet(client)
    assert client.delete(f"{B}/agents/annas", headers=_bridge(client, "anna")).status_code == 204

    zweiter = _ableiten(client)

    # The same agent comes back — its runs remain traceable to it.
    assert zweiter["id"] == erster["id"]
    assert zweiter["owner"] == "anna" and zweiter["template_of"] == "vorlage"
    stand = client.get(f"{B}/agents/annas", headers=_bridge(client, "anna"))
    assert stand.status_code == 200, stand.text
    lauf = client.post(
        f"{B}/agents/annas/run", headers=_bridge(client, "anna"), json={"question": "Hallo"}
    )
    assert lauf.status_code == 200, lauf.text


def test_er_kommt_zurueck_wie_neu_angelegt(client):
    """What the person had set on the assistant no longer applies after removal."""
    _vorbereitet(client)
    client.delete(f"{B}/agents/annas", headers=_bridge(client, "anna"))

    neu = _ableiten(client, instructions="Jetzt auch Angebote.")

    assert neu["personal_instructions"] == "Jetzt auch Angebote."
    assert neu["expires_at"]
    client.post(
        f"{B}/agents/annas/run", headers=_bridge(client, "anna"), json={"question": "Hallo"}
    )
    system = fake_llm.received["messages"][0][1]
    assert "Jetzt auch Angebote." in system
    assert "Nur Kundenpost." not in system


def test_den_entfernten_agenten_einer_anderen_person_holt_niemand_zurueck(client):
    """Only what belonged to the same person comes back — otherwise the name stays taken."""
    _vorbereitet(client)
    client.delete(f"{B}/agents/annas", headers=_bridge(client, "anna"))

    fremd = client.post(
        f"{B}/agents/vorlage/personal",
        headers=_bridge(client, "bernd"),
        json={"name": "annas", "owner": "bernd"},
    )

    assert fremd.status_code == 409, fremd.text
    assert fremd.json()["code"] == "AGENT_EXISTS"


def test_ein_gewoehnlicher_agent_behaelt_sein_gedaechtnis_und_seinen_namen(client):
    """The correction applies to personal agents: A specialist agent stays soft-deleted as it
    was."""
    setup_fake_model(client)
    agent = create_agent(client, "fach", profile_md="Du merkst dir Dinge.")
    _merke(client, "Kunde zahlt spät", agent="fach")
    assert _gedaechtnis_zeilen("fach") == 1

    assert client.delete(f"{B}/agents/fach", headers=_bridge(client, "anna")).status_code == 204

    assert _gedaechtnis_zeilen("fach") == 1
    nochmal = client.post(
        "/api/v1/admin/agents", headers=ADMIN_HEADERS, json={"name": "fach", "profile_md": "x"}
    )
    assert nochmal.status_code == 409 and nochmal.json()["code"] == "AGENT_EXISTS"
    assert agent["id"]
