"""K7 phase 1: the configuration as a package.

Three promises that the package must keep and that are recorded here:

1. **No secrets** (E1) — and honest about which ones are missing.
2. **No identifiers** — references travel as names, otherwise they point into the void on the target
instance.
3. **No drift** — whoever adds a column or a reference gets it without doing anything.
"""

import pytest

from app.db import models
from app.maintenance import config_export as cx
from tests.conftest import ADMIN_HEADERS

OPS = "/api/v1/admin/operations"


def _baue_konfiguration(client) -> None:
    from tests.test_openai_gateway import setup_fake_model

    setup_fake_model(client, name="test-model", api_key="sehr-geheim")
    client.post(
        "/api/v1/admin/agents",
        headers=ADMIN_HEADERS,
        json={"name": "berater", "model": "test-model", "profile_md": "Profil"},
    )
    client.post(
        "/api/v1/admin/setups",
        headers=ADMIN_HEADERS,
        json={
            "slug": "beratung",
            "name": "Beratung",
            "mode": "agent",
            "model": "test-model",
            "root_agent": "berater",
            "prompts": [{"type": "system", "content": "Sei knapp."}],
        },
    )


# --- The form of the package -------------------------------------------------------------


def test_das_paket_sagt_was_es_ist(client):
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    assert paket[cx.FORMAT] == cx.FORMAT_VERSION
    assert paket["exported_at"]
    assert paket["source_version"] == "dev"
    assert "objects" in paket and "secrets_to_supply" in paket


def test_die_pruefsumme_faengt_eine_veraenderung(client):
    """It proves integrity, not origin — the damaged transport is meant,
    not ill will."""
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    assert cx.pruefe_paket(paket) == []

    paket["objects"]["settings"].append({"key": "geschmuggelt", "value": "x"})
    fehler = cx.pruefe_paket(paket)
    assert any("Checksum" in f for f in fehler), fehler


def test_ein_fremdes_format_wird_abgewiesen():
    fehler = cx.pruefe_paket({"irgendwas": 1, "objects": {}})
    assert fehler and "Not a package of this kind" in fehler[0]
    # And after that there is no further guessing.
    assert len(fehler) == 1


def test_ein_unbekannter_objekttyp_faellt_auf(client):
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    paket["objects"]["fremde_tabelle"] = []
    paket["checksum"] = cx.checksumme({k: paket[k] for k in ("objects", "secrets_to_supply")})
    fehler = cx.pruefe_paket(paket)
    assert any("Unknown object type" in f for f in fehler), fehler


def test_der_export_braucht_den_admin_schluessel(client):
    assert client.get(f"{OPS}/config-export").status_code == 401


# --- Promise 1: no secrets ------------------------------------------------------------------


def test_kein_geheimnis_reist_mit(client):
    """The promise on which passing it on rests (E1).

    What is checked is the **value**, not the field name: `api_key_encrypted` is very much in the
    package
    — in `secrets_to_supply`, as the name of what is to be supplied. That is the difference
    between “a key is missing here" and “here it is".
    """
    _baue_konfiguration(client)
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    import json as json_modul

    objekte = json_modul.dumps(paket["objects"], ensure_ascii=False)
    assert "sehr-geheim" not in objekte, "ein Geheimnis stand im Paket"
    # Not the ciphertext either — on the target instance it would be useless and here only ballast.
    assert "gAAAAA" not in objekte, "ein Fernet-Token stand im Paket"
    assert "_encrypted" not in objekte, "eine Geheimnis-Spalte wurde mitexportiert"

    # Counter-check: the model itself is there — only without its key.
    modell = next(m for m in paket["objects"]["llm_models"] if m["name"] == "test-model")
    assert modell["litellm_model"] == "fake/model"


