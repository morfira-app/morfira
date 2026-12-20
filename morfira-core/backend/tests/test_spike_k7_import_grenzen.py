"""Spike V3/V4 on K7 — **measurement, not a feature.**

Two limits that phase 2 (import) must know before it is built:

* **V3:** How does an import behave on an instance with a **different embedder**? ADR-022 says
  an embedder change is a *move*, not a copy operation — a collection with a foreign
  `embedder_plugin` would be either empty or wrong.
* **V4:** Does a package carry the **plugin inventory** sensibly? `module_path` and `entrypoint` are
  file system paths; a target instance without the same directory cannot load the entry
  (ADR-023 "Active means loaded").

The assumption was that both need their own mechanics. What is measured is whether
that holds.
"""

import pytest

from tests.conftest import ADMIN_HEADERS

COLLECTIONS = "/api/v1/admin/collections"
PLUGINS = "/api/v1/admin/plugins"


# --------------------------------------------------------------------------------------
# V3 — Embedder on the target instance
# --------------------------------------------------------------------------------------


def test_v3_eine_collection_ohne_geladenen_embedder_entsteht_nicht(client):
    """**The answer to V3, and it is reassuring.**

    The import does not have to handle the case itself: `assert_embedder_loaded` (ADR-023) does not
    even let a collection come into being whose embedder the core has not loaded. No
    silent running empty — the scenario ADR-022 warns about does not occur on import.
    """
    antwort = client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={
            "name": "fremd",
            "embedder_plugin": "gibt-es-hier-nicht",
            "embedding_dim": 8,
            "chunk_size": 200,
            "chunk_overlap": 20,
        },
    )
    assert antwort.status_code >= 400, antwort.text
    assert "gibt-es-hier-nicht" in antwort.text, "die Meldung nennt den fehlenden Embedder nicht"


def test_v3_eine_importierte_collection_ist_leer_also_ist_die_dimension_folgenlos(client):
    """The second part of the all-clear: **contents do not travel along** (a deliberate limit).

    ADR-022 describes the damage to a **filled** collection — old vectors in the new
    space, RAG silently runs empty. A freshly imported one has no vectors; there is nothing
    to move. The dimension only takes effect at the first embedding, and then it is right.
    """
    from tests.test_knowledge_api import setup_collection

    setup_collection(client, "docs")
    liste = client.get(COLLECTIONS, headers=ADMIN_HEADERS).json()
    eintrag = next(c for c in liste if c["name"] == "docs")
    assert eintrag.get("chunk_count", 0) == 0, "eine frische Collection trägt bereits Vektoren?"


def test_v3_die_dimension_wird_beim_einbetten_geprueft_nicht_beim_anlegen(client):
    """Measured so that phase 2 knows where the error occurs: an unsuitable dimension is noticed
    **later**, not on import. The importer therefore cannot check it in advance — it can
    only pass the embedder name along and trust that ADR-023 takes effect.
    """
    from tests.test_knowledge_api import setup_collection

    setup_collection(client, "docs")
    # The dimension is on the collection and is not checked against the embedder when
    # creating — that only happens in `probe_embedder` on a move (ADR-022).
    antwort = client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={
            "name": "unpassend",
            "embedder_plugin": "fake-embedder",
            "embedding_dim": 4096,  # the fake delivers 8
            "chunk_size": 200,
            "chunk_overlap": 20,
        },
    )
    assert antwort.status_code == 201, (
        "Die Dimension wird beim Anlegen doch geprüft — dann muss Phase 2 sie vorab abgleichen"
    )


# --------------------------------------------------------------------------------------
# V4 — Plugin-Bestand
# --------------------------------------------------------------------------------------


def test_v4_ein_plugin_mit_unbekanntem_pfad_laesst_sich_anlegen_aber_nicht_laden(client):
    """**The answer to V4.**

    Registration is documentation (ADR-001): an entry comes into being even without a loadable
    module, and the failure is in `last_error`. A package can thus **take along** the plugin
    inventory — it is then a list of what the source instance had, and the operator
    sees what is missing.
    """
    antwort = client.post(
        PLUGINS,
        headers=ADMIN_HEADERS,
        json={
            "name": "fehlt-hier",
            "type": "notifier",
            "module_path": "gibt.es.nicht",
            "entrypoint": "Nichts",
        },
    )
    assert antwort.status_code == 201, f"der Eintrag entstand nicht: {antwort.text}"

    eintrag = next(
        p for p in client.get(PLUGINS, headers=ADMIN_HEADERS).json() if p["name"] == "fehlt-hier"
    )
    assert eintrag["loaded"] is False
    assert eintrag["last_error"], "der Fehlschlag wurde nicht berichtet"


def test_v4_ein_nicht_ladbares_plugin_blockiert_was_darauf_zeigt(client):
    """**The finding that concerns phase 2.**

    The two rules interlock: a plugin entry comes into being even without a module (ADR-001),
    but a collection demands a **loaded** embedder (ADR-023). A package whose
    embedder plugin is missing on the target instance therefore creates the plugin — and then fails
    at
    the collection.

    For the importer that means: it must **keep going and collect**, instead of aborting at the
    first error. An abort would leave half the objects and no statement about
    what else would have been missing.
    """
    client.post(
        PLUGINS,
        headers=ADMIN_HEADERS,
        json={
            "name": "embedder-ohne-modul",
            "type": "embedder",
            "module_path": "gibt.es.nicht",
            "entrypoint": "Nichts",
        },
    )
    antwort = client.post(
        COLLECTIONS,
        headers=ADMIN_HEADERS,
        json={
            "name": "haengt-dran",
            "embedder_plugin": "embedder-ohne-modul",
            "embedding_dim": 8,
            "chunk_size": 200,
            "chunk_overlap": 20,
        },
    )
    assert antwort.status_code >= 400, (
        "eine Collection entstand auf einem Embedder, den der Kern nicht geladen hat"
    )


@pytest.mark.parametrize("feld", ["module_path", "entrypoint"])
def test_v4_die_pfade_reisen_unveraendert_mit(client, feld):
    """Measured so that phase 2 can name it: a file system path travels unchanged into the
    package and may be wrong on the target instance.

    This cannot be fixed automatically — only the operator knows where their
    plugin directory is. The import must **name** such values, not silently
    drop them: a plugin without a path would be unusable, one with a wrong path at least
    repairable.
    """

    from app.maintenance.config_export import exportiere

    client.post(
        PLUGINS,
        headers=ADMIN_HEADERS,
        json={
            "name": "mit-pfad",
            "type": "notifier",
            "module_path": "tests.fake_notify",
            "entrypoint": "FakeNotifier",
        },
    )
    paket = client.portal.call(exportiere)
    eintrag = next(p for p in paket["objects"]["plugins"] if p["name"] == "mit-pfad")
    assert feld in eintrag, f"{feld} fehlt im Paket — ein Plugin ohne Pfad ist unbrauchbar"
    assert eintrag[feld], f"{feld} ist leer"
