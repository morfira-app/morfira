"""K7 phase 2b: the import.

The load-bearing test is the **round trip**: export, import on a fresh instance, and
then its export must say the same. Everything else is properties that must not be lost
along the way — what exists wins, an error does not stop the run, and what cannot be reconciled
is not secretly duplicated.
"""

import pytest

from tests.conftest import ADMIN_HEADERS

OPS = "/api/v1/admin/operations"
EXPORT = f"{OPS}/config-export"
IMPORT = f"{OPS}/config-import"
PREVIEW = f"{OPS}/config-import/preview"


def _paket(client) -> dict:
    return client.get(EXPORT, headers=ADMIN_HEADERS).json()


def _baue_konfiguration(client) -> None:
    """Model → parent agent → child agent → setup with prompt: the most intertwined chain."""
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(client, name="test-model")
    for name, parent in (("eltern", None), ("kind", "eltern")):
        antwort = client.post(
            "/api/v1/admin/agents",
            headers=ADMIN_HEADERS,
            json={
                "name": name,
                "parent": parent,
                "model": "test-model",
                "profile_md": f"Profil {name}",
            },
        )
        assert antwort.status_code == 201, antwort.text

    antwort = client.post(
        "/api/v1/admin/setups",
        headers=ADMIN_HEADERS,
        json={
            "slug": "beratung",
            "name": "Beratung",
            "mode": "agent",
            "model": "test-model",
            "root_agent": "kind",
            "prompts": [{"type": "system", "content": "Sei knapp."}],
        },
    )
    assert antwort.status_code == 201, antwort.text


# --- The round trip -------------------------------------------------------------------------


def test_der_rundlauf_traegt(client, make_client):
    """**The test that matters.**

    Export, import on a fresh instance — and then its export must say the same.
    Field by field, including references and assignments.
    """
    _baue_konfiguration(client)
    paket = _paket(client)

    ziel = make_client()
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(ziel, name="platzhalter")  # the provider plugin must be loaded there

    bericht = ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "llm_models,agents,setups"}
    ).json()
    assert bericht["failed"] == [], bericht["failed"]
    assert "test-model" in bericht["created"]["llm_models"]
    assert set(bericht["created"]["agents"]) >= {"eltern", "kind"}
    assert "beratung" in bericht["created"]["setups"]

    # The comparison: both sides must say the same.
    quelle_setup = next(s for s in paket["objects"]["setups"] if s["slug"] == "beratung")
    ziel_paket = _paket(ziel)
    ziel_setup = next(s for s in ziel_paket["objects"]["setups"] if s["slug"] == "beratung")
    assert ziel_setup == quelle_setup, "das Setup kam anders an"

    # And the parent relationship, which has to be resolved over two rounds.
    ziel_kind = next(a for a in ziel_paket["objects"]["agents"] if a["name"] == "kind")
    assert ziel_kind["parent_agent"] == "eltern"
    assert ziel_kind["model"] == "test-model"


def test_die_zuordnungen_kommen_mit(client, make_client):
    """A setup without its prompts would be worse than a missing setup — that is why the
    transaction covers **one object including its children**."""
    _baue_konfiguration(client)
    paket = _paket(client)

    ziel = make_client()
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(ziel, name="platzhalter")
    ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "llm_models,agents,setups"}
    )

    setup = next(s for s in _paket(ziel)["objects"]["setups"] if s["slug"] == "beratung")
    assert len(setup["setup_prompts"]) == 1
    assert setup["setup_prompts"][0]["content"] == "Sei knapp."


# --- Vorhandenes gewinnt (E3) -----------------------------------------------------------------


def test_ein_zweiter_lauf_legt_nichts_doppelt_an(client, make_client):
    """An import that must not be run twice is a trap."""
    _baue_konfiguration(client)
    paket = _paket(client)

    ziel = make_client()
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(ziel, name="platzhalter")
    erster = ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "llm_models,agents,setups"}
    ).json()
    zweiter = ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "llm_models,agents,setups"}
    ).json()

    assert erster["created"]["setups"] == ["beratung"]
    assert zweiter["created"] == {}, zweiter["created"]
    assert "beratung" in zweiter["skipped"]["setups"]

    # And really only there once.
    setups = [s for s in _paket(ziel)["objects"]["setups"] if s["slug"] == "beratung"]
    assert len(setups) == 1


def test_vorhandenes_wird_nicht_ueberschrieben(client, make_client):
    """E3 literally: the existing value stays, even if the package carries a different one."""
    _baue_konfiguration(client)
    paket = _paket(client)

    ziel = make_client()
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(ziel, name="platzhalter")
    ziel.post(
        "/api/v1/admin/agents",
        headers=ADMIN_HEADERS,
        json={"name": "eltern", "profile_md": "MEIN Profil"},
    )
    ziel.post(IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "agents"})

    eltern = next(a for a in _paket(ziel)["objects"]["agents"] if a["name"] == "eltern")
    assert eltern["profile_md"] == "MEIN Profil", "der eigene Wert wurde überschrieben"


# --- Keep going and collect (spike V4) ----------------------------------------------------------


