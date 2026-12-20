"""Switching off a model's thinking (ADR-099): `capabilities["thinking_off"]` says **how**
its service switches it off; the LiteLLM provider sends exactly that in the request body. Without a
value
nothing goes along — a service that does not know the field must not fail on it."""

from types import SimpleNamespace
from typing import Any

import litellm_provider
import pytest

from app.pluginkernel.contracts import THINKING_OFF_MODES
from tests.conftest import ADMIN_HEADERS

MODELS_URL = "/api/v1/admin/models"


def _kwargs(capabilities: Any) -> dict[str, Any]:
    request = SimpleNamespace(
        model=SimpleNamespace(
            litellm_model="openai/gemma-lokal",
            api_key=None,
            api_base="http://ki.lan/v1",
            capabilities=capabilities,
        ),
        messages=[],
        timeout_s=10,
        retries=0,
        tools=[],
        temperature=None,
        max_tokens=None,
    )
    return litellm_provider._call_kwargs(request)  # type: ignore[arg-type]


def test_reasoning_effort_geht_als_none_in_den_anfragekoerper() -> None:
    assert _kwargs({"thinking_off": "reasoning_effort"})["extra_body"] == {
        "reasoning_effort": "none"
    }


def test_enable_thinking_geht_ueber_die_vorlagen_argumente() -> None:
    assert _kwargs({"thinking_off": "enable_thinking"})["extra_body"] == {
        "chat_template_kwargs": {"enable_thinking": False}
    }


@pytest.mark.parametrize("capabilities", [{}, None, {"vision": True}, {"thinking_off": None}])
def test_ohne_angabe_geht_nichts_mit(capabilities: Any) -> None:
    assert "extra_body" not in _kwargs(capabilities)


@pytest.mark.parametrize("wert", ["aus", "none", True, 0, {"reasoning_effort": "none"}])
def test_ein_unbekannter_wert_geht_nicht_mit(wert: Any) -> None:
    # The administration rejects it; if it is in the database anyway, the provider sends nothing
    # invented to the service.
    assert "extra_body" not in _kwargs({"thinking_off": wert})


def test_der_anbieter_kennt_jeden_weg_des_vertrags() -> None:
    # A route that the contract names and the provider does not implement would be a setting that
    # silently does nothing.
    assert set(litellm_provider._THINKING_OFF) == set(THINKING_OFF_MODES)


def test_ein_modell_ohne_das_feld_capabilities_scheitert_nicht() -> None:
    request = SimpleNamespace(
        model=SimpleNamespace(litellm_model="openai/gpt-4o-mini", api_key=None, api_base=None),
        messages=[],
        timeout_s=10,
        retries=0,
        tools=[],
        temperature=None,
        max_tokens=None,
    )
    assert "extra_body" not in litellm_provider._call_kwargs(request)  # type: ignore[arg-type]


# ── The administration accepts only known routes ─────────────────────────────────────────────


def _modell(name: str, capabilities: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": name,
        "litellm_model": "openai/gemma-lokal",
        "api_base": "http://ki.lan/v1",
        "capabilities": capabilities,
    }


@pytest.mark.parametrize("weg", THINKING_OFF_MODES)
def test_anlegen_mit_bekanntem_weg(client: Any, weg: str) -> None:
    response = client.post(
        MODELS_URL, headers=ADMIN_HEADERS, json=_modell(f"lokal-{weg}", {"thinking_off": weg})
    )
    assert response.status_code == 201
    assert response.json()["capabilities"] == {"thinking_off": weg}


def test_anlegen_mit_tippfehler_wird_abgewiesen(client: Any) -> None:
    response = client.post(
        MODELS_URL, headers=ADMIN_HEADERS, json=_modell("lokal", {"thinking_off": "reasoning"})
    )
    assert response.status_code == 422
    assert response.json()["code"] == "INVALID_CAPABILITY"
    assert client.get(MODELS_URL, headers=ADMIN_HEADERS).json() == []


def test_aendern_mit_tippfehler_laesst_das_modell_wie_es_war(client: Any) -> None:
    created = client.post(
        MODELS_URL,
        headers=ADMIN_HEADERS,
        json=_modell("lokal", {"thinking_off": "reasoning_effort"}),
    ).json()
    response = client.put(
        f"{MODELS_URL}/{created['id']}",
        headers=ADMIN_HEADERS,
        json={"capabilities": {"thinking_off": "ja"}},
    )
    assert response.status_code == 422
    (row,) = client.get(MODELS_URL, headers=ADMIN_HEADERS).json()
    assert row["capabilities"] == {"thinking_off": "reasoning_effort"}


def test_andere_faehigkeiten_bleiben_frei(client: Any) -> None:
    response = client.post(
        MODELS_URL, headers=ADMIN_HEADERS, json=_modell("lokal", {"vision": True, "x": [1]})
    )
    assert response.status_code == 201
