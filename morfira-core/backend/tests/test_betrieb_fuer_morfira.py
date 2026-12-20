"""Core reports its operating state to Morfira (ADR-064, ADR-072).

Morfira's operations check shows Core's checks individually, without Apps getting the admin key.
The route is the status that Apps reads anyway with its own key (``act_as``). Promised:

* the ``operations`` block goes only to ``act_as`` or ``admin`` — not to an ordinary key,
  and it does not trigger a probe either;
* per check it names name, status and sentence, but not the raw data of the administration
(``data``);
* **with** network probes (embedder, models) — but from the cache: the status never waits for
  them, and probing happens at most every ``NETZPROBE_ABSTAND_S`` (ADR-072);
* the model probe calls no model (no tokens), it asks the provider's model list;
* if the information fails, the block is ``None`` — the rest of the status stays.
"""

import asyncio
import time
from datetime import UTC, datetime, timedelta

import pytest

from app.core import scheduler_state
from app.maintenance import ops
from app.pluginkernel.contracts import ReachabilityResult
from tests import fake_llm
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_openai_gateway import setup_fake_model

STATUS = "/v1/morfira/setup-status"


@pytest.fixture(autouse=True)
def frischer_prozesszustand():
    scheduler_state.reset()
    ops.netzproben_zuruecksetzen()
    yield
    scheduler_state.reset()
    ops.netzproben_zuruecksetzen()


@pytest.fixture()
def gezaehlte_proben(monkeypatch):
    """Embedder and model probe as dummies that count — and a model that does not answer."""
    aufrufe = {"embedder": 0, "llm": 0}

    async def embedder():
        aufrufe["embedder"] += 1
        return ops._check("embedder", "ok", "fake responding", key="embedderOk")

    async def modelle():
        aufrufe["llm"] += 1
        return ops._check(
            "llm", "fail", "gpt-4o-mini: no key stored", key="llmFailed", problems="p"
        )

    monkeypatch.setattr(ops, "pruefe_embedder", embedder)
    monkeypatch.setattr(ops, "pruefe_modelle", modelle)
    return aufrufe


def _apps_schluessel(client) -> dict[str, str]:
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "morfira-apps", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return {"X-API-Key": key}


def _warte_auf_probe(timeout_s: float = 5.0) -> None:
    ende = time.monotonic() + timeout_s
    while time.monotonic() < ende:
        if ops._netzlauf is not None and ops._netzlauf.done():
            return
        time.sleep(0.02)
    raise AssertionError("die Probe im Hintergrund kam nicht zum Ende")


def _je_name(betrieb: dict) -> dict[str, dict]:
    return {c["name"]: c for c in betrieb["checks"]}


def test_gewoehnlicher_schluessel_bekommt_nichts_und_stoesst_keine_probe_an(
    client, gezaehlte_proben
):
    body = client.get(STATUS, headers=API_HEADERS).json()
    assert "operations" not in body
    assert "identity" in body  # the rest of the status stays as it was
    # An ordinary key may not trigger provider calls either.
    assert ops._letzter_beginn is None
    assert ops._netzlauf is None
    assert gezaehlte_proben == {"embedder": 0, "llm": 0}


def test_apps_schluessel_bekommt_jede_pruefung_einzeln_mit_schluessel_und_rohdaten(
    client, gezaehlte_proben
):
    betrieb = client.get(STATUS, headers=_apps_schluessel(client)).json()["operations"]
    assert betrieb["status"] in {"ok", "warn", "fail"}
    je = _je_name(betrieb)
    assert {"disk", "attachments", "schedulers", "migrations", "keys"} <= set(je)
    # The network probes are there too — on the first call still without a result, never as “ok”.
    for name in ("embedder", "llm"):
        assert je[name]["status"] == "skipped"
        assert je[name]["pending"] is True
    for c in betrieb["checks"]:
        # The apps formulate the sentence from `key` + `data`; `detail` is the English fallback.
        assert c["key"]
        assert set(c) <= {"name", "status", "detail", "key", "data", "checked_at", "pending"}
    assert je["disk"]["key"] == "diskFree"
    assert je["disk"]["data"]["free_gb"] > 0
    assert je["embedder"]["key"] == "probePending"


def test_netzproben_kommen_aus_dem_zwischenspeicher(client, gezaehlte_proben):
    schluessel = _apps_schluessel(client)
    client.get(STATUS, headers=schluessel)
    _warte_auf_probe()
    assert gezaehlte_proben == {"embedder": 1, "llm": 1}

    betrieb = client.get(STATUS, headers=schluessel).json()["operations"]
    je = _je_name(betrieb)
    assert je["embedder"]["status"] == "ok"
    assert je["llm"] == {
        "name": "llm",
        "status": "fail",
        "detail": "gpt-4o-mini: no key stored",
        "key": "llmFailed",
        "data": {"problems": "p"},
        "checked_at": je["llm"]["checked_at"],
    }
    datetime.fromisoformat(je["llm"]["checked_at"])
    # A cached failure counts toward the overall status — Morfira weights it itself.
    assert betrieb["status"] == "fail"

    # Further calls within the interval do not probe again.
    for _ in range(3):
        client.get(STATUS, headers=schluessel)
    assert gezaehlte_proben == {"embedder": 1, "llm": 1}


def test_nach_dem_abstand_wird_neu_geprobt(client, gezaehlte_proben):
    schluessel = _apps_schluessel(client)
    client.get(STATUS, headers=schluessel)
    _warte_auf_probe()
    assert ops._letzter_beginn is not None
    ops._letzter_beginn -= timedelta(seconds=ops.NETZPROBE_ABSTAND_S + 1)
    client.get(STATUS, headers=schluessel)
    _warte_auf_probe()
    assert gezaehlte_proben == {"embedder": 2, "llm": 2}