def test_ein_fehler_stoppt_den_lauf_nicht(client, make_client):
    """**The lesson from spike V4.** An abort would leave half the instance and no statement
    about what would still have been missing."""
    from tests.test_knowledge_api import setup_collection

    _baue_konfiguration(client)
    setup_collection(client, "docs")  # needs an embedder that the target does not have
    paket = _paket(client)

    ziel = make_client()
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(ziel, name="platzhalter")
    bericht = ziel.post(
        IMPORT,
        headers=ADMIN_HEADERS,
        json=paket,
        params={"only": "llm_models,collections,agents,setups"},
    ).json()

    assert bericht["ok"] is False
    assert any(f["object"] == "collections" for f in bericht["failed"]), bericht["failed"]
    # But the rest went through anyway.
    assert "beratung" in bericht["created"]["setups"], "der Lauf brach nach dem Fehler ab"
    assert set(bericht["created"]["agents"]) >= {"eltern", "kind"}


def test_der_bericht_nennt_den_grund(client, make_client):
    """A failure without a reason forces guessing."""
    from tests.test_knowledge_api import setup_collection

    setup_collection(client, "docs")
    paket = _paket(client)

    ziel = make_client()
    bericht = ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "collections"}
    ).json()

    fehler = next(f for f in bericht["failed"] if f["object"] == "collections")
    assert fehler["key"] == "docs"
    assert "fake-embedder" in fehler["reason"], fehler


# --- Objects that cannot be reconciled ----------------------------------------------------------


def test_unabgleichbare_bleiben_standardmaessig_draussen(client, make_client):
    """Without a unique key **every** run creates them anew — that is why only on request."""
    client.post(
        "/api/v1/admin/event-rules",
        headers=ADMIN_HEADERS,
        json={"event": "run.failed", "action": "create_task", "params": {"title": "Prüfen"}},
    )
    paket = _paket(client)

    ziel = make_client()
    bericht = ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "event_rules"}
    ).json()
    assert bericht["created"] == {}
    assert "event_rules" in bericht["skipped"]
    assert _paket(ziel)["objects"]["event_rules"] == []


def test_auf_verlangen_kommen_sie_mit(client, make_client):
    client.post(
        "/api/v1/admin/event-rules",
        headers=ADMIN_HEADERS,
        json={"event": "run.failed", "action": "create_task", "params": {"title": "Prüfen"}},
    )
    paket = _paket(client)

    ziel = make_client()
    bericht = ziel.post(
        IMPORT,
        headers=ADMIN_HEADERS,
        json=paket,
        params={"only": "event_rules", "include_unmatchable": "true"},
    ).json()
    assert bericht["created"]["event_rules"] == ["run.failed"]


# --- Selection and protection --------------------------------------------------------------------


def test_die_auswahl_wirkt(client, make_client):
    """E2: The choice is made at **import**, not at export."""
    _baue_konfiguration(client)
    paket = _paket(client)

    ziel = make_client()
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(ziel, name="platzhalter")
    bericht = ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "llm_models"}
    ).json()

    assert "llm_models" in bericht["created"]
    assert "agents" not in bericht["created"]
    assert _paket(ziel)["objects"]["setups"] == []


def test_ein_verändertes_paket_wird_nicht_eingespielt(client, make_client):
    """The checksum comes **before** writing — a package that only stands out during import
    has already touched half the instance."""
    _baue_konfiguration(client)
    paket = _paket(client)
    paket["objects"]["settings"].append({"key": "geschmuggelt", "value": "x"})

    ziel = make_client()
    bericht = ziel.post(IMPORT, headers=ADMIN_HEADERS, json=paket).json()
    assert bericht["ok"] is False
    assert any("Checksum" in f for f in bericht["errors"])
    assert bericht["created"] == {}, "trotz kaputter Prüfsumme wurde geschrieben"


def test_der_import_braucht_den_admin_schluessel(client):
    assert client.post(IMPORT, json={}).status_code == 401


@pytest.mark.parametrize("feld", ["api_key_encrypted"])
def test_kein_geheimnis_wird_erfunden(client, make_client, feld):
    """The package carries no secrets (E1) — the import must not invent any either. After
    the import the setup stands **ready, not finished**."""
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(client, name="test-model", api_key="sehr-geheim")
    paket = _paket(client)

    ziel = make_client()
    setup_fake_model(ziel, name="platzhalter")
    ziel.post(IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "llm_models"})

    modelle = ziel.get("/api/v1/admin/models", headers=ADMIN_HEADERS).json()
    neu = next(m for m in modelle if m["name"] == "test-model")
    assert neu["has_api_key"] is False, "der Import hat ein Geheimnis erfunden"


def test_auch_ein_unerwarteter_fehler_stoppt_den_lauf_nicht(client, make_client, monkeypatch):
    """The second error path. The embedder check is an **expected** case and is handled
    separately; whatever else goes wrong lands in the exception handling — and must be
    collected there just the same, not abort.

    Without this test “keep going and collect" was proven for only one of the two paths.
    """
    import app.maintenance.config_import as ci

    _baue_konfiguration(client)
    paket = _paket(client)

    ziel = make_client()
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(ziel, name="platzhalter")

    echt = ci._spalten_werte

    async def stolpert(session, modell, daten, kinder):
        if modell.__tablename__ == "agents" and daten.get("name") == "eltern":
            raise RuntimeError("etwas Unerwartetes")
        return await echt(session, modell, daten, kinder)

    monkeypatch.setattr(ci, "_spalten_werte", stolpert)
    bericht = ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "llm_models,agents"}
    ).json()

    assert any(f["key"] == "eltern" for f in bericht["failed"]), bericht["failed"]
    # The run went on: the model before and the agent after are there.
    assert "test-model" in bericht["created"]["llm_models"]
    assert "wissens-gaertner" in bericht["skipped"]["agents"], bericht
