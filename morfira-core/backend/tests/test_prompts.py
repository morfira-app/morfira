"""Prompt template engine + named-template registry + variable catalog
(ADR-012)."""

from datetime import UTC, datetime

from app.prompts import render
from app.prompts.engine import TemplateContext, variable_catalog
from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

FIXED_NOW = datetime(2026, 6, 17, 9, 30, tzinfo=UTC)


def test_variable_substitution_and_unknown_left_as_is():
    ctx = TemplateContext(agent_name="Bot", now=FIXED_NOW)
    out = render("Ich bin {{agent_name}} am {{date}}. {{unknown}} bleibt.", ctx)
    assert "Ich bin Bot am 2026-06-17." in out
    assert "{{unknown}} bleibt." in out


def test_static_variables_take_precedence_over_builtin():
    ctx = TemplateContext(agent_name="Bot", variables={"agent_name": "Override"})
    assert render("{{agent_name}}", ctx) == "Override"


def test_named_template_includes_expand_and_nest():
    templates = {
        "greeting": "Hallo {{name}}",
        "outer": "{{> greeting}}! Willkommen.",
    }
    ctx = TemplateContext(variables={"name": "Welt"})
    assert render("{{> outer}}", ctx, templates) == "Hallo Welt! Willkommen."


def test_unknown_include_and_recursion_guard():
    assert render("{{> missing}}", TemplateContext(), {}) == "{{> missing}}"
    # Self-referential include must terminate (depth guard), not recurse forever.
    out = render("{{> loop}}", TemplateContext(), {"loop": "x {{> loop}}"})
    assert out.startswith("x ")


def test_variable_catalog_lists_builtins():
    names = {entry["name"] for entry in variable_catalog()}
    assert {"now", "date", "principal", "agent_name", "context"} <= names


def test_variables_endpoint(client):
    res = client.get("/api/v1/admin/prompt-templates/variables", headers=ADMIN_HEADERS)
    assert res.status_code == 200
    assert any(v["name"] == "date" for v in res.json())


def test_template_crud_and_preview(client):
    created = client.post(
        "/api/v1/admin/prompt-templates",
        headers=ADMIN_HEADERS,
        json={"name": "greeting", "body": "Hallo {{name}}", "description": "Gruß"},
    )
    assert created.status_code == 201, created.text

    dup = client.post(
        "/api/v1/admin/prompt-templates",
        headers=ADMIN_HEADERS,
        json={"name": "greeting", "body": "x"},
    )
    assert dup.status_code == 409

    preview = client.post(
        "/api/v1/admin/prompt-templates/preview",
        headers=ADMIN_HEADERS,
        json={"text": "{{> greeting}}!", "variables": {"name": "Welt"}},
    )
    assert preview.json()["rendered"] == "Hallo Welt!"

    template_id = created.json()["id"]
    client.put(
        f"/api/v1/admin/prompt-templates/{template_id}",
        headers=ADMIN_HEADERS,
        json={"body": "Hi {{name}}"},
    )
    preview2 = client.post(
        "/api/v1/admin/prompt-templates/preview",
        headers=ADMIN_HEADERS,
        json={"text": "{{> greeting}}", "variables": {"name": "X"}},
    )
    assert preview2.json()["rendered"] == "Hi X"

    assert (
        client.delete(
            f"/api/v1/admin/prompt-templates/{template_id}", headers=ADMIN_HEADERS
        ).status_code
        == 204
    )


def test_setup_renders_variables_and_includes_into_system_prompt(client):
    setup_fake_model(client)
    client.post(
        "/api/v1/admin/prompt-templates",
        headers=ADMIN_HEADERS,
        json={"name": "signature", "body": "Du bist der Assistent von {{org}}."},
    )
    create_setup(
        client,
        "tmpl-setup",
        mode="passthrough",
        variables={"org": "ACME"},
        prompts=[
            {"type": "system", "content": "{{> signature}} Antworte knapp.", "order_index": 0}
        ],
    )
    client.post("/api/v1/x/tmpl-setup", headers=API_HEADERS, json={"question": "hi"})
    assert "Du bist der Assistent von ACME." in fake_llm.received["system"]