def test_der_status_wartet_nicht_auf_eine_langsame_probe(client, monkeypatch):
    async def langsam():
        await asyncio.sleep(3)
        return ops._check("llm", "ok", "spät")

    monkeypatch.setattr(ops, "pruefe_modelle", langsam)
    schluessel = _apps_schluessel(client)
    beginn = time.monotonic()
    antwort = client.get(STATUS, headers=schluessel)
    assert antwort.status_code == 200
    # Apps gives the status 3 s; the probe alone would need all of it.
    assert time.monotonic() - beginn < 1.5


def test_verwaltung_bekommt_ihn_ebenfalls(client):
    assert client.get(STATUS, headers=ADMIN_HEADERS).json()["operations"] is not None


def test_frische_probe_der_verwaltung_fuellt_den_zwischenspeicher(client, gezaehlte_proben):
    """The “Betrieb” (Operations) page of the administration probes fresh (`?probe=true`); Morfira
    then reads this
    result instead of immediately probing a second time."""
    client.get("/api/v1/admin/operations/status?probe=true", headers=ADMIN_HEADERS)
    assert gezaehlte_proben == {"embedder": 1, "llm": 1}
    betrieb = client.get(STATUS, headers=_apps_schluessel(client)).json()["operations"]
    assert _je_name(betrieb)["llm"]["status"] == "fail"
    assert gezaehlte_proben == {"embedder": 1, "llm": 1}


def test_gescheiterte_auskunft_kippt_den_status_nicht(client, monkeypatch):
    async def kaputt(**_):
        raise RuntimeError("weg")

    monkeypatch.setattr(ops, "ops_status", kaputt)
    response = client.get(STATUS, headers=_apps_schluessel(client))
    assert response.status_code == 200
    assert response.json()["operations"] is None


# --- Clock and deadline, without a server ------------------------------------------------


async def test_hoechstens_eine_probe_zugleich_und_hoechstens_alle_n(gezaehlte_proben):
    jetzt = datetime(2026, 11, 15, 12, 0, tzinfo=UTC)
    assert ops.netzprobe_anstossen(jetzt) is True
    # Still running: no second one.
    assert ops.netzprobe_anstossen(jetzt) is False
    assert ops._netzlauf is not None
    await ops._netzlauf
    # Done, but within the interval: no new one.
    kurz_danach = jetzt + timedelta(seconds=ops.NETZPROBE_ABSTAND_S - 1)
    assert ops.netzprobe_anstossen(kurz_danach) is False
    assert ops.netzprobe_anstossen(jetzt + timedelta(seconds=ops.NETZPROBE_ABSTAND_S)) is True
    await ops._netzlauf
    assert gezaehlte_proben == {"embedder": 2, "llm": 2}


async def test_eine_haengende_probe_endet_an_der_frist(monkeypatch):
    async def haengt():
        await asyncio.sleep(10)
        return ops._check("llm", "ok", "never", key="x")

    async def embedder():
        return ops._check("embedder", "skipped", "No knowledge base created", key="x")

    monkeypatch.setattr(ops, "pruefe_modelle", haengt)
    monkeypatch.setattr(ops, "pruefe_embedder", embedder)
    monkeypatch.setattr(ops, "NETZPROBE_FRIST_S", 0.05)
    checks = {c.name: c for c in await ops.netzproben_jetzt()}
    assert checks["llm"].status == "fail"
    assert "No response" in checks["llm"].detail
    assert checks["llm"].key == "probeTimeout"
    assert checks["llm"].data == {"seconds": 0}


# --- The model probe calls no model (ADR-072, spike V3) -----------------------------------


def test_modellpruefung_ruft_kein_modell_auf(client, monkeypatch):
    """Until ADR-072 the operations report sent “ping” to every active model — a real,
    unbooked language-model call. A provider without a reachability probe is now unchecked."""
    setup_fake_model(client)
    body = client.get("/api/v1/admin/operations/status?probe=true", headers=ADMIN_HEADERS).json()
    llm = next(c for c in body["checks"] if c["name"] == "llm")
    assert fake_llm.call_count == 0, "die Probe hat das Modell aufgerufen"
    assert llm["status"] == "skipped"
    assert "not checkable without a language call" in llm["detail"].lower()
    assert llm["key"] == "llmNotCheckable"


@pytest.mark.parametrize(
    ("befund", "status"),
    [
        (ReachabilityResult(ok=True, detail="Anbieter kennt das Modell", listed=True), "ok"),
        (ReachabilityResult(ok=True, detail="Modellliste erreichbar"), "ok"),
        (ReachabilityResult(ok=True, detail="nicht in der Liste", listed=False), "warn"),
        (ReachabilityResult(ok=False, detail="Schlüssel abgelehnt (HTTP 401)"), "fail"),
    ],
)
def test_modellpruefung_bewertet_die_erreichbarkeit(client, monkeypatch, befund, status):
    setup_fake_model(client)

    async def erreichbar(self, model):
        return befund

    monkeypatch.setattr(fake_llm.FakeLlmProvider, "check_reachable", erreichbar, raising=False)
    body = client.get("/api/v1/admin/operations/status?probe=true", headers=ADMIN_HEADERS).json()
    llm = next(c for c in body["checks"] if c["name"] == "llm")
    assert llm["status"] == status, llm["detail"]
    assert fake_llm.call_count == 0
    if status != "ok":
        assert befund.detail in llm["detail"]
