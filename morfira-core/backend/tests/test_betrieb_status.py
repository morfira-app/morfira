"""K1/K8/K9: the operator sees the state.

The three capabilities share `/admin/operations`. What is mainly checked is what was **silent**
before: a green light despite a dead backend, a cleanup run without a trace, an invented
version number.
"""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from app.core import scheduler_state
from app.maintenance import ops
from app.maintenance.update_check import is_newer_version, parse_release_feed, parse_version
from tests.conftest import ADMIN_HEADERS

OPS = "/api/v1/admin/operations"


@pytest.fixture(autouse=True)
def frischer_prozesszustand():
    scheduler_state.reset()
    yield
    scheduler_state.reset()


# --- K8: Version and update ------------------------------------------------------------


@pytest.mark.parametrize(
    ("current", "latest", "erwartet"),
    [
        ("1.2.0", "1.2.1", True),
        ("1.2.0", "v1.3.0", True),
        ("1.3.0", "1.2.9", False),
        ("1.0.0", "1.0.0", False),
        ("1.0", "1.0.1", True),
        # No semver on a page ⇒ NEVER claim an update. `dev` is the default, and
        # `git describe --always` yields a bare SHA on an untagged state.
        ("dev", "1.0.0", False),
        ("1.0.0", "irgendwas", False),
        ("a1b2c3d", "2.0.0", False),
    ],
)
def test_versionsvergleich_ist_konservativ(current, latest, erwartet):
    assert is_newer_version(current, latest) is erwartet


def test_versionskern_erkennt_kein_semver():
    assert parse_version("1.4.2") == [1, 4, 2]
    assert parse_version("v1.4.2-rc1") == [1, 4, 2]
    assert parse_version("dev") is None
    assert parse_version("") is None


def test_feed_wird_tolerant_gelesen():
    leer = parse_release_feed(None)
    assert leer == {"latest": None, "notes": None, "published_at": None, "url": None}
    voll = parse_release_feed(
        {"tag_name": "v2.0.0", "body": "x" * 5000, "published_at": "2026-01-01", "html_url": "u"}
    )
    assert voll["latest"] == "v2.0.0"
    assert len(voll["notes"] or "") == 4000  # capped, not passed through uncapped


def test_version_kommt_aus_der_umgebung_nicht_aus_einem_literal(client):
    antwort = client.get(f"{OPS}/version", headers=ADMIN_HEADERS)
    assert antwort.status_code == 200, antwort.text
    assert antwort.json()["version"] == "dev"


def test_die_app_selbst_traegt_die_echte_version(client):
    """Not only the endpoint: `main.py` carried `version="0.1.0"` as a literal, and that was the
    only version statement of the running app (it ends up in the OpenAPI document). Anyone who only
    checks the route does not notice when the literal comes back — two truths would be one too
    many."""
    assert client.app.version == "dev"
    assert client.get("/openapi.json").json()["info"]["version"] == "dev"


def test_unerreichbarer_feed_ist_eine_antwort_kein_fehler(client, monkeypatch):
    """An on-prem installation often has no way out, and the repo is private."""
    import app.maintenance.update_check as uc

    class KaputterClient:
        def __init__(self, *a, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, *a, **kw):
            raise OSError("Name or service not known")

    monkeypatch.setattr(uc.httpx, "AsyncClient", KaputterClient)

    antwort = client.get(f"{OPS}/update-check", headers=ADMIN_HEADERS)
    assert antwort.status_code == 200, antwort.text
    body = antwort.json()
    assert body["update_available"] is False
    assert "nicht erreichbar" in body["feed_error"]
    assert body["current"] == "dev"


def test_betriebsauskunft_braucht_den_admin_schluessel(client):
    for pfad in ("/status", "/version", "/update-check", "/cleanup"):
        assert client.get(f"{OPS}{pfad}").status_code == 401, pfad
    assert client.post(f"{OPS}/cleanup/run").status_code == 401


# --- K9: Make cleanup visible ----------------------------------------------------------


