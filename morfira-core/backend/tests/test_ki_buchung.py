"""ADR-070: overview and budget count the same thing, and no model call bypasses booking.

Two findings:

- **F1** The overview (`/admin/cost`, `/admin/stats`, `/admin/timeseries`) calculated only from
  `chat_history` and without the `usage_logged_in` filter — heartbeats and council were missing,
  agent setups with a session appeared twice. The budget calculated correctly (ADR-039). Two
  sums, two truths.
- **F2** Instruction optimizer, ACE, LLM judge and eval runs called models without booking.
"""

from __future__ import annotations

import ast
import json
from pathlib import Path

import pytest
from sqlalchemy import select

import app.agents.optimizer as optimizer
import tests.fake_llm as fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

BUDGETS_URL = "/api/v1/admin/budgets"
EVAL = "/api/v1/admin/eval"
AGENTS = "/api/v1/admin/agents"
APP_DIR = Path(__file__).resolve().parents[1] / "app"


def _db(client, fn):
    """Run an async function `fn(session)` in the app's event loop."""
    from app.db.database import get_session_factory

    async def lauf():
        async with get_session_factory()() as session:
            ergebnis = await fn(session)
            await session.commit()
            return ergebnis

    return client.portal.call(lauf)


def _bepreistes_modell(client) -> None:
    modell = setup_fake_model(client)
    antwort = client.put(
        f"/api/v1/admin/models/{modell['id']}",
        headers=ADMIN_HEADERS,
        json={"cost_per_1k_in": 1.0, "cost_per_1k_out": 2.0},
    )
    assert antwort.status_code == 200, antwort.text


def _globales_budget(client, **grenzen) -> str:
    body = {"scope_type": "global", "limit_tokens": 10_000_000, "limit_cost": 1_000_000.0}
    antwort = client.post(BUDGETS_URL, headers=ADMIN_HEADERS, json={**body, **grenzen})
    assert antwort.status_code == 201, antwort.text
    return str(antwort.json()["id"])


def _verbrauch(client, budget_id: str) -> tuple[int, float]:
    eintrag = next(
        b for b in client.get(BUDGETS_URL, headers=ADMIN_HEADERS).json() if b["id"] == budget_id
    )
    return int(eintrag["used_tokens"]), float(eintrag["used_cost"])


def _interne_buchungen(client) -> dict[str, int]:
    """Session → tokens of the internal bookings (`(intern: …)`)."""
    from app.db.models import ChatHistory

    async def lesen(session):
        rows = (
            await session.execute(
                select(ChatHistory.session_id, ChatHistory.tokens_in, ChatHistory.tokens_out).where(
                    ChatHistory.session_id.like("(intern: %")
                )
            )
        ).all()
        out: dict[str, int] = {}
        for sid, tin, tout in rows:
            out[sid] = out.get(sid, 0) + int(tin or 0) + int(tout or 0)
        return out

    return _db(client, lesen)


def _eval_datensatz(client, name: str = "qa") -> None:
    ds = client.post(f"{EVAL}/datasets", headers=ADMIN_HEADERS, json={"name": name}).json()
    antwort = client.post(
        f"{EVAL}/datasets/{ds['id']}/cases",
        headers=ADMIN_HEADERS,
        json={"input": "Hallo", "expected": "Hallo"},
    )
    assert antwort.status_code == 201, antwort.text


def _council_config() -> dict:
    members = [
        {"id": i, "label": i.capitalize(), "systemPrompt": f"Du bist {i}."}
        for i in ("skeptiker", "optimist")
    ]
    return {"processType": "parallel", "members": members}


# ── F1: The overview shows the sum that the budget counts ────────────────────────────────────


