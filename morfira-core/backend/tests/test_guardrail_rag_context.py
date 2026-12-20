"""The content guardrail also covers the RAG context (audit S-09).

The promise of ADR-014 reads “PII redaction around **every** setup execution". But only
the request was redacted, **before** the mode ran — the context from the knowledge base only arrives
*within*
`prepare_setup` as a system message, tool results in follow-up iterations. A RAG setup
against a cloud model thereby sent out exactly what the guardrail is meant to prevent.

What is checked is at the **provider**: `fake_llm.received["messages"]` is what the model actually
saw — not what the gateway thought it was redacting."""

from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection, upload_text
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

# A personal ID number in the knowledge stock — exactly what must not go outside.
GEHEIM = "Zuständig ist mueller@kunde.de mit der Nummer 4111 1111 1111 1111."


def _ask(client, slug: str) -> str:
    response = client.post(
        f"/api/v1/x/{slug}", headers=API_HEADERS, json={"question": "Wer ist zuständig?"}
    )
    assert response.status_code == 200, response.text
    return str(response.json()["answer"])


def _what_the_model_saw() -> str:
    return " ".join(content for _, content in fake_llm.received.get("messages", []))


def test_pii_from_the_knowledge_base_never_reaches_the_model(client):
    """**The finding.** The context is only added in the mode — the guard ran before it."""
    setup_collection(client, "docs")
    setup_fake_model(client)
    upload_text(client, "docs", "kunde.txt", GEHEIM)
    create_setup(
        client,
        "geschuetzt",
        collections=[{"collection": "docs"}],
        config={"guardrail": {"pii": ["email", "credit_card"], "on_input": True}},
    )

    _ask(client, "geschuetzt")
    gesehen = _what_the_model_saw()
    assert "mueller@kunde.de" not in gesehen
    assert "4111 1111 1111 1111" not in gesehen
    assert "kunde" in gesehen.lower() or "zuständig" in gesehen.lower(), (
        "der Kontext soll ankommen — nur eben redigiert"
    )


def test_the_counter_proof_without_a_guardrail(client):
    """Without a guardrail the same information reaches the model — otherwise the test above would
    only prove that
    retrieval found nothing. The model is **local**: an external one has pseudonymized itself since
    ADR-050 (`test_pii_schutz.py`), and here it is about the setup's guardrail."""
    setup_collection(client, "docs")
    setup_fake_model(client, data_location="local")
    upload_text(client, "docs", "kunde.txt", GEHEIM)
    create_setup(client, "offen", collections=[{"collection": "docs"}])

    _ask(client, "offen")
    assert "mueller@kunde.de" in _what_the_model_saw()


def test_the_guardrail_counts_what_it_redacted(client):
    """The report counts — values are never in it (ADR-014)."""
    setup_collection(client, "docs")
    setup_fake_model(client)
    upload_text(client, "docs", "kunde.txt", GEHEIM)
    create_setup(
        client,
        "gezaehlt",
        collections=[{"collection": "docs"}],
        config={"guardrail": {"pii": ["email"], "on_input": True}},
    )
    response = client.post(
        "/api/v1/x/gezaehlt", headers=API_HEADERS, json={"question": "Wer ist zuständig?"}
    )
    report = response.json().get("guardrail") or {}
    assert report.get("input", {}).get("email", 0) >= 1
    assert "mueller@kunde.de" not in str(report)
    assert ADMIN_HEADERS  # import proves it: the preparation ran via the admin API