def test_jeder_lauf_hinterlaesst_eine_spur_auch_der_leere(client):
    """Before: `if any(counts.values()): logger.info(...)`. A run without deletions could not be
    told apart from a run that did not take place."""
    vorher = len(client.get(f"{OPS}/cleanup", headers=ADMIN_HEADERS).json()["runs"])

    antwort = client.post(f"{OPS}/cleanup/run", headers=ADMIN_HEADERS)
    assert antwort.status_code == 200, antwort.text
    assert antwort.json()["removed_total"] == 0  # fresh DB — nothing to delete

    nachher = client.get(f"{OPS}/cleanup", headers=ADMIN_HEADERS).json()
    assert len(nachher["runs"]) == vorher + 1
    lauf = nachher["runs"][0]
    assert lauf["status"] == "done"
    assert lauf["trigger"] == "manual"  # triggered by hand is to be read differently from scheduled
    assert lauf["finished_at"] is not None
    assert lauf["error"] is None
    # The counters are there, even if they are zero.
    assert set(lauf["counts"]) >= {"chat_history", "api_log", "agent_runs", "approvals"}


def test_cleanup_status_nennt_fristen_und_abdeckung(client):
    body = client.get(f"{OPS}/cleanup", headers=ADMIN_HEADERS).json()
    assert body["interval_hours"] == 24
    assert body["retention_days"]["log_retention_days"] == 90
    tabellen = {job["table"] for job in body["coverage"]}
    assert {"chat_history", "api_log", "agent_runs"} <= tabellen


def test_ein_gescheiterter_lauf_wird_als_gescheitert_protokolliert(client, monkeypatch):
    import app.maintenance.cleanup as cl

    async def platzt():
        raise RuntimeError("deadlock detected")

    monkeypatch.setattr(cl, "_cleanup_ausfuehren", platzt)

    antwort = client.post(f"{OPS}/cleanup/run", headers=ADMIN_HEADERS)
    assert antwort.status_code == 500  # the caller learns of it

    läufe = client.get(f"{OPS}/cleanup", headers=ADMIN_HEADERS).json()["runs"]
    assert läufe[0]["status"] == "failed"
    assert "deadlock" in läufe[0]["error"]


async def test_die_schleife_wartet_vor_dem_ersten_lauf_nur_kurz(monkeypatch):
    """The bugfix that K9 first made visible.

    Before, `await asyncio.sleep(intervall)` stood **before** `run_cleanup()`: after every start,
    24 hours lay ahead of the first run. An instance that restarts daily never cleaned up — and
    since
    a run without deletions logged nothing at all, nobody noticed.

    Running immediately would be overshooting in the other direction (at startup the core loads
    plugins and applies migrations); so the order is checked: wait briefly,
    work, then the full interval.
    """
    import app.maintenance.cleanup as cl

    geschlafen: list[float] = []
    läufe: list[str] = []

    async def sleep_aufzeichnen(s):
        geschlafen.append(s)
        if len(geschlafen) >= 2:
            raise asyncio.CancelledError  # leave the loop after one round

    async def lauf_aufzeichnen(trigger="schedule"):
        läufe.append(trigger)
        return {}

    monkeypatch.setattr(cl.asyncio, "sleep", sleep_aufzeichnen)
    monkeypatch.setattr(cl, "run_cleanup", lauf_aufzeichnen)

    with pytest.raises(asyncio.CancelledError):
        await cl.cleanup_loop()

    assert geschlafen[0] == cl.CLEANUP_STARTVERZOEGERUNG_S
    assert geschlafen[0] < 5 * 60, "die erste Wartezeit darf keine Stunden sein"
    assert läufe == ["schedule"], "nach der kurzen Wartezeit muss gearbeitet worden sein"
    assert geschlafen[1] == 24 * 3600, "danach das volle Intervall"


# --- K1: State beyond the database -----------------------------------------------------


