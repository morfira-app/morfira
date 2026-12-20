"""ADR-108 — Run guard: a tool call that a model writes as text is neither an answer
nor an execution. Ask once; if it writes text again, the run ends with an honest
answer. A tool name in running text stays an answer (acceptance 2026-12-02, gemma)."""

import pytest

from app.agents import executor
from app.agents.tool_text import (
    STEPS_USED_UP_ANSWERS,
    TOOL_TEXT_ANSWERS,
    tool_call_in_text,
)
from tests import fake_llm
from tests.test_agenten_ausbau import ECHO, _run, _set, _stream
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_tool_calling import setup_mcp_server

NAMEN = ["mcp_morfira_apps_create_reminder", "mcp_morfira_apps_query_records", "memory"]


@pytest.mark.parametrize(
    "text",
    [
        '{"name": "mcp_morfira_apps_create_reminder", "arguments": {"text": "Kaiser"}}',
        '```json\n{"tool": "apps_create_reminder", "parameters": {"faellig": "morgen"}}\n```',
        '```tool_code\nprint(apps_create_reminder(text="Kaiser", faellig="2026-12-04 09:00"))\n```',
        '<tool_call>{"name": "mcp_morfira_apps_query_records"}</tool_call>',
        "apps_create_reminder(text='Kaiser anrufen', faellig='2026-12-04 09:00')",
        'Gern. {"function": {"name": "mcp_morfira_apps_create_reminder"}}',
        # gemma's own notation, verbatim from spike V1 (2026-12-11).
        '<|tool_call>call:mcp_morfira_apps_query_records{aggregates:[{field:<|"|>brutto<|"|>,'
        'kind:<|"|>sum<|"|>}],app:<|"|>dach<|"|>}<tool_call|>',
        'call:apps_query_records{app:<|"|>dach<|"|>}',
    ],
)
def test_erkennt_werkzeugaufrufe_als_text(text):
    assert tool_call_in_text(text, NAMEN) is not None


@pytest.mark.parametrize(
    "text",
    [
        "Ich habe die Erinnerung für morgen, den 03.12.2026, um 09:00 Uhr angelegt.",
        "Dafür nutze ich das Werkzeug apps_create_reminder; sag mir nur die Uhrzeit.",
        "Die Funktion summe(a, b) addiert zwei Zahlen.",
        "Bitte call: an, falls etwas fehlt {wie gestern}.",
        '{"name": "Kaiser", "betrag": 1250}',
        "",
        None,
    ],
)
def test_fliesstext_und_fremde_namen_bleiben_antwort(text):
    assert tool_call_in_text(text, NAMEN) is None


def test_ohne_werkzeuge_gibt_es_nichts_zu_erkennen():
    assert tool_call_in_text('{"name": "apps_create_reminder"}', []) is None


def test_ein_rueckfall_wird_repariert_und_die_antwort_ist_die_zweite(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "waechter-a", tools=[{"tool": ECHO}])
    fake_llm.plan_replies(
        f'{{"name": "{ECHO}", "arguments": {{"text": "hallo"}}}}',
        "Erledigt, ohne Werkzeug.",
    )
    body = _run(client, agent["id"])
    assert body["answer"] == "Erledigt, ohne Werkzeug."
    assert body["finish_reason"] == "stop"
    # The model got the hint, exactly once.
    hinweise = [c for r, c in fake_llm.received["messages"] if r == "user" and "as text" in str(c)]
    assert len(hinweise) == 1


def test_zweimal_text_endet_ehrlich_ohne_weiteren_modellaufruf(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "waechter-b", tools=[{"tool": ECHO}])
    aufruf = f'{{"name": "{ECHO}", "arguments": {{"text": "x"}}}}'
    fake_llm.plan_replies(aufruf, aufruf, "darf nicht mehr kommen")
    vorher = fake_llm.call_count
    body = _run(client, agent["id"])
    assert body["answer"] == TOOL_TEXT_ANSWERS["de"]  # instance default
    assert body["finish_reason"] == "tool_call_as_text"
    assert fake_llm.call_count - vorher == 2
    assert fake_llm.queued_replies == ["darf nicht mehr kommen"]


def test_im_strom_wird_der_text_verworfen_und_die_ehrliche_antwort_gesendet(client, monkeypatch):
    monkeypatch.setattr(fake_llm.FakeLlmProvider, "streams_tool_calls", True)
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "waechter-c", tools=[{"tool": ECHO}])
    aufruf = f"{ECHO}(text='x')"
    fake_llm.plan_replies(aufruf, aufruf)
    events = _stream(client, agent["id"])
    typen = [e["type"] for e in events]
    assert typen.count("tool_call_as_text") == 2
    assert typen.count("tokens_discarded") >= 2
    # After the last discard no text of the call comes anymore; the answer is in `done`
    # (as with `access_denied` — the bar shows `done.answer`).
    letztes = len(typen) - 1 - typen[::-1].index("tokens_discarded")
    danach = "".join(e.get("token", "") for e in events[letztes:] if e["type"] == "token")
    assert ECHO not in danach
    assert events[-1]["type"] == "done"
    assert events[-1]["answer"] == TOOL_TEXT_ANSWERS["de"]  # instance default