def test_das_paket_sagt_welche_geheimnisse_fehlen(client):
    """Without this list the import would be “done" and the setup dead — the operator would have to
    search for what to supply."""
    _baue_konfiguration(client)
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()

    fehlend = paket["secrets_to_supply"]
    assert fehlend, "kein Hinweis auf das fehlende Modell-Geheimnis"
    eintrag = next(e for e in fehlend if e["object"] == "llm_models")
    assert eintrag["key"] == "test-model"
    assert eintrag["field"] == "api_key_encrypted"


def test_ohne_geheimnisse_ist_die_liste_leer(client):
    """Counter-check: the list counts real cases, not every entry."""
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    assert paket["secrets_to_supply"] == []


# --- Promise 2: no identifiers ---------------------------------------------------------------


def test_keine_kennung_reist_mit(client):
    """A UUID in a **reference** points into the void on the target instance — exactly the error
    Apps had for years with `httpConnectorId` (ADR 0156).

    What is checked are the reference fields, **not every string**. The first version searched for
    the
    UUID pattern in the whole package and would have been red on the real instance: there
    `notes_mirror_dir` held a directory path that happened to contain a UUID. A guard that
    blames a legitimate value gets switched off — and then it is missing in the real case.
    """
    import re

    _baue_konfiguration(client)
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    uuid_muster = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

    treffer: list[str] = []
    for eintrag in cx.EXPORT_OBJEKTE:
        tabelle = eintrag.modell.__tablename__
        verweis_felder = {
            (s[:-3] if s.endswith("_id") else s) for s in cx._verweise(eintrag.modell)
        }
        for zeile in paket["objects"].get(tabelle, []):
            for feld in verweis_felder:
                wert = zeile.get(feld)
                if isinstance(wert, str) and uuid_muster.match(wert):
                    treffer.append(f"{tabelle}.{feld} = {wert}")
    assert treffer == [], f"Verweise als Kennung statt als Name: {treffer}"


def test_verweise_reisen_als_namen(client):
    _baue_konfiguration(client)
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()

    setup = next(s for s in paket["objects"]["setups"] if s["slug"] == "beratung")
    assert setup["model"] == "test-model"
    assert setup["root_agent"] == "berater"

    agent = next(a for a in paket["objects"]["agents"] if a["name"] == "berater")
    assert agent["model"] == "test-model"
    assert agent["parent_agent"] is None


def test_zuordnungen_reisen_verschachtelt(client):
    """A prompt belongs to its setup — the relationship lies in the nesting, not in
    a repeated identifier."""
    _baue_konfiguration(client)
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()

    setup = next(s for s in paket["objects"]["setups"] if s["slug"] == "beratung")
    prompts = setup["setup_prompts"]
    assert len(prompts) == 1
    assert prompts[0]["content"] == "Sei knapp."
    assert "setup" not in prompts[0], "die Elternbeziehung wurde doppelt genannt"


# --- Promise 3: no drift ----------------------------------------------------------------------


def test_die_reihenfolge_haelt_die_abhaengigkeiten_ein():
    """**The guard against the typed list.** `EXPORT_OBJEKTE` is written out so that a
    reader sees it — but it must follow the topological order from the foreign keys.

    Spike V2 showed that the naive graph overlooks the **roots** (`collections`,
    `llm_models` refer to nothing). Here the written-out order is held against the
    real dependencies.
    """
    platz = {e.modell.__tablename__: i for i, e in enumerate(cx.EXPORT_OBJEKTE)}
    verstoesse = []
    for eintrag in cx.EXPORT_OBJEKTE:
        tabelle = eintrag.modell.__tablename__
        for _spalte, ziel in cx._verweise(eintrag.modell).items():
            if ziel == tabelle or ziel not in platz:
                continue  # self-reference (parent agent) and targets outside the package
            if platz[ziel] > platz[tabelle]:
                verstoesse.append(f"{ziel} muss vor {tabelle} stehen")
    assert verstoesse == [], verstoesse