def test_status_prueft_mehr_als_die_datenbank(client):
    antwort = client.get(f"{OPS}/status?probe=false", headers=ADMIN_HEADERS)
    assert antwort.status_code == 200, antwort.text
    body = antwort.json()
    namen = {c["name"] for c in body["checks"]}
    # Exactly the things that previously showed a green light although they were broken.
    assert {"disk", "schedulers", "migrations"} <= namen
    assert body["status"] in {"ok", "warn", "fail"}


def test_platte_meldet_zahlen(client):
    check = ops.pruefe_platte("/")
    assert check.name == "disk"
    assert check.data is not None
    assert check.data["free_bytes"] > 0
    assert 0 <= check.data["free_percent"] <= 100


def test_volle_platte_ist_kein_ok(monkeypatch):
    """The threshold must take effect — otherwise the check is mere decoration."""
    import shutil

    class Usage:
        total = 100 * 1024**3
        free = 2 * 1024**3  # 2 %
        used = total - free

    monkeypatch.setattr(shutil, "disk_usage", lambda _p: Usage)
    assert ops.pruefe_platte("/").status == "fail"

    Usage.free = 8 * 1024**3  # 8 % → Warnung
    assert ops.pruefe_platte("/").status == "warn"

    Usage.free = 50 * 1024**3
    assert ops.pruefe_platte("/").status == "ok"


def test_eine_haengende_schleife_faellt_auf(client):
    """The core of K1: Before, there was NO timestamp — a dead loop and a quiet
    installation looked the same."""
    for name in ops.SCHLEIFEN:
        scheduler_state.tick(name)
    assert ops.pruefe_schleifen().status == "ok"

    # Shift one tick into the past — further than interval × tolerance.
    alt = datetime.now(UTC) - timedelta(days=30)
    scheduler_state._ticks["sync"] = scheduler_state.SchedulerTick(last_tick_at=alt, ticks=1)
    check = ops.pruefe_schleifen()
    assert check.status == "fail"
    assert "sync" in check.detail
    assert check.key == "schedulersOverdue"
    assert check.data is not None
    assert check.data["names"] == "sync"
    assert check.data is not None
    assert check.data["loops"]["sync"]["healthy"] is False


def test_ohne_tick_ist_es_eine_warnung_kein_alarm(client):
    """Right after the start nothing has ticked yet. That is normal and must not look like an
    outage — a guard with false alarms gets switched off."""
    scheduler_state.reset()
    check = ops.pruefe_schleifen()
    assert check.status == "warn"
    assert "restart" in check.detail
    assert check.key == "schedulersNoTickYet"


def test_migrationspruefung_ist_unter_sqlite_nicht_anwendbar(client):
    """Nobody ever read `alembic_version`. Under SQLite the schema is created via `create_all`
    (`db/database.py`) — where Alembic does not run, there can be no backlog. Reporting that as
    `fail`
    would be a false alarm in every test run and every dev instance."""
    body = client.get(f"{OPS}/status?probe=false", headers=ADMIN_HEADERS).json()
    check = next(c for c in body["checks"] if c["name"] == "migrations")
    assert check["status"] == "skipped"
    assert "SQLite" in check["detail"]
    assert check["key"] == "migrationsSqlite"


def test_netzproben_lassen_sich_abschalten(client):
    """The dashboard banner should stay cheap; the probes cost real network calls."""
    ohne = client.get(f"{OPS}/status?probe=false", headers=ADMIN_HEADERS).json()
    assert {"embedder", "llm"} & {c["name"] for c in ohne["checks"]} == set()

    mit = client.get(f"{OPS}/status?probe=true", headers=ADMIN_HEADERS).json()
    assert {"embedder", "llm"} <= {c["name"] for c in mit["checks"]}


def test_ohne_modell_ist_es_skipped_nicht_ok(client):
    """What could not be checked must not be reported as “in order"."""
    body = client.get(f"{OPS}/status?probe=true", headers=ADMIN_HEADERS).json()
    llm = next(c for c in body["checks"] if c["name"] == "llm")
    assert llm["status"] == "skipped"
    # And a `skipped` does not pull the overall light down.
    assert body["status"] in {"ok", "warn"}


# --- The embedder probe needs the options of the collection ----------------------------


