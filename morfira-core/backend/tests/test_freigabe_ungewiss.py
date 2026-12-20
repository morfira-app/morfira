"""ADR-106 — An approval whose execution was interrupted is uncertain: at startup everything still
``dispatching``, in operation after the deadline. Nothing is repeated; whoever approved records the
outcome. A late result wins over the passage of time, not over the note."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import update

from app.autonomy import approvals
from app.db.database import get_session_factory
from app.db.models import Approval
from tests import fake_llm
from tests.test_agenten_bruecke import WRITE, B, _bridge
from tests.test_agents import create_agent
from tests.test_tool_calling import setup_fake_model, setup_mcp_server


def _offene_freigabe(client) -> str:
    setup_fake_model(client)
    setup_mcp_server(client)
    create_agent(client, "unterbrochen", tools=[{"tool": WRITE}], responsible="anna")
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})])
    client.post(
        f"{B}/agents/unterbrochen/run", headers=_bridge(client, "anna"), json={"question": "x"}
    )
    [pending] = client.get(f"{B}/approvals", headers=_bridge(client, "anna")).json()
    return pending["id"]


def _setze(client, approval_id: str, **werte) -> None:
    async def tun() -> None:
        async with get_session_factory()() as session:
            await session.execute(
                update(Approval).where(Approval.id == uuid.UUID(approval_id)).values(**werte)
            )
            await session.commit()

    client.portal.call(tun)


def _status(client, approval_id: str) -> dict:
    alle = client.get(f"{B}/approvals?status=", headers=_bridge(client, "anna")).json()
    return next(a for a in alle if a["id"] == approval_id)


def test_beim_start_ist_eine_unterbrochene_ausfuehrung_ungewiss(client):
    aid = _offene_freigabe(client)
    _setze(
        client,
        aid,
        status="dispatching",
        decided_by="morfira:anna",
        dispatched_at=datetime.now(UTC),
    )
    assert client.portal.call(approvals.mark_interrupted) == 1
    assert _status(client, aid)["status"] == "uncertain"
    ungewiss = client.get(f"{B}/approvals?status=uncertain", headers=_bridge(client, "anna")).json()
    assert [a["id"] for a in ungewiss] == [aid]


def test_nach_der_frist_ungewiss_vorher_nicht(client):
    aid = _offene_freigabe(client)
    _setze(
        client,
        aid,
        status="dispatching",
        decided_by="morfira:anna",
        dispatched_at=datetime.now(UTC),
    )
    assert _status(client, aid)["status"] == "dispatching"
    alt = datetime.now(UTC) - timedelta(minutes=approvals.UNCERTAIN_AFTER_MINUTES + 1)
    _setze(client, aid, dispatched_at=alt)
    assert _status(client, aid)["status"] == "uncertain"


def test_nur_wer_freigab_vermerkt_den_ausgang_und_nur_einmal(client):
    aid = _offene_freigabe(client)
    _setze(client, aid, status="uncertain", decided_by="morfira:anna")
    fremd = client.post(
        f"{B}/approvals/{aid}/resolve", headers=_bridge(client, "bernd"), json={"happened": True}
    )
    assert fremd.status_code == 404
    ok = client.post(
        f"{B}/approvals/{aid}/resolve", headers=_bridge(client, "anna"), json={"happened": False}
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["status"] == "failed"
    assert "did not happen" in ok.json()["result"]
    nochmal = client.post(
        f"{B}/approvals/{aid}/resolve", headers=_bridge(client, "anna"), json={"happened": True}
    )
    assert nochmal.status_code == 404


def test_ein_spaetes_ergebnis_gewinnt_ueber_den_zeitablauf_nicht_ueber_den_vermerk():
    row = Approval(status="uncertain")
    approvals._ergebnis_setzen(row, "executed", "ok")
    assert row.status == "executed" and row.result == "ok"
    vermerkt = Approval(status="failed")
    approvals._ergebnis_setzen(vermerkt, "executed", "doch")
    assert vermerkt.status == "failed"
    assert vermerkt.result == "doch"
