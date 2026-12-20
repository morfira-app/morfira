"""The privacy situation in the status for Morfira (ADR-052).

Apps classifies Core as local; whether Core passes data on is stated here: per model its
classification and protection, per
setup the models called. Settings only — never a key, never an address.
"""

from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

STATUS = "/v1/morfira/setup-status"


def _lage(client) -> dict:
    response = client.get(STATUS, headers=API_HEADERS)
    assert response.status_code == 200, response.text
    return response.json()["privacy"]


def test_modelle_mit_einstufung_und_schutz(client):
    setup_fake_model(client, name="cloud", api_key="geheimer-schluessel")
    setup_fake_model(client, name="haus", data_location="local")
    setup_fake_model(client, name="offen", pii_action="off", file_action="allow")
    modelle = {m["name"]: m for m in _lage(client)["models"]}
    assert modelle["cloud"] == {
        "name": "cloud",
        "data_location": "external",
        "data_location_source": "derived",
        "pii_action": "pseudonymize",
        "file_action": "block",
    }
    assert modelle["haus"]["data_location_source"] == "set"
    assert (modelle["haus"]["pii_action"], modelle["haus"]["file_action"]) == ("off", "allow")
    assert (modelle["offen"]["pii_action"], modelle["offen"]["file_action"]) == ("off", "allow")
    # Never a key and no address.
    text = str(_lage(client))
    assert "geheimer-schluessel" not in text and "api_base" not in text


def test_setups_nennen_ihre_modelle(client):
    setup_fake_model(client, name="cloud")
    setup_fake_model(client, name="haus", data_location="local")
    create_setup(client, "frage", mode="passthrough", model="cloud")
    create_setup(
        client,
        "rat",
        mode="council",
        model="cloud",
        config={
            "processType": "parallel",
            "members": [{"id": "a", "model": "haus"}, {"id": "b"}],
            "guardrail": {"pii": ["email"]},
        },
    )
    create_agent(client, "helfer", model="haus")
    create_setup(client, "agent", mode="agent", model=None, root_agent="helfer")
    setups = {s["slug"]: s for s in _lage(client)["setups"]}
    assert setups["frage"] == {
        "slug": "frage",
        "mode": "passthrough",
        "models": ["cloud"],
        "partial": False,
        "guardrail": False,
    }
    # A role without a model of its own and the moderator use the setup's model.
    assert setups["rat"]["models"] == ["cloud", "haus"]
    assert setups["rat"]["guardrail"] is True
    # The model of the root agent; sub-agents may have their own — “at least".
    assert setups["agent"]["models"] == ["haus"]
    assert setups["agent"]["partial"] is True


def test_der_status_bleibt_fuer_den_api_schluessel_lesbar(client):
    """Apps asks with its own key (`api` + `act_as`), not with `admin`."""
    setup_fake_model(client, name="cloud")
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "morfira-apps", "scopes": ["api", "act_as"]},
    ).json()["key"]
    response = client.get(STATUS, headers={"X-API-Key": key})
    assert response.status_code == 200
    assert response.json()["privacy"]["models"][0]["name"] == "cloud"