def test_uebersicht_zeigt_die_summe_des_budgets(client):
    """Runs of all origins — and four places that must name the same number."""
    from app.db.models import Agent, AgentRun

    _bepreistes_modell(client)
    budget = _globales_budget(client)

    # Gateway: without a session (booking only) and with a session (conversation + booking).
    create_setup(client, "frage", mode="passthrough")
    for body in ({"question": "Hallo"}, {"question": "Hallo", "session_id": "s-frage"}):
        assert client.post("/api/v1/x/frage", headers=API_HEADERS, json=body).status_code == 200
    # Agent setup with a session: `agent_runs` books, the conversation row carries
    # `usage_logged_in`.
    create_agent(client, "zaehler")
    create_setup(client, "agentisch", mode="agent", model=None, root_agent="zaehler")
    antwort = client.post(
        "/api/v1/x/agentisch",
        headers=API_HEADERS,
        json={"question": "Hallo", "session_id": "s-agent"},
    )
    assert antwort.status_code == 200, antwort.text

    # A heartbeat run has no session — it appears only in `agent_runs`.
    async def heartbeat(session):
        agent = (await session.execute(select(Agent).where(Agent.name == "zaehler"))).scalar_one()
        session.add(AgentRun(agent_id=agent.id, trigger="heartbeat", tokens_in=30, tokens_out=20))

    _db(client, heartbeat)
    # Council with a session: `council_runs` books the cost of all members.
    create_setup(client, "rat", mode="council", config=_council_config())
    fake_llm.plan_replies(
        "Skeptisch.",
        "Optimistisch.",
        json.dumps({"synthesis": "Beides.", "stances": {"skeptiker": "a", "optimist": "b"}}),
    )
    antwort = client.post(
        "/api/v1/x/rat", headers=API_HEADERS, json={"question": "Sollen wir?", "session_id": "s-r"}
    )
    assert antwort.status_code == 200, antwort.text
    # Internal: an eval run with an LLM judge (case + verdict) and an ACE reflection.
    _eval_datensatz(client)
    lauf = client.post(
        f"{EVAL}/runs",
        headers=ADMIN_HEADERS,
        json={"dataset": "qa", "setup": "frage", "evaluator": "llm_judge"},
    )
    assert lauf.status_code == 201, lauf.text
    agent_id = next(
        a["id"] for a in client.get(AGENTS, headers=ADMIN_HEADERS).json() if a["name"] == "zaehler"
    )
    assert client.post(f"{AGENTS}/{agent_id}/reflect", headers=ADMIN_HEADERS).status_code == 200

    tokens, kosten = _verbrauch(client, budget)
    cost = client.get("/api/v1/admin/cost?window=24h", headers=ADMIN_HEADERS).json()
    stats = client.get("/api/v1/admin/stats", headers=ADMIN_HEADERS).json()
    reihe = client.get("/api/v1/admin/timeseries?window=24h", headers=ADMIN_HEADERS).json()

    assert kosten > 0
    assert cost["total_tokens"] == tokens
    assert cost["total_cost"] == pytest.approx(kosten, abs=1e-4)
    assert stats["cost_24h"] == pytest.approx(kosten, abs=1e-4)
    assert sum(p["cost"] for p in reihe["series"]) == pytest.approx(kosten, abs=1e-3)
    # Every origin is there …
    assert all(cost["by_origin"][o] > 0 for o in ("gateway", "agent", "council"))
    assert {r["setup"] for r in cost["by_council"]} == {"rat"}
    assert {"zaehler"} <= {r["agent"] for r in cost["by_agent"]}
    # … and none twice: conversation rows of agent and council runs do not appear under the
    # gateway calls, their runs already count.
    gateway = {r["model"] for r in cost["by_model"]}
    assert "agentisch" not in gateway
    assert "rat" not in gateway
    assert "frage" in gateway


def test_fenster_nennt_was_gerechnet_wurde(client):
    """The parameter is called `window` (1h|24h|7d|30d). An unknown value calculates 24 hours — and
    the response says so, instead of repeating the requested window."""
    for pfad in ("cost", "timeseries"):
        gut = client.get(f"/api/v1/admin/{pfad}?window=30d", headers=ADMIN_HEADERS).json()
        assert (gut["window"], gut["hours"]) == ("30d", 720)
        fremd = client.get(f"/api/v1/admin/{pfad}?window=720h", headers=ADMIN_HEADERS).json()
        assert (fremd["window"], fremd["hours"]) == ("24h", 24)
        falscher_name = client.get(f"/api/v1/admin/{pfad}?hours=720", headers=ADMIN_HEADERS).json()
        assert (falscher_name["window"], falscher_name["hours"]) == ("24h", 24)


