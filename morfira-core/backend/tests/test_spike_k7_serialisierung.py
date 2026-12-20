"""Spike V1/V2 on K7 — **measurement, not a feature.**

Two questions that must be answered before phase 1:

* **V1:** The name serialization of setup/agent/skill came about for **versioning within an
  instance** (`config_versions`). Does it hold across instance boundaries — that is, when
  the referenced objects **do not exist** on the target side?
* **V2:** Can the fields that need translation be determined **mechanically**? A
  hand-maintained list drifts; in Apps `httpConnectorId` and `uploadActionId` slipped through
  for years in exactly this way (ADR 0156/0158).

This file stays after the spike: its measurements are at the same time guards for the
properties phase 1 builds on.
"""

import pytest

from app.db import models
from tests.conftest import ADMIN_HEADERS

SETUPS = "/api/v1/admin/setups"
AGENTS = "/api/v1/admin/agents"


# --------------------------------------------------------------------------------------
# V1 — does the serialization hold across instance boundaries?
# --------------------------------------------------------------------------------------


def _baue_konfiguration(client) -> None:
    """Model, parent agent, child agent, setup — the most intertwined chain Core knows."""
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(client, name="test-model")
    for name, parent in (("eltern", None), ("kind", "eltern")):
        antwort = client.post(
            AGENTS,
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
        SETUPS,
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


def test_v1_die_serialisierung_traegt_keine_kennungen_ausser_der_eigenen(client):
    """The basic condition for every transfer: foreign keys travel as **names**.

    If a UUID remained anywhere, it would point into the void on the target instance — exactly the
    mistake Apps had with `httpConnectorId` for years.
    """
    import re

    _baue_konfiguration(client)
    roh = client.get(SETUPS, headers=ADMIN_HEADERS).text
    setup = next(
        s for s in client.get(SETUPS, headers=ADMIN_HEADERS).json() if s["slug"] == "beratung"
    )

    uuid_muster = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    ohne_id = {k: v for k, v in setup.items() if k != "id"}
    treffer = uuid_muster.findall(str(ohne_id))
    assert treffer == [], f"Kennungen in der Serialisierung: {treffer}"
    assert setup["model"] == "test-model"
    assert setup["root_agent"] == "kind"
    assert roh  # only so that the query really ran


def test_v1_ein_fehlender_verweis_wird_abgelehnt_nicht_verschluckt(client):
    """**The core question of the spike.** Within an instance the targets always exist; during a
    transfer they do not.

    Two outcomes are conceivable: silently setting `NULL` (the setup would come into being broken)
    or
    rejecting. What is measured is which one occurs — it determines whether phase 1 needs its own
    pre-check or can rely on the restore.
    """
    antwort = client.post(
        SETUPS,
        headers=ADMIN_HEADERS,
        json={
            "slug": "kaputt",
            "name": "Kaputt",
            "mode": "agent",
            "model": "gibt-es-nicht",
            "prompts": [],
        },
    )
    assert antwort.status_code >= 400, (
        f"ein unbekanntes Modell wurde stillschweigend angenommen: {antwort.text}"
    )
    assert "gibt-es-nicht" in antwort.text, "die Meldung nennt das fehlende Ziel nicht"


def test_v1_auch_ein_fehlender_eltern_agent_wird_abgelehnt(client):
    antwort = client.post(
        AGENTS,
        headers=ADMIN_HEADERS,
        json={"name": "waise", "parent": "gibt-es-nicht", "profile_md": "x"},
    )
    assert antwort.status_code >= 400, antwort.text


def test_v1_die_reihenfolge_ist_die_einzige_huerde(client):
    """Replayed in topological order, everything goes through — that is the promise
    phase 2 (import) builds on."""
    _baue_konfiguration(client)
    setup = next(
        s for s in client.get(SETUPS, headers=ADMIN_HEADERS).json() if s["slug"] == "beratung"
    )
    assert setup["prompts"][0]["content"] == "Sei knapp."
    assert setup["mode"] == "agent"


async def test_v1_kein_objekt_verliert_beim_serialisieren_eine_spalte(client):
    """Checked mechanically instead of read: every model column must arrive in the output —
    under its name or as a resolved reference.

    Excluded are identity, timestamps and **runtime state**: `last_heartbeat_at` and
    `heartbeat_since` (ADR-115) belong to operations, not to the configuration, and have no
    business on a target instance.
    """
    _baue_konfiguration(client)

    NIE = {"id", "created_at", "updated_at", "deleted_at", "last_heartbeat_at", "heartbeat_since"}
    # Foreign keys travel under the name without `_id`; `parent_agent_id` is simply called `parent`.
    UMBENANNT = {"parent_agent_id": "parent", "model_id": "model", "root_agent_id": "root_agent"}

    for klasse, pfad in ((models.Setup, SETUPS), (models.Agent, AGENTS)):
        eintraege = client.get(pfad, headers=ADMIN_HEADERS).json()
        assert eintraege, f"{pfad} lieferte nichts"
        aus = set(eintraege[0])
        fehlend = []
        for spalte in (c.name for c in klasse.__table__.columns):
            if spalte in NIE:
                continue
            erwartet = UMBENANNT.get(spalte, spalte)
            if erwartet not in aus:
                fehlend.append(spalte)
        assert fehlend == [], f"{klasse.__name__} verliert beim Serialisieren: {fehlend}"


# --------------------------------------------------------------------------------------
# V2 — can the fields that need translation be determined mechanically?
# --------------------------------------------------------------------------------------


def _referenz_spalten() -> dict[str, list[tuple[str, str]]]:
    """Every column with a foreign key — from SQLAlchemy, not from a list.

    This is the core of V2: the question "which field carries an identifier?" is already answered by
    the
    data model. A hand-maintained list alongside it would be the place where the two
    drift apart.
    """
    treffer: dict[str, list[tuple[str, str]]] = {}
    for klasse in models.Base.__subclasses__():
        tabelle = klasse.__table__
        refs = [
            (spalte.name, next(iter(spalte.foreign_keys)).column.table.name)
            for spalte in tabelle.columns
            if spalte.foreign_keys
        ]
        if refs:
            treffer[tabelle.name] = sorted(refs)
    return treffer


def test_v2_das_datenmodell_kennt_seine_verweise():
    """The proof that V2 holds: the list arises from the foreign keys."""
    refs = _referenz_spalten()
    assert len(refs) > 10, f"zu wenige Tabellen mit Verweisen: {len(refs)}"

    # The known, most intertwined cases must be included.
    assert ("model_id", "llm_models") in refs["setups"]
    assert ("root_agent_id", "agents") in refs["setups"]
    assert ("parent_agent_id", "agents") in refs["agents"]
    assert ("collection_id", "collections") in refs["data_sources"]


def test_v2_jede_uebersetzte_referenz_hat_ihre_quelle_im_modell():
    """Control check for the direction that counts: what the serialization translates **today** must
    show up in the
    foreign-key catalog. Otherwise it translates something the model does not know —
    and the mechanical way would have a gap."""
    refs = _referenz_spalten()
    uebersetzt = {
        ("setups", "model_id"),
        ("setups", "root_agent_id"),
        ("agents", "parent_agent_id"),
        ("agents", "model_id"),
    }
    for tabelle, spalte in uebersetzt:
        vorhanden = [s for s, _ziel in refs.get(tabelle, [])]
        assert spalte in vorhanden, f"{tabelle}.{spalte} fehlt im Fremdschlüssel-Katalog"


def test_v2_die_reihenfolge_laesst_sich_ableiten():
    """Phase 2 needs a topological order. It lies in the same foreign keys.

    **Finding of the spike:** The first attempt built the graph only from tables that *themselves*
    carry a foreign key — and thereby overlooked the **roots**. `collections` and
    `llm_models` point to nothing and were therefore missing entirely, although they must be created
    first on import. An importer built that way would lose exactly the
    objects on which all the others depend.
    """
    refs = _referenz_spalten()

    # All configuration tables, not only those with references.
    alle = {
        k.__tablename__ for k in models.Base.__subclasses__() if getattr(k, "__tablename__", None)
    }
    kanten = {
        tabelle: {ziel for _spalte, ziel in refs.get(tabelle, []) if ziel != tabelle} & alle
        for tabelle in alle
    }

    offen = dict(kanten)
    reihenfolge: list[str] = []
    while offen:
        frei = sorted(t for t, ziele in offen.items() if not (ziele & set(offen)))
        assert frei, f"Zyklus zwischen: {sorted(offen)}"
        for t in frei:
            reihenfolge.append(t)
            del offen[t]

    platz = {t: i for i, t in enumerate(reihenfolge)}
    # The promises phase 2 builds on: targets come before their references.
    for tabelle, ziele in kanten.items():
        for ziel in ziele:
            assert platz[ziel] < platz[tabelle], f"{ziel} muss vor {tabelle} kommen"

    # And the roots really are at the beginning.
    assert platz["collections"] < platz["data_sources"]
    assert platz["llm_models"] < platz["agents"]
    assert platz["agents"] < platz["setups"]


@pytest.mark.parametrize("tabelle", ["setups", "agents", "data_sources", "tool_definitions"])
def test_v2_jede_referenz_zeigt_auf_eine_tabelle_mit_natuerlichem_schluessel(tabelle):
    """For a reference to travel as a **name**, the target needs a unique name.

    If one were missing, the package would have to carry an identifier after all — and exactly there
    the next
    `httpConnectorId` would sit.
    """
    refs = _referenz_spalten()
    for _spalte, ziel in refs.get(tabelle, []):
        klasse = next(
            k for k in models.Base.__subclasses__() if getattr(k, "__tablename__", None) == ziel
        )
        namensspalten = [
            c.name for c in klasse.__table__.columns if c.name in ("name", "slug", "key")
        ]
        assert namensspalten, f"{ziel} hat keinen natürlichen Schlüssel — Verweis nicht übersetzbar"


# --------------------------------------------------------------------------------------
# V1, the actual proof: the same data on an EMPTY instance
# --------------------------------------------------------------------------------------


def test_v1_eine_serialisierte_konfiguration_laesst_sich_woanders_aufbauen(client, make_client):
    """The core of the spike — measured instead of claimed.

    A chain is built on instance A (model → parent agent → child agent → setup) and
    serialized. On a **fresh** instance B that knows nothing of it, it is replayed in
    topological order. At the end the serialization of B must be the same as that of A.

    Until now this was an assumption: the name serialization came about for
    versioning **within** an instance, where the targets always exist.
    """
    _baue_konfiguration(client)

    def hole(c, pfad, filter_fn):
        return next(x for x in c.get(pfad, headers=ADMIN_HEADERS).json() if filter_fn(x))

    quelle_setup = hole(client, SETUPS, lambda s: s["slug"] == "beratung")
    quelle_kind = hole(client, AGENTS, lambda a: a["name"] == "kind")
    quelle_eltern = hole(client, AGENTS, lambda a: a["name"] == "eltern")

    # --- Instanz B: frisch, kennt nichts davon ---
    ziel = make_client()
    assert ziel.get(SETUPS, headers=ADMIN_HEADERS).json() == [], "Instanz B war nicht leer"

    # Replay in topological order — the order from V2.
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(ziel, name="test-model")
    for agent in (quelle_eltern, quelle_kind):
        antwort = ziel.post(
            AGENTS,
            headers=ADMIN_HEADERS,
            json={k: v for k, v in agent.items() if k not in ("id", "last_heartbeat_at")},
        )
        assert antwort.status_code == 201, f"Agent '{agent['name']}': {antwort.text}"

    antwort = ziel.post(
        SETUPS,
        headers=ADMIN_HEADERS,
        json={k: v for k, v in quelle_setup.items() if k != "id"},
    )
    assert antwort.status_code == 201, f"Setup: {antwort.text}"

    # --- The comparison: both sides must say the same ---
    ziel_setup = hole(ziel, SETUPS, lambda s: s["slug"] == "beratung")
    assert {k: v for k, v in ziel_setup.items() if k != "id"} == {
        k: v for k, v in quelle_setup.items() if k != "id"
    }, "die Konfiguration kam auf der Zielinstanz anders an"

    ziel_kind = hole(ziel, AGENTS, lambda a: a["name"] == "kind")
    assert ziel_kind["parent"] == "eltern", "die Eltern-Beziehung ging verloren"
    assert ziel_kind["model"] == "test-model"


def test_v1_in_falscher_reihenfolge_scheitert_es_laut(client, make_client):
    """The control check for the test above: without topological order it does **not** work — and
    audibly, not silently.

    That is the promise phase 2 builds on: the importer must keep to the order,
    but it does not have to guess it — a violation announces itself.
    """
    _baue_konfiguration(client)
    quelle_setup = next(
        s for s in client.get(SETUPS, headers=ADMIN_HEADERS).json() if s["slug"] == "beratung"
    )

    ziel = make_client()
    # Setup first — without a model and without agents.
    antwort = ziel.post(
        SETUPS, headers=ADMIN_HEADERS, json={k: v for k, v in quelle_setup.items() if k != "id"}
    )
    assert antwort.status_code >= 400, "das Setup entstand ohne seine Abhängigkeiten"
    assert ziel.get(SETUPS, headers=ADMIN_HEADERS).json() == [], "ein halbes Setup blieb zurück"
