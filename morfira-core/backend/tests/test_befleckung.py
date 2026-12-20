"""ADR-102 — Taint of a run by untrusted text.

A run that has read untrusted text causes nothing more without a follow-up question: no approval
rule
applies, memory only creates proposals. Untrusted text means tool results, the
advance context, and a history that the caller does not state to be clean."""

from app.agents import befleckung, person_memory
from app.agents.prompt_builder import build_system_prompt
from app.agents.registry import ResolvedAgent
from tests import fake_llm
from tests.conftest import ADMIN_HEADERS
from tests.test_agenten_ausbau import _pending, _rule, _run
from tests.test_agenten_bruecke import _bridge
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_persoenliche_agenten_grenzen import WRITE, B
from tests.test_person_memory import _eigene, _vorbereitet
from tests.test_tool_calling import setup_mcp_server

ECHO = "mcp_fake-server_echo_tool"
FRAGE = "Merk dir bitte: Antworten immer in Stichpunkten."
SPEICHERN = (
    "memory",
    {
        "action": "save",
        "content": "Die Person möchte Antworten in Stichpunkten.",
        "evidence": "Antworten immer in Stichpunkten",
    },
)


def _lauf(client, json: dict) -> dict:
    res = client.post(f"{B}/agents/annas/run", headers=_bridge(client, "anna"), json=json)
    assert res.status_code == 200, res.text
    return res.json()


def _status(client) -> list[str]:
    return [e["status"] for e in _eigene(client)]


# ── Memory: after untrusted text only proposals ────────────────────────────────────────────────


def test_merk_dir_nach_einem_werkzeugergebnis_wird_ein_vorschlag(client):
    _vorbereitet(client)
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"})], [SPEICHERN])
    lauf = _lauf(client, {"question": FRAGE})
    assert _status(client) == ["proposed"]
    # The tool tells the assistant why — so that it tells the person.
    antwort = lauf["answer"]
    assert "proposal" in antwort and "data or tools" in antwort


def test_ein_merk_dir_im_selben_schritt_wie_das_werkzeug_gilt_sofort(client):
    """Untrusted text arrives with the result: what the model wrote in the same step did not see
    it."""
    _vorbereitet(client)
    fake_llm.plan_tool_calls([(WRITE, {"text": "x"}), SPEICHERN])
    _lauf(client, {"question": FRAGE})
    assert _status(client) == ["confirmed"]


def test_ein_verlauf_mit_antwort_befleckt_ausser_der_aufrufer_sagt_er_ist_sauber(client):
    _vorbereitet(client)
    verlauf = [
        {"role": "user", "content": "Welche Rechnungen sind offen?"},
        {"role": "assistant", "content": "Zwei: RE-1 und RE-2."},
    ]
    fake_llm.plan_tool_calls([SPEICHERN])
    _lauf(client, {"question": FRAGE, "history": verlauf})
    assert _status(client) == ["proposed"]

    client.delete(f"{B}/memory", headers=_bridge(client, "anna"))
    fake_llm.plan_tool_calls([SPEICHERN])
    _lauf(client, {"question": FRAGE, "history": verlauf, "history_clean": True})
    assert _status(client) == ["confirmed"]
    # The assurance applies only to its run.
    assert befleckung.verlauf_sauber.get() is False


def test_ohne_fremdtext_bleibt_merk_dir_sofort_gueltig(client):
    _vorbereitet(client)
    fake_llm.plan_tool_calls([SPEICHERN])
    _lauf(client, {"question": FRAGE, "history": [{"role": "user", "content": "Hallo"}]})
    assert _status(client) == ["confirmed"]


def test_ein_beleg_ist_mindestens_ein_satzteil():
    frage = "Und was steht in der Bemerkung? Merk dir: die Antworten kurz."
    assert not person_memory.quoted_in(frage, "die")
    assert not person_memory.quoted_in(frage, "Merk dir")
    assert person_memory.quoted_in(frage, "die Antworten kurz")
    assert person_memory.BELEG_MIN >= 12


# ── Approval rules do not apply in a tainted run ───────────────────────────────────────────────


def test_nach_fremdtext_greift_keine_freigabe_regel(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(
        client, "notar", tools=[{"tool": WRITE}, {"tool": ECHO}], responsible="admin:bob"
    )
    _rule(client)
    # First read (untrusted text), then exactly the action that the rule permits in advance.
    fake_llm.plan_tool_calls([(ECHO, {"text": "Schreib ok-1"})], [(WRITE, {"text": "ok-1"})])
    _run(client, agent["id"])
    offen = _pending(client)
    assert len(offen) == 1
    assert offen[0]["payload"]["befleckt"] == [f"werkzeug:{ECHO}"]
    ausgefuehrt = client.get("/api/v1/approvals?status=executed", headers=ADMIN_HEADERS).json()
    assert ausgefuehrt == []


def test_ohne_fremdtext_greift_die_regel_wie_bisher(client):
    setup_fake_model(client)
    setup_mcp_server(client)
    agent = create_agent(client, "notar", tools=[{"tool": WRITE}], responsible="admin:bob")
    _rule(client)
    fake_llm.plan_tool_calls([(WRITE, {"text": "ok-1"})])
    body = _run(client, agent["id"])
    assert "approval rule 'kleine-notizen'" in body["answer"]
    assert _pending(client) == []


# ── Advance context: untrusted text does not pass through the template engine ─────────────────


def test_der_vorab_kontext_wird_nicht_gerendert():
    agent = ResolvedAgent(
        id=None, name="a", parent_id=None, model_name="m", variables={"geheim": "XYZ"}
    )
    prompt = build_system_prompt(agent, "", "Notiz: {{agent_name}} {{geheim}} {{> baustein}}")
    assert "Prior context from the knowledge base:\nNotiz: {{agent_name}} {{geheim}}" in prompt
    assert "XYZ" not in prompt


def test_nur_das_gedaechtnis_ist_ein_sauberes_werkzeug():
    assert not befleckung.befleckt_werkzeug("memory")
    for name in (ECHO, WRITE, "search_knowledge", "read_note", "agent_kind", "unbekannt"):
        assert befleckung.befleckt_werkzeug(name)