# ── F2: Internal calls are booked ────────────────────────────────────────────────────────────


def test_optimizer_ace_richter_und_eval_buchen(client):
    _bepreistes_modell(client)
    budget = _globales_budget(client)
    create_agent(client, "berater", playbook_md="Sei hilfreich.")
    create_setup(client, "ber", mode="agent", model=None, root_agent="berater")
    create_setup(client, "frage", mode="passthrough")
    assert (
        client.post("/api/v1/x/ber", headers=API_HEADERS, json={"question": "hi"}).status_code
        == 200
    )
    vorher, _ = _verbrauch(client, budget)

    agent_id = next(
        a["id"] for a in client.get(AGENTS, headers=ADMIN_HEADERS).json() if a["name"] == "berater"
    )
    assert client.post(f"{AGENTS}/{agent_id}/reflect", headers=ADMIN_HEADERS).status_code == 200
    _eval_datensatz(client)
    lauf = client.post(
        f"{EVAL}/runs",
        headers=ADMIN_HEADERS,
        json={"dataset": "qa", "setup": "frage", "evaluator": "llm_judge"},
    )
    assert lauf.status_code == 201, lauf.text
    kandidaten = client.portal.call(
        optimizer._generate_candidates, "alt", "- Hallo", 1, "test-model"
    )
    assert kandidaten

    gebucht = _interne_buchungen(client)
    # The fake response costs 7 + 5 tokens per call: ACE two calls, judge one, case one,
    # optimizer one.
    assert gebucht == {
        "(intern: ace)": 24,
        "(intern: eval-judge)": 12,
        "(intern: eval)": 12,
        "(intern: optimizer)": 12,
    }
    nachher, _ = _verbrauch(client, budget)
    assert nachher - vorher == sum(gebucht.values())


def test_erzwingendes_budget_sperrt_auch_interne_aufrufe(client):
    setup_fake_model(client)
    create_agent(client, "berater", playbook_md="Sei hilfreich.")
    create_setup(client, "ber", mode="agent", model=None, root_agent="berater")
    create_setup(client, "frage", mode="passthrough")
    assert (
        client.post("/api/v1/x/ber", headers=API_HEADERS, json={"question": "hi"}).status_code
        == 200
    )
    _globales_budget(client, limit_tokens=1, limit_cost=None, enforce=True)

    agent_id = next(
        a["id"] for a in client.get(AGENTS, headers=ADMIN_HEADERS).json() if a["name"] == "berater"
    )
    reflexion = client.post(f"{AGENTS}/{agent_id}/reflect", headers=ADMIN_HEADERS)
    assert reflexion.status_code == 429, reflexion.text
    assert reflexion.json()["code"] == "BUDGET_EXCEEDED"
    _eval_datensatz(client)
    lauf = client.post(
        f"{EVAL}/runs", headers=ADMIN_HEADERS, json={"dataset": "qa", "setup": "frage"}
    )
    assert lauf.status_code == 429, lauf.text
    assert _interne_buchungen(client) == {}


# ── Guard: every model call lies on a booked path ────────────────────────────────────────────

#: Where `factory.complete`/`factory.stream` may be called — and who books there. A new
#: caller calls `app.llm.booking.complete_booked` or registers here how it books.
GEBUCHTE_MODELLAUFRUFE: dict[str, str] = {
    "llm/booking.py": "complete_booked → history.book_usage",
    "agents/executor.py": "agent_runs (der Executor bucht jeden Lauf)",
    "gateway/council.py": "council_runs (der Lauf bucht seine Kosten)",
    "gateway/execution_modes.py": "Modi rag/passthrough — bucht, wer den Modus ruft (s. u.)",
    "tools/runner.py": "Modus tool_calling — bucht, wer den Modus ruft (s. u.)",
    "api/routes/openai_gateway.py": "Passthrough-Route → book_exchange",
}