def test_jedes_exportierte_objekt_hat_einen_natuerlichen_schluessel():
    """Without it a reference could not travel as a name."""
    ohne = [
        e.modell.__tablename__
        for e in cx.EXPORT_OBJEKTE
        if e.schluessel not in {c.name for c in e.modell.__table__.columns}
    ]
    assert ohne == [], ohne


def test_abgleichbar_heisst_wirklich_eindeutig():
    """**The guard that was missing.**

    The first version only checked whether the key *column exists*. That made three objects
    count as reconcilable whose key is not unique at all — and live, two
    budgets with the name `'None'` reported themselves as new, although the preview ran against the
    **same** instance.
    An import would have doubled them on every run.

    What is checked now is the property that matters: primary key, `unique` column or
    unique constraint — and not nullable.
    """
    falsch: list[str] = []
    for eintrag in cx.EXPORT_OBJEKTE:
        if not eintrag.abgleichbar:
            continue
        tabelle = eintrag.modell.__table__
        spalte = tabelle.columns.get(eintrag.schluessel)
        assert spalte is not None, f"{tabelle.name}.{eintrag.schluessel} gibt es nicht"

        eindeutig = (
            spalte.primary_key
            or bool(spalte.unique)
            or any(
                set(c.columns.keys()) == {eintrag.schluessel}
                for c in tabelle.constraints
                if c.__class__.__name__ == "UniqueConstraint"
            )
        )
        if not eindeutig:
            falsch.append(f"{tabelle.name}.{eintrag.schluessel} ist nicht eindeutig")
        if spalte.nullable:
            falsch.append(f"{tabelle.name}.{eintrag.schluessel} darf NULL sein")
    assert falsch == [], falsch


def test_nicht_abgleichbare_objekte_reisen_trotzdem_mit(client):
    """Leaving them out would be the second-worst solution: for a support bundle “which
    limits apply here?" is one of the most useful pieces of information."""
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    for eintrag in cx.EXPORT_OBJEKTE:
        if not eintrag.abgleichbar:
            assert eintrag.modell.__tablename__ in paket["objects"], (
                f"{eintrag.modell.__tablename__} fehlt im Paket"
            )


def test_laufzeitdaten_sind_nicht_dabei():
    """`agent_runs` hangs on the same table as `agent_prompts` and still does not belong in the
    package — exactly why the list is a decision and not a heuristic."""
    im_paket = {e.modell.__tablename__ for e in cx.EXPORT_OBJEKTE}
    for kind in (k for e in cx.EXPORT_OBJEKTE for k in e.kinder):
        im_paket.add(kind.__tablename__)

    for laufzeit in ("agent_runs", "agent_memory", "api_log", "audit_log", "chat_history"):
        assert laufzeit not in im_paket, f"{laufzeit} sind Laufzeitdaten"


def test_eine_neue_spalte_reist_ohne_zutun(client):
    """The core of spike V2: serialization reads the model, not a list.

    Checked on a column that was only recently added (`data_sources.last_error` from K4) —
    it is in `NIE` because it is runtime state, and that is a **deliberate** exception,
    not a forgotten one.
    """
    spalten = {c.name for c in models.Setting.__table__.columns}
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    beispiel = paket["objects"]["settings"][0]

    erwartet = spalten - cx.NIE
    fehlend = erwartet - set(beispiel)
    assert fehlend == set(), f"Spalten, die der Export verliert: {sorted(fehlend)}"


@pytest.mark.parametrize("tabelle", ["settings", "plugins", "llm_models", "setups", "agents"])
def test_jeder_objekttyp_ist_im_paket(client, tabelle):
    """The empty ones too: a missing key could not be told apart at import from
    “nothing present"."""
    paket = client.get(f"{OPS}/config-export", headers=ADMIN_HEADERS).json()
    assert tabelle in paket["objects"], f"{tabelle} fehlt im Paket"
    assert isinstance(paket["objects"][tabelle], list)
