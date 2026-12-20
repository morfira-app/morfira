"""K7 phase 2a: the preview says what would happen — before it happens.

A configuration import touches setups, agents and models on which running operation
depends. The preview is **purely read-only** and answers three questions: Is the package in order?
What would be added, what would stay? What would fail here — and **completely**, not just the
first case.
"""

from tests.conftest import ADMIN_HEADERS

OPS = "/api/v1/admin/operations"
EXPORT = f"{OPS}/config-export"
PREVIEW = f"{OPS}/config-import/preview"


def _paket(client) -> dict:
    return client.get(EXPORT, headers=ADMIN_HEADERS).json()


def _baue_konfiguration(client) -> None:
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(client, name="test-model")
    client.post(
        "/api/v1/admin/agents",
        headers=ADMIN_HEADERS,
        json={"name": "berater", "model": "test-model", "profile_md": "Profil"},
    )


# --- The preview changes nothing -----------------------------------------------------------


def test_die_vorschau_schreibt_nicht(client, make_client):
    """The basic condition. A “what if" that does something is not one."""
    quelle = client
    _baue_konfiguration(quelle)
    paket = _paket(quelle)

    ziel = make_client()
    vorher = ziel.get("/api/v1/admin/agents", headers=ADMIN_HEADERS).json()
    antwort = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket)
    assert antwort.status_code == 200, antwort.text

    nachher = ziel.get("/api/v1/admin/agents", headers=ADMIN_HEADERS).json()
    assert nachher == vorher, "die Vorschau hat etwas angelegt"


def test_die_vorschau_braucht_den_admin_schluessel(client):
    assert client.post(PREVIEW, json={}).status_code == 401


# --- Was käme dazu, was bliebe? --------------------------------------------------------------


def test_auf_einer_frischen_instanz_ist_das_eigene_neu(client, make_client):
    """**A fresh instance is not empty.** It brings out-of-the-box configuration —
    seeded agents (`wissens-gaertner`), settings, plugins.

    So an import never meets emptiness, and that is the limit behind it: whoever transfers a
    **customized**
    version of a seeded object does not get it — what exists wins (E3).
    The preview makes that visible by naming the name under `skipped`.
    """
    _baue_konfiguration(client)
    paket = _paket(client)

    ziel = make_client()
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()

    assert sicht["valid"] is True
    assert "berater" in sicht["plan"]["agents"]["new"]
    # And the seeded agent appears as skipped — visible, not silent.
    assert "wissens-gaertner" in sicht["plan"]["agents"]["skipped"]


def test_vorhandenes_wird_uebersprungen_nicht_ueberschrieben(client):
    """Decision E3. Checked against the same instance: then **everything** is present."""
    _baue_konfiguration(client)
    paket = _paket(client)

    sicht = client.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()
    assert sicht["plan"]["agents"]["new"] == [], "ein vorhandener Agent gilt als neu"
    assert "berater" in sicht["plan"]["agents"]["skipped"]
    # The settings too — they exist on every instance.
    assert sicht["plan"]["settings"]["new"] == []


# --- Was würde scheitern? ---------------------------------------------------------------------


def test_ein_fehlender_embedder_ist_ein_blocker(client, make_client):
    """**The lesson from spike V4.** A plugin entry arises even without a module (ADR-001), but
    a collection requires a **loaded** embedder (ADR-023). Without this preview that would
    only be noticed at import — after the plugin has already been created.
    """
    from tests.test_knowledge_api import setup_collection

    setup_collection(client, "docs")
    paket = _paket(client)

    # Target instance without the embedder plugin.
    ziel = make_client()
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()

    assert sicht["blockers"], "der fehlende Embedder wurde nicht gemeldet"
    assert any("docs" in b and "fake-embedder" in b for b in sicht["blockers"]), sicht["blockers"]


def test_mit_geladenem_embedder_ist_es_kein_blocker(client, make_client):
    """Counter-check: the guard reports the real case, not every one."""
    from tests.test_knowledge_api import setup_collection
    from tests.test_tool_calling import register_plugin

    setup_collection(client, "docs")
    paket = _paket(client)

    ziel = make_client()
    register_plugin(ziel, "fake-embedder", "embedder", "tests.fake_embedder", "FakeEmbedder")
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()

    assert sicht["blockers"] == [], sicht["blockers"]


def test_alle_blocker_werden_genannt_nicht_nur_der_erste(client, make_client):
    """Whoever aborted at the first error would leave no statement about what is still missing —
    the operator would have to guess and try several times."""
    from tests.test_knowledge_api import setup_collection

    setup_collection(client, "docs")
    client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        json={
            "name": "zweite",
            "embedder_plugin": "fake-embedder",
            "embedding_dim": 8,
            "chunk_size": 200,
            "chunk_overlap": 20,
        },
    )
    paket = _paket(client)

    ziel = make_client()
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()
    assert len(sicht["blockers"]) == 2, sicht["blockers"]