#: Who executes an operating mode (`get_execution_mode`) and how it books what the mode did not
#: book itself (`ExecutionResult.usage_logged_in`).
GEBUCHTE_MODUS_AUFRUFER: dict[str, str] = {
    "api/routes/dynamic.py": "book_exchange",
    "api/routes/openai_gateway.py": "book_exchange",
    "api/routes/mcp_server.py": "persist_exchange",
    "eval/runner.py": "book_usage",
}


def _aufrufstellen() -> tuple[set[str], set[str], set[str]]:
    """Files with model calls, with mode execution and with direct provider access."""
    modell: set[str] = set()
    modus: set[str] = set()
    anbieter: set[str] = set()
    for pfad in APP_DIR.rglob("*.py"):
        rel = pfad.relative_to(APP_DIR).as_posix()
        baum = ast.parse(pfad.read_text(encoding="utf-8"))
        for knoten in ast.walk(baum):
            if (
                isinstance(knoten, ast.Call)
                and isinstance(knoten.func, ast.Attribute)
                and isinstance(knoten.func.value, ast.Name)
                and knoten.func.value.id == "factory"
                and knoten.func.attr in {"complete", "stream"}
            ):
                modell.add(rel)
            if isinstance(knoten, ast.ImportFrom) and knoten.module == "app.llm.factory":
                if {a.name for a in knoten.names} & {"complete", "stream"}:
                    modell.add(rel)
            if (
                isinstance(knoten, ast.Call)
                and isinstance(knoten.func, ast.Name)
                and knoten.func.id == "get_execution_mode"
            ):
                modus.add(rel)
            if isinstance(knoten, ast.Name) and knoten.id == "LlmProviderPlugin":
                anbieter.add(rel)
    return modell, modus, anbieter


def test_jeder_modellaufruf_liegt_auf_einem_gebuchten_weg():
    modell, modus, anbieter = _aufrufstellen()
    assert modell, "keine Modellaufrufe gefunden — die Suche selbst ist kaputt"

    ungebucht = sorted(modell - set(GEBUCHTE_MODELLAUFRUFE))
    assert not ungebucht, (
        f"Modellaufruf ohne Buchung in {ungebucht}: `app.llm.booking.complete_booked` nehmen "
        "oder den Buchungsweg in GEBUCHTE_MODELLAUFRUFE eintragen (ADR-070)."
    )
    ungebucht_modus = sorted(modus - set(GEBUCHTE_MODUS_AUFRUFER))
    assert not ungebucht_modus, (
        f"Betriebsmodus ohne Buchung ausgeführt in {ungebucht_modus}: Ergebnis mit "
        "`usage_logged_in is None` buchen (book_exchange/book_usage) und hier eintragen (ADR-070)."
    )
    for datei, weg in GEBUCHTE_MODUS_AUFRUFER.items():
        assert weg in (APP_DIR / datei).read_text(encoding="utf-8"), f"{datei} ruft {weg} nicht"
    # The provider itself is addressed only in the factory — otherwise a call would bypass
    # PII protection and booking at the same time.
    assert anbieter <= {
        "llm/factory.py",
        "pluginkernel/contracts.py",
        "pluginkernel/registry.py",
    }, anbieter


# ── F4: A channel needs a notifier plugin that exists ────────────────────────────────────────


def test_kanal_mit_unbekanntem_plugin_wird_abgelehnt(client):
    """The bundle help suggested `email`; the plugin is called `smtp`. The channel was created
    anyway
    and stayed silent — every event ended as `NOTIFIER_NOT_AVAILABLE` in the log."""
    abgelehnt = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": "post", "plugin": "email", "events": ["*"]},
    )
    assert abgelehnt.status_code == 422, abgelehnt.text
    assert abgelehnt.json()["code"] == "UNKNOWN_NOTIFIER"
    assert "smtp" in abgelehnt.json()["message"]
    assert client.get("/api/v1/admin/channels", headers=ADMIN_HEADERS).json() == []

    angelegt = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        # `smtp` has been deprecated since ADR-073 (own test in `test_ereignisprotokoll.py`).
        json={"name": "post", "plugin": "webhook", "config": {"url": "http://hook.local/x"}},
    )
    assert angelegt.status_code == 201, angelegt.text
