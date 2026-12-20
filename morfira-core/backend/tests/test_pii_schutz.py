"""PII protection on the model call (ADR-050).

What is checked is at the **provider**: `fake_llm.received` is what the model actually saw —
not what the factory meant to protect. And on the **answer**: what the caller gets (text,
stream, tool arguments) carries the real values.

The test model has no `api_base`, so it is **external** out of the box — just like the model of the
Knowledge setups on the instance (`gpt-4o-mini` without an address → OpenAI).
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

import tests.fake_llm as fake_llm
from app.core.errors import ApiError
from app.gateway.pii_schutz import (
    MESS_GRENZE,
    PLATZHALTER_HINWEIS,
    PiiRueckhalter,
    PiiZuordnung,
    effective_file_action,
    effective_pii_action,
    pii_lauf,
    schuetze_aufruf,
    zurueckuebersetzen,
)
from app.llm.datenort import default_data_location, effective_data_location, location_of_address
from app.pluginkernel.contracts import ChatMessage, CompletionResult, ModelConfig, ToolCall
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_knowledge_api import setup_collection, upload_text
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

SUITE_ROOT = Path(__file__).resolve().parents[3]
DATENORT = json.loads((SUITE_ROOT / "shared" / "pii" / "datenort-testfaelle.json").read_text())

MAIL = "erika.mustermann@example.com"
IBAN = "DE89 3704 0044 0532 0130 00"
CHAT_URL = "/v1/chat/completions"
MODELS = "/api/v1/admin/models"


def _modell(**kw) -> ModelConfig:
    return ModelConfig(
        name=kw.pop("name", "m"), provider="fake", litellm_model=kw.pop("litellm_model", "x"), **kw
    )


def _gesehen() -> str:
    return json.dumps(fake_llm.received.get("messages", []), ensure_ascii=False)


# --- Classification: the same rule as Apps, against the same file ------------------------------


@pytest.mark.parametrize("adresse", DATENORT["local"])
def test_lokale_adressen_aus_der_gemeinsamen_datei(adresse):
    assert location_of_address(adresse) == "local"


@pytest.mark.parametrize("adresse", DATENORT["external"])
def test_externe_adressen_aus_der_gemeinsamen_datei(adresse):
    assert location_of_address(adresse) == "external"


def test_ohne_adresse_spricht_litellm_den_anbieter_also_extern():
    """The finding of the measurement week: `gpt-4o-mini` without `api_base` goes to OpenAI."""
    assert default_data_location(None, "gpt-4o-mini") == "external"
    assert default_data_location("", "anthropic/claude-sonnet-5") == "external"


def test_ollama_ohne_adresse_ist_lokal():
    assert default_data_location(None, "ollama/llama3") == "local"
    assert default_data_location(None, "ollama_chat/qwen") == "local"


def test_die_festlegung_des_admins_gewinnt():
    assert effective_data_location("local", None, "gpt-4o-mini") == "local"
    assert effective_data_location("external", "http://ollama:11434", "ollama/x") == "external"
    # An unknown value (e.g. from an import) falls back to the default.
    assert effective_data_location("woanders", None, "gpt-4o-mini") == "external"


def test_die_aktion_lokal_immer_aus_extern_vorgabe_pseudonymisieren():
    assert effective_pii_action("local", "block") == "off"
    assert effective_pii_action("external", None) == "pseudonymize"
    assert effective_pii_action("external", "redact") == "redact"
    assert effective_pii_action("external", "quatsch") == "pseudonymize"


# --- Zuordnung -------------------------------------------------------------------------------


def test_derselbe_wert_bekommt_denselben_platzhalter():
    z = PiiZuordnung()
    assert z.platzhalter("email", MAIL) == "⟦EMAIL_1⟧"
    assert z.platzhalter("email", "b@example.com") == "⟦EMAIL_2⟧"
    assert z.platzhalter("email", MAIL) == "⟦EMAIL_1⟧"
    assert z.platzhalter("credit_card", "4111 1111 1111 1111") == "⟦CREDIT_CARD_1⟧"


def test_eine_fremde_nummer_wird_nicht_vergeben():
    """If Morfira has already set `⟦EMAIL_1⟧`, the value here gets the 2 — and `⟦EMAIL_1⟧`
    in the answer stays what it was."""
    z = PiiZuordnung()
    z.fremd("⟦EMAIL_1⟧")
    assert z.platzhalter("email", MAIL) == "⟦EMAIL_2⟧"
    assert zurueckuebersetzen("⟦EMAIL_1⟧ und ⟦EMAIL_2⟧", z) == f"⟦EMAIL_1⟧ und {MAIL}"


# --- Hinaus: was das Modell sieht --------------------------------------------------------------


def test_pseudonymisiert_text_werkzeug_ergebnisse_und_argumente():
    modell = _modell()
    nachrichten = [
        ChatMessage(role="system", content="Du hilfst."),
        ChatMessage(role="system", content=f"Kontext: Zahlung auf {IBAN}"),
        ChatMessage(role="user", content=f"Schreib an {MAIL}"),
        ChatMessage(
            role="assistant",
            content="",
            tool_calls=(ToolCall(id="c1", name="mail", arguments={"to": [MAIL], "n": 3}),),
        ),
        ChatMessage(role="tool", content=json.dumps({"sent_to": MAIL}), tool_call_id="c1"),
    ]
    schutz = schuetze_aufruf(modell, nachrichten)
    hinaus = json.dumps(
        [(m.content, [c.arguments for c in m.tool_calls]) for m in schutz.messages],
        ensure_ascii=False,
    )
    assert MAIL not in hinaus
    assert IBAN not in hinaus
    assert "⟦EMAIL_1⟧" in hinaus and "⟦IBAN_1⟧" in hinaus
    assert schutz.counts == {"email": 3, "iban": 1}
    # The note is its own system message **after** the existing ones: what comes before it
    # stays word for word the same (prefix cache).
    assert [m.role for m in schutz.messages[:3]] == ["system", "system", "system"]
    assert schutz.messages[2].content == PLATZHALTER_HINWEIS
    assert schutz.messages[0] == nachrichten[0]
    # Zahlen in Argumenten bleiben Zahlen.
    assert schutz.messages[4].tool_calls[0].arguments["n"] == 3


def test_eine_nummer_hinter_einem_json_zeilenumbruch_wird_erkannt():
    """In embedded JSON there is `\\n` before the number — without the equally long view the `n`
    would be
    a word character and the number invisible."""
    schutz = schuetze_aufruf(_modell(), [ChatMessage(role="tool", content='"a\\n0171 1234567"')])
    assert "0171 1234567" not in str(schutz.messages[0].content)
    assert schutz.counts == {"phone": 1}


def test_bilder_bleiben_unveraendert_und_werden_gezaehlt():
    bild = {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}
    schutz = schuetze_aufruf(
        _modell(file_action="allow"),
        [ChatMessage(role="user", content=[{"type": "text", "text": f"an {MAIL}"}, bild])],
    )
    blocks = schutz.messages[-1].content
    assert isinstance(blocks, list)
    assert blocks[1] == bild
    assert MAIL not in blocks[0]["text"]


BILD = {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}


def _mit_bild(text: str = "Was steht drauf?") -> list[ChatMessage]:
    return [ChatMessage(role="user", content=[{"type": "text", "text": text}, BILD])]


def test_ein_bild_geht_ab_werk_nicht_an_ein_externes_modell():
    """**ADR-051.** A text filter cannot read a scan."""
    for modell in (_modell(), _modell(pii_action="off"), _modell(pii_action="measure")):
        with pytest.raises(ApiError) as fehler:
            schuetze_aufruf(modell, _mit_bild())
        assert (fehler.value.status_code, fehler.value.code) == (422, "FILES_BLOCKED")


def test_freigegeben_geht_das_bild_und_der_text_bleibt_geschuetzt():
    schutz = schuetze_aufruf(_modell(file_action="allow"), _mit_bild(f"an {MAIL}"))
    blocks = schutz.messages[-1].content
    assert isinstance(blocks, list)
    assert blocks[1] == BILD
    assert blocks[0]["text"] == "an ⟦EMAIL_1⟧"


def test_lokal_geht_das_bild_immer():
    nachrichten = _mit_bild()
    lokal = _modell(api_base="http://ollama:11434", file_action="block")
    assert schuetze_aufruf(lokal, nachrichten).messages is nachrichten


def test_die_dateiregel():
    assert effective_file_action("external", None) == "block"
    assert effective_file_action("external", "allow") == "allow"
    assert effective_file_action("external", "egal") == "block"
    assert effective_file_action("local", "block") == "allow"


def test_ohne_treffer_kein_hinweis():
    nachrichten = [ChatMessage(role="user", content="Wie spät ist es?")]
    schutz = schuetze_aufruf(_modell(), nachrichten)
    assert [m.content for m in schutz.messages] == ["Wie spät ist es?"]


def test_lokales_modell_bleibt_unberuehrt():
    nachrichten = [ChatMessage(role="user", content=f"an {MAIL}")]
    schutz = schuetze_aufruf(_modell(api_base="http://ollama:11434"), nachrichten)
    assert schutz.aktion == "off"
    assert schutz.messages is nachrichten


def test_schwaerzen_ohne_rueckuebersetzung():
    schutz = schuetze_aufruf(
        _modell(pii_action="redact"), [ChatMessage(role="user", content=f"an {MAIL}")]
    )
    assert schutz.messages[-1].content == "an [REDACTED:email]"
    antwort = CompletionResult(content="ok [REDACTED:email]")
    assert schutz.zurueck(antwort) is antwort


def test_sperren_laesst_nichts_hinaus():
    with pytest.raises(ApiError) as fehler:
        schuetze_aufruf(_modell(pii_action="block"), [ChatMessage(role="user", content=MAIL)])
    assert (fehler.value.status_code, fehler.value.code) == (422, "PII_BLOCKED")
    assert MAIL not in fehler.value.message
    ohne = [ChatMessage(role="user", content="nichts Persönliches")]
    assert schuetze_aufruf(_modell(pii_action="block"), ohne).messages == ohne


def test_messen_veraendert_nichts():
    nachrichten = [ChatMessage(role="user", content=f"an {MAIL}")]
    schutz = schuetze_aufruf(_modell(pii_action="measure"), nachrichten)
    assert schutz.messages is nachrichten
    assert schutz.counts == {"email": 1}


def test_zu_grosser_inhalt_geht_nicht_ungeprueft_hinaus():
    gross = [ChatMessage(role="user", content="x" * (MESS_GRENZE + 1))]
    with pytest.raises(ApiError) as fehler:
        schuetze_aufruf(_modell(), gross)
    assert (fehler.value.status_code, fehler.value.code) == (413, "PII_FAILED")
    # Only measuring lets it pass.
    assert schuetze_aufruf(_modell(pii_action="measure"), gross).messages is gross


def test_eine_gescheiterte_erkennung_ist_laut(monkeypatch):
    def kaputt(*_a, **_k):
        raise RuntimeError("Parser zitiert den Inhalt: " + MAIL)

    monkeypatch.setattr("app.gateway.pii_schutz.detect", kaputt)
    with pytest.raises(ApiError) as fehler:
        schuetze_aufruf(_modell(), [ChatMessage(role="user", content="egal")])
    assert fehler.value.code == "PII_FAILED"
    assert MAIL not in fehler.value.message


def test_ein_fremder_platzhalter_im_inhalt_bleibt_er_selbst():
    """If `⟦EMAIL_1⟧` is already in the content (e.g. set by Morfira), the new value gets the
    2, and the model may quote the foreign expression without the answer being discarded."""
    schutz = schuetze_aufruf(_modell(), [ChatMessage(role="user", content=f"⟦EMAIL_1⟧ und {MAIL}")])
    assert schutz.messages[-1].content == "⟦EMAIL_1⟧ und ⟦EMAIL_2⟧"
    zurueck = schutz.zurueck(CompletionResult(content="⟦EMAIL_1⟧, ⟦EMAIL_2⟧"))
    assert zurueck.content == f"⟦EMAIL_1⟧, {MAIL}"


# --- Back: what the caller gets ----------------------------------------------------------------


def test_antwort_und_werkzeug_argumente_kommen_mit_echten_werten_zurueck():
    schutz = schuetze_aufruf(_modell(), [ChatMessage(role="user", content=f"an {MAIL}")])
    antwort = CompletionResult(
        content="Ich schreibe an ⟦EMAIL_1⟧.",
        tool_calls=[ToolCall(id="c", name="mail", arguments={"to": ["⟦EMAIL_1⟧"], "x": 1})],
    )
    zurueck = schutz.zurueck(antwort)
    assert zurueck.content == f"Ich schreibe an {MAIL}."
    assert zurueck.tool_calls[0].arguments == {"to": [MAIL], "x": 1}


def test_ein_unbekannter_platzhalter_macht_die_antwort_unbrauchbar():
    """An invented placeholder must never end up as a value in a tool call."""
    schutz = schuetze_aufruf(_modell(), [ChatMessage(role="user", content=f"an {MAIL}")])
    for antwort in (
        CompletionResult(content="an ⟦EMAIL_7⟧"),
        CompletionResult(
            content="", tool_calls=[ToolCall(id="c", name="t", arguments={"a": "⟦IBAN_1⟧"})]
        ),
    ):
        with pytest.raises(ApiError) as fehler:
            schutz.zurueck(antwort)
        assert (fehler.value.status_code, fehler.value.code) == (502, "PII_UNRESOLVED")


def test_ein_lauf_teilt_seine_zuordnung_ueber_mehrere_aufrufe():
    """The tool loop sends its history anew with every step, the council asks several
    roles: the same value keeps its placeholder within the run, and the second call can translate a
    placeholder of the first back."""
    with pii_lauf():
        erster = schuetze_aufruf(_modell(), [ChatMessage(role="user", content=f"a {MAIL}")])
        zweiter = schuetze_aufruf(_modell(), [ChatMessage(role="user", content=f"b {IBAN} {MAIL}")])
    assert erster.messages[-1].content == "a ⟦EMAIL_1⟧"
    assert zweiter.messages[-1].content == "b ⟦IBAN_1⟧ ⟦EMAIL_1⟧"
    assert zweiter.zurueck(CompletionResult(content="⟦EMAIL_1⟧")).content == MAIL


def test_der_strom_haelt_zerteilte_platzhalter_zurueck():
    z = PiiZuordnung()
    z.platzhalter("email", MAIL)
    halter = PiiRueckhalter(z)
    text = "Bitte an ⟦EMAIL_1⟧ schreiben."
    aus = "".join(halter.delta(ch) for ch in text) + halter.ende()
    assert aus == f"Bitte an {MAIL} schreiben."


def test_eine_offene_klammer_ohne_ende_geht_nach_der_grenze_weiter():
    halter = PiiRueckhalter(PiiZuordnung())
    text = "Pfeil ⟦ " + "x" * 40
    aus = "".join(halter.delta(ch) for ch in text) + halter.ende()
    assert aus == text


# --- End to end: gateway, stream, agent with tool -----------------------------------------------


def test_das_modell_sieht_platzhalter_der_aufrufer_echte_werte(client):
    setup_fake_model(client)
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": f"an {MAIL}"}]},
    )
    assert response.status_code == 200, response.text
    assert MAIL not in _gesehen()
    assert "⟦EMAIL_1⟧" in _gesehen()
    assert response.json()["choices"][0]["message"]["content"] == f"echo: an {MAIL}"


def test_gegenprobe_ein_lokales_modell_sieht_den_wert(client):
    setup_fake_model(client, data_location="local")
    client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": f"an {MAIL}"}]},
    )
    assert MAIL in _gesehen()


def test_der_strom_kommt_stueckweise_und_mit_echten_werten(client):
    setup_fake_model(client)
    fake_llm.stream_piece_size = 3
    teile: list[str] = []
    with client.stream(
        "POST",
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": f"an {MAIL}"}],
            "stream": True,
        },
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: {"):
                for choice in json.loads(line[6:]).get("choices", []):
                    teile.append(choice.get("delta", {}).get("content") or "")
    assert "".join(teile) == f"echo: an {MAIL}"
    assert MAIL not in _gesehen()


def test_eine_sperre_im_strom_nennt_ihren_grund(client):
    setup_fake_model(client, pii_action="block")
    with client.stream(
        "POST",
        CHAT_URL,
        headers=API_HEADERS,
        json={
            "model": "test-model",
            "messages": [{"role": "user", "content": f"an {MAIL}"}],
            "stream": True,
        },
    ) as response:
        text = "".join(response.iter_lines())
    assert "PII_BLOCKED" in text
    assert "messages" not in fake_llm.received, "der Anbieter darf nichts bekommen"


def test_das_setup_meldet_die_zaehler(client):
    """The report of the run travels with the answer — counters, never values."""
    setup_fake_model(client)
    create_setup(client, "frage", mode="passthrough")
    response = client.post("/api/v1/x/frage", headers=API_HEADERS, json={"question": f"an {MAIL}"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["guardrail"]["pii"] == {"pseudonymize": {"email": 1}}
    assert MAIL not in json.dumps(body["guardrail"])
    assert MAIL in body["answer"]


def test_der_wissens_weg_schickt_die_notizen_nur_als_platzhalter(client):
    """**The finding of the measurement week.** A RAG setup without a guardrail on a model without
    an address —
    that is how `wissen-fragen` and `rat-der-stimmen` ran. The pieces from the knowledge base only
    come about
    in `prepare_setup`; they are protected at the factory."""
    setup_collection(client, "docs")
    setup_fake_model(client)
    upload_text(client, "docs", "kunde.txt", f"Zuständig ist {MAIL}, Konto {IBAN}.")
    create_setup(client, "wissen", collections=[{"collection": "docs"}])
    response = client.post(
        "/api/v1/x/wissen", headers=API_HEADERS, json={"question": "Wer ist zuständig?"}
    )
    assert response.status_code == 200, response.text
    gesehen = _gesehen()
    assert "Zuständig ist ⟦EMAIL_1⟧" in gesehen, "der Kontext soll ankommen — nur ohne Werte"
    assert MAIL not in gesehen and IBAN not in gesehen
    assert response.json()["guardrail"]["pii"] == {"pseudonymize": {"email": 1, "iban": 1}}


def test_das_gateway_weist_ein_bild_an_ein_externes_modell_ab(client):
    setup_fake_model(client)
    response = client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": [BILD]}]},
    )
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "FILES_BLOCKED"
    assert "messages" not in fake_llm.received, "der Anbieter darf nichts bekommen"


def _setup_strom(client, slug: str) -> list[dict]:
    events: list[dict] = []
    with client.stream(
        "POST",
        f"/api/v1/x/{slug}",
        headers=API_HEADERS,
        json={"question": f"an {MAIL}", "stream": True},
    ) as response:
        for line in response.iter_lines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
    return events


def test_der_setup_strom_bringt_echte_werte_und_den_bericht(client):
    setup_fake_model(client)
    create_setup(client, "strom", mode="passthrough")
    fake_llm.stream_piece_size = 2
    events = _setup_strom(client, "strom")
    text = "".join(e["token"] for e in events if e["type"] == "token")
    assert text == f"echo: an {MAIL}"
    assert MAIL not in _gesehen()
    assert events[-1]["type"] == "done"
    assert events[-1]["guardrail"]["pii"] == {"pseudonymize": {"email": 1}}


def test_eine_sperre_im_setup_strom_nennt_ihren_grund(client):
    """Before, every rejection in the stream surfaced as `LLM_ERROR` — "blocked" would not be
    recognizable."""
    setup_fake_model(client, pii_action="block")
    create_setup(client, "gesperrt", mode="passthrough")
    events = _setup_strom(client, "gesperrt")
    fehler = [e for e in events if e["type"] == "error"]
    assert [e["code"] for e in fehler] == ["PII_BLOCKED"]
    assert "messages" not in fake_llm.received, "der Anbieter darf nichts bekommen"


def test_das_werkzeug_bekommt_den_echten_wert(client):
    """**The core of L4.** The model calls the tool with the placeholder — what is stored is the
    value, never `⟦EMAIL_1⟧`."""
    setup_fake_model(client)
    agent = create_agent(client, "merker")
    create_setup(client, "memo", mode="agent", model=None, root_agent="merker")
    fake_llm.plan_tool_calls([("memory", {"action": "save", "content": "Kontakt ⟦EMAIL_1⟧"})])
    client.post("/api/v1/x/memo", headers=ADMIN_HEADERS, json={"question": f"merk dir {MAIL}"})
    eintraege = client.get(f"/api/v1/admin/agents/{agent['id']}/memory", headers=ADMIN_HEADERS)
    inhalte = [e["content"] for e in eintraege.json()]
    assert inhalte == [f"Kontakt {MAIL}"]
    assert MAIL not in _gesehen()


def test_ein_erfundener_platzhalter_wird_nicht_ausgefuehrt(client):
    setup_fake_model(client)
    agent = create_agent(client, "merker")
    create_setup(client, "memo", mode="agent", model=None, root_agent="merker")
    fake_llm.plan_tool_calls([("memory", {"action": "save", "content": "Kontakt ⟦EMAIL_9⟧"})])
    response = client.post(
        "/api/v1/x/memo", headers=ADMIN_HEADERS, json={"question": f"merk dir {MAIL}"}
    )
    assert response.status_code == 502
    assert response.json()["code"] == "PII_UNRESOLVED"
    eintraege = client.get(f"/api/v1/admin/agents/{agent['id']}/memory", headers=ADMIN_HEADERS)
    assert eintraege.json() == []


# --- Verwaltung --------------------------------------------------------------------------------


def test_die_verwaltung_zeigt_festlegung_und_wirkung(client):
    setup_fake_model(client)
    modell = client.get(MODELS, headers=ADMIN_HEADERS).json()[0]
    assert (modell["data_location"], modell["pii_action"]) == (None, None)
    assert modell["effective_data_location"] == "external"
    assert modell["effective_pii_action"] == "pseudonymize"
    assert (modell["file_action"], modell["effective_file_action"]) == (None, "block")

    geaendert = client.put(
        f"{MODELS}/{modell['id']}", headers=ADMIN_HEADERS, json={"pii_action": "block"}
    ).json()
    assert geaendert["effective_pii_action"] == "block"

    # An empty form field means "default".
    zurueck = client.put(
        f"{MODELS}/{modell['id']}",
        headers=ADMIN_HEADERS,
        json={"pii_action": "", "data_location": "local"},
    ).json()
    assert zurueck["pii_action"] is None
    assert (zurueck["effective_data_location"], zurueck["effective_pii_action"]) == ("local", "off")
    assert zurueck["effective_file_action"] == "allow"

    extern = client.put(
        f"{MODELS}/{modell['id']}",
        headers=ADMIN_HEADERS,
        json={"data_location": "", "file_action": "allow"},
    ).json()
    assert (extern["file_action"], extern["effective_file_action"]) == ("allow", "allow")
    assert extern["effective_data_location"] == "external"


def test_unbekannte_werte_nimmt_die_verwaltung_nicht_an(client):
    setup_fake_model(client)
    modell = client.get(MODELS, headers=ADMIN_HEADERS).json()[0]
    for feld, wert in (
        ("pii_action", "verstecken"),
        ("data_location", "woanders"),
        ("file_action", "manchmal"),
    ):
        response = client.put(f"{MODELS}/{modell['id']}", headers=ADMIN_HEADERS, json={feld: wert})
        assert response.status_code == 422, (feld, response.text)


def test_die_aenderung_wirkt_ohne_neustart(client):
    """The model registry caches; saving must empty it, otherwise the old action would apply."""
    modell = setup_fake_model(client)
    client.put(f"{MODELS}/{modell['id']}", headers=ADMIN_HEADERS, json={"data_location": "local"})
    client.post(
        CHAT_URL,
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": f"an {MAIL}"}]},
    )
    assert MAIL in _gesehen()