# --- Hinweise ----------------------------------------------------------------------------------


def test_instanzspezifische_pfade_werden_benannt(client, make_client):
    """They travel along and are wrong elsewhere. That cannot be fixed automatically — only
    the operator knows where their counterpart lies. So: **name** them, do not leave them out.

    The case comes from the real instance: `notes_mirror_dir` there pointed to a
    scratchpad directory of a long-ended session.
    """
    client.put(
        "/api/v1/admin/settings/notes_mirror_dir",
        headers=ADMIN_HEADERS,
        json={"value": "/var/lib/morfira/spiegel"},
    )
    paket = _paket(client)

    ziel = make_client()
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()
    assert any("notes_mirror_dir" in h for h in sicht["notes"]), sicht["notes"]


def test_ein_unveraenderter_default_ist_kein_hinweis(client, make_client):
    """**The second refinement of the same lesson**, and it came from cleaning up.

    After `notes_mirror_dir` had been reset to its default on the real instance,
    the preview **still** reported it — even twice, as `value` and as `default_value`.
    A hint that even a freshly installed installation shows carries no information; yet it
    costs the same attention as a real one.

    `notes_mirror_dir` and `attachment_dir` are set to `./data/...` out of the box — they satisfy
    `_ist_pfad` and must still stay silent as long as nobody has touched them.
    """
    paket = _paket(client)

    ziel = make_client()
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()
    lärm = [h for h in sicht["notes"] if "notes_mirror_dir" in h or "attachment_dir" in h]
    assert lärm == [], f"unveränderte Ab-Werk-Pfade wurden gemeldet: {lärm}"


def test_ein_abweichender_pfad_wird_weiterhin_gemeldet(client, make_client):
    """**The counter-check, and it is the point of the exercise.**

    The refinement must not defuse the guard: as soon as the operator enters a path of their own,
    it is instance-specific and must be named — it then points to a
    directory of *this* installation and is wrong elsewhere.
    """
    client.put(
        "/api/v1/admin/settings/notes_mirror_dir",
        headers=ADMIN_HEADERS,
        json={"value": "/var/lib/morfira/spiegel"},
    )
    paket = _paket(client)

    ziel = make_client()
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()
    treffer = [h for h in sicht["notes"] if "notes_mirror_dir" in h]
    assert treffer, f"der abweichende Pfad wurde verschwiegen: {sicht['notes']}"
    # And exactly once — not additionally as `default_value`.
    assert len(treffer) == 1, f"derselbe Pfad doppelt gemeldet: {treffer}"


def test_ein_modulname_ist_kein_pfad(client, make_client):
    """The counter-check, and it is the reason for this version.

    The first version reported the *field names* `module_path`/`entrypoint` across the board and
    produced
    **69 hints** on the real instance — among them “entrypoint points to
    'CodeInterpreterTool'". A hint system whose messages are nine-tenths noise
    gets skimmed over, and then it is missing at the one entry that matters.
    """
    client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={
            "name": "mit-modulname",
            "type": "notifier",
            "module_path": "tests.fake_notify",
            "entrypoint": "FakeNotifier",
        },
    )
    paket = _paket(client)

    ziel = make_client()
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()
    # Since ADR-039 the preview names a new plugin explicitly (it loads code and arrives
    # inactive) — that is a hint about the module, not the path message this is about.
    eigene = [h for h in sicht["notes"] if "mit-modulname" in h]
    assert not any("points to" in h for h in eigene), (
        f"ein Modulname wurde als Pfad gemeldet: {sicht['notes']}"
    )
    assert len(eigene) == 1 and "created inactive" in eigene[0], eigene


def test_die_nachzutragenden_geheimnisse_reisen_in_die_vorschau(client, make_client):
    """They are in the package (E1) — the preview passes them through so the operator sees them
    **before** importing and wondering why nothing answers."""
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(client, name="test-model", api_key="sehr-geheim")
    paket = _paket(client)

    ziel = make_client()
    sicht = ziel.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()
    assert sicht["secrets_to_supply"], "der fehlende Schlüssel wurde nicht durchgereicht"


# --- A broken package ---------------------------------------------------------------------------


def test_ein_verändertes_paket_wird_abgewiesen(client):
    paket = _paket(client)
    paket["objects"]["settings"].append({"key": "geschmuggelt", "value": "x"})

    sicht = client.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()
    assert sicht["valid"] is False
    assert any("Checksum" in f for f in sicht["errors"])
    # And after that nothing is dissected further — that would be guessing about a foreign file.
    assert sicht["plan"] == {}


def test_ein_fremdes_format_wird_abgewiesen(client):
    sicht = client.post(PREVIEW, headers=ADMIN_HEADERS, json={"irgendwas": 1}).json()
    assert sicht["valid"] is False
    assert sicht["errors"] and "Not a package of this kind" in sicht["errors"][0]