def test_embedder_probe_schickt_die_optionen_der_collection(client, monkeypatch):
    """The second live finding: the probe called `probe_embedder(name, {})` with **empty** options.

    The installation's embedder (`litellm_embeddings`), however, requires `model`, and so the
    operations report said “does not respond” about an embedder that ran flawlessly — a false alarm,
    exactly what makes an operations page unusable. The options are stored per collection
    (`collections.embedder_options`, ADR-022) and must travel along.

    No test found this: without a knowledge base set up, the check is `skipped`.
    """
    import tests.fake_embedder as fe
    from tests.test_tool_calling import register_plugin

    register_plugin(client, "fake-embedder", "embedder", "tests.fake_embedder", "FakeEmbedder")
    # EXACTLY ONE collection, pinned to an option without which the embedder fails — just as
    # `litellm_embeddings` fails without `model`. A second one without options would rightly make
    # the probe
    # fail and dilute the point of this test.
    angelegt = client.post(
        "/api/v1/admin/collections",
        headers=ADMIN_HEADERS,
        json={
            "name": "mit-optionen",
            "embedder_plugin": "fake-embedder",
            "embedding_dim": 8,
            "embedder_options": {"dim": 8, "pflicht": "da"},
            "chunk_size": 200,
            "chunk_overlap": 20,
        },
    )
    assert angelegt.status_code == 201, angelegt.text

    gesehen: list[dict] = []
    original = fe.FakeEmbedder.embed

    async def verlangt_option(self, texts, options):
        gesehen.append(dict(options or {}))
        if "pflicht" not in (options or {}):
            raise ValueError("embedder option 'pflicht' is required")
        return await original(self, texts, options)

    monkeypatch.setattr(fe.FakeEmbedder, "embed", verlangt_option)

    body = client.get(f"{OPS}/status?probe=true", headers=ADMIN_HEADERS).json()
    check = next(c for c in body["checks"] if c["name"] == "embedder")

    assert gesehen, "die Probe hat den Embedder gar nicht angesprochen"
    assert gesehen[0].get("pflicht") == "da", (
        f"die Optionen der Collection kamen nicht an: {gesehen[0]}"
    )
    assert check["status"] == "ok", check["detail"]


# --- Datei-Ablage (2026-10-05) ----------------------------------------------------------


def test_ablage_ok_wenn_core_hineinschreiben_darf(client, tmp_path, monkeypatch):
    from app.db.settings_service import get_settings_service

    monkeypatch.setattr(
        get_settings_service(),
        "get_str",
        lambda key, default="": str(tmp_path / "anh") if key == "attachment_dir" else default,
    )
    check = ops.pruefe_ablage()
    assert check.status == "ok"
    assert not (tmp_path / "anh" / ".schreibprobe").exists()  # the probe does not stay behind


def test_ablage_meldet_fehlendes_schreibrecht(client, tmp_path, monkeypatch):
    """The live case: the volume belonged to root, Core runs without root — no attachment could be
    saved, and the light stood on green."""
    from pathlib import Path

    from app.db.settings_service import get_settings_service

    monkeypatch.setattr(
        get_settings_service(),
        "get_str",
        lambda key, default="": str(tmp_path / "anh") if key == "attachment_dir" else default,
    )

    def verboten(self, *args, **kwargs):  # noqa: ANN001, ANN002, ANN003
        raise PermissionError(13, "Permission denied")

    monkeypatch.setattr(Path, "mkdir", verboten)
    check = ops.pruefe_ablage()
    assert check.status == "fail"
    assert "Permission denied" in check.detail
    assert check.key == "attachmentsNotWritable"
    assert check.data is not None and check.data["error"] == "Permission denied"


def test_ablage_wird_uebersprungen_wenn_sie_nicht_auf_der_platte_liegt(client, monkeypatch):
    from app.db.settings_service import get_settings_service

    monkeypatch.setattr(
        get_settings_service(),
        "get_str",
        lambda key, default="": "s3" if key == "attachment_store" else default,
    )
    assert ops.pruefe_ablage().status == "skipped"