# --- ADR-122: the boundary answer (`loop_detected`, `max_iterations`) ---------------------------

#: gemma's notation, as it stood as the answer in spike V11 (F2 of round 2, `loop_detected`).
GEMMA = f'<|tool_call>call:{ECHO}{{text:<|"|>nochmal<|"|>}}<tool_call|>'


def _knapp(client, name: str) -> dict:
    """An agent that reaches the boundary after one tool step."""
    setup_fake_model(client)
    setup_mcp_server(client)
    _set(client, "agent_iteration_extension", "0")
    agent = create_agent(client, name, tools=[{"tool": ECHO}], max_iterations=1)
    fake_llm.plan_tool_calls([(ECHO, {"text": "a"})])
    return agent


def _nachrichten(text: str) -> list:
    return [c for r, c in fake_llm.received["messages"] if r == "user" and text in str(c)]


def test_an_der_grenze_erfaehrt_das_modell_dass_keine_werkzeuge_mehr_gehen(client):
    agent = _knapp(client, "grenze-a")
    fake_llm.plan_replies("Es sind 3 Aufträge.")
    body = _run(client, agent["id"])
    assert body["finish_reason"] == "max_iterations"
    assert body["answer"] == "Es sind 3 Aufträge."
    assert len(_nachrichten("no tool can be called anymore")) == 1


def test_ein_aufruf_als_text_an_der_grenze_wird_einmal_repariert(client):
    agent = _knapp(client, "grenze-b")
    fake_llm.plan_replies(GEMMA, "Gefunden habe ich 663 Filme auf DVD.")
    body = _run(client, agent["id"])
    assert body["answer"] == "Gefunden habe ich 663 Filme auf DVD."
    assert body["finish_reason"] == "max_iterations"
    assert len(_nachrichten("as text, but no tool can be called")) == 1


def test_zweimal_text_an_der_grenze_endet_ehrlich(client):
    agent = _knapp(client, "grenze-c")
    fake_llm.plan_replies(GEMMA, GEMMA, "darf nicht mehr kommen")
    vorher = fake_llm.call_count
    body = _run(client, agent["id"])
    assert body["answer"] == STEPS_USED_UP_ANSWERS["de"]  # instance default
    assert "tool_call" not in body["answer"]
    assert body["finish_reason"] == "max_iterations"
    # One tool step, the boundary answer, one repair — no more.
    assert fake_llm.call_count - vorher == 3
    assert fake_llm.queued_replies == ["darf nicht mehr kommen"]


def test_eine_leere_reparatur_endet_ebenso_ehrlich(client):
    agent = _knapp(client, "grenze-d")
    fake_llm.plan_replies(GEMMA, "   ")
    body = _run(client, agent["id"])
    assert body["answer"] == STEPS_USED_UP_ANSWERS["de"]


def test_im_strom_wird_der_aufruf_an_der_grenze_verworfen(client, monkeypatch):
    """Spike V11: `loop_detected`, then gemma's call as the streamed answer."""
    monkeypatch.setattr(fake_llm.FakeLlmProvider, "streams_tool_calls", True)
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "grenze-e", tools=[{"tool": ECHO}], max_iterations=10)
    same = [(ECHO, {"text": "nochmal"})]
    fake_llm.plan_tool_calls(*([same] * executor.LOOP_REPEAT_LIMIT))
    fake_llm.plan_replies(GEMMA, GEMMA)
    events = _stream(client, agent["id"])
    typen = [e["type"] for e in events]
    assert "loop_detected" in typen
    assert "tool_call_as_text" in typen
    letztes = len(typen) - 1 - typen[::-1].index("tokens_discarded")
    danach = "".join(e.get("token", "") for e in events[letztes:] if e["type"] == "token")
    assert "tool_call" not in danach
    assert events[-1]["type"] == "done"
    assert events[-1]["answer"] == STEPS_USED_UP_ANSWERS["de"]
    assert events[-1]["finish_reason"] == "loop_detected"


def test_ein_ausgabe_schema_bleibt_beim_eigenen_reparaturweg(client):
    """Agents with an output schema keep their boundary path (V4): JSON request, schema repair."""
    setup_fake_model(client)
    setup_mcp_server(client)
    _set(client, "agent_iteration_extension", "0")
    agent = create_agent(
        client,
        "grenze-f",
        tools=[{"tool": ECHO}],
        max_iterations=1,
        output_schema={"type": "object", "properties": {"ok": {"type": "boolean"}}},
    )
    fake_llm.plan_tool_calls([(ECHO, {"text": "a"})])
    fake_llm.plan_replies('{"ok": true}')
    body = _run(client, agent["id"])
    assert body["output_valid"] is True
    assert _nachrichten("no tool can be called anymore") == []
