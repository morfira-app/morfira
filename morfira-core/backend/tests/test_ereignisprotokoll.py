"""ADR-073: Every core event is logged, Morfira picks it up and delivers it itself.

Before, an event lived only as long as the
call to `emit_event`: without a channel — the normal case on the instance — nobody saw an
approval request. What is checked:

* every `emit_event` writes a row, **even without a channel**, and a broken log does not hold up
  delivery to channels;
* ``GET /v1/morfira/events`` only for ``act_as``/``admin``, idempotent via the marker, in pages
  without gaps, unfinished rows wait;
* ``GET /v1/morfira/notifications`` names channels without configuration and all core events;
* retention cleans up old rows;
* the Core rejects new `smtp` channels (`NOTIFIER_DEPRECATED`), `webhook` stays;
* the operating state names the dispatch without login (F3).
"""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from app.autonomy import event_log, events
from tests import fake_notify
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_tool_calling import register_plugin

EVENTS_URL = "/v1/morfira/events"
ROUTES_URL = "/v1/morfira/notifications"


@pytest.fixture(autouse=True)
def sofort_abholbar(monkeypatch):
    """In the test every event can be picked up immediately (in operation only after
    `SETTLE_SECONDS`)."""
    monkeypatch.setattr(event_log, "SETTLE_SECONDS", 0)


def _apps_schluessel(client) -> dict[str, str]:
    key = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "morfira-apps", "scopes": ["api", "act_as"]},
    ).json()["key"]
    return {"X-API-Key": key}


def _zeilen() -> list[tuple[str, dict]]:
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import EventLog

    async def lesen() -> list[tuple[str, dict]]:
        async with get_session_factory()() as session:
            rows = (await session.execute(select(EventLog).order_by(EventLog.id))).scalars().all()
        return [(r.event, dict(r.payload or {})) for r in rows]

    return asyncio.run(lesen())


# ── Every event is in the log ───────────────────────────────────────────────────────────────


def test_ein_ereignis_ohne_kanal_steht_im_protokoll(client):
    assert client.get("/api/v1/admin/channels", headers=ADMIN_HEADERS).json() == []
    asyncio.run(events.emit_event(events.EVENT_RUN_FAILED, {"agent": "a", "error": "x" * 5000}))
    zeilen = _zeilen()
    assert [e for e, _ in zeilen] == ["run.failed"]
    # Shortened: an event is a message, not an archive.
    assert len(zeilen[0][1]["error"]) == 1000


def test_eine_genehmigungsanfrage_landet_im_protokoll(client):
    """The core of the phase: an approval must reach a human — even without a channel."""
    from app.autonomy.approvals import request_approval

    approval_id = asyncio.run(request_approval("agent:buchhalter", "email_send", {"to": "x"}))
    zeilen = _zeilen()
    assert (
        "approval.requested",
        {
            "approval_id": approval_id,
            "requester": "agent:buchhalter",
            "action_type": "email_send",
        },
    ) in zeilen


def test_ein_kaputtes_protokoll_haelt_den_kanal_nicht_auf(client, monkeypatch):
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": "alle", "plugin": "fake-notifier", "events": ["*"]},
    )

    def platzt(_payload):
        raise RuntimeError("Platte voll")

    monkeypatch.setattr(event_log, "_kuerzen", platzt)
    asyncio.run(events.emit_event(events.EVENT_SYNC_FAILED, {"source": "postfach"}))
    assert [e for e, _, _ in fake_notify.notified] == ["sync.failed"]
    assert _zeilen() == []


def test_kern_ereignisse_sind_alle_konstanten_ausser_dem_test():
    konstanten = {
        getattr(events, n) for n in dir(events) if n.startswith("EVENT_") and n != "EVENT_TEST"
    }
    assert set(events.KERN_EREIGNISSE) == konstanten
    assert events.EVENT_TEST not in events.KERN_EREIGNISSE
    assert len(events.KERN_EREIGNISSE) >= 10


# ── Pickup by Morfira ──────────────────────────────────────────────────────────────────────


def test_abholung_nur_fuer_morfira_und_verwaltung(client):
    antwort = client.get(EVENTS_URL, headers=API_HEADERS)
    assert antwort.status_code == 403
    assert antwort.json()["code"] == "EVENT_EXPORT_FORBIDDEN"
    assert client.get(EVENTS_URL, headers=_apps_schluessel(client)).status_code == 200
    assert client.get(EVENTS_URL, headers=ADMIN_HEADERS).status_code == 200
    assert client.get(ROUTES_URL, headers=API_HEADERS).status_code == 403
    assert client.get(ROUTES_URL, headers=ADMIN_HEADERS).status_code == 200


def test_abholung_ist_idempotent_und_die_marke_wandert(client):
    morfira = _apps_schluessel(client)
    asyncio.run(events.emit_event(events.EVENT_PLUGIN_LOAD_FAILED, {"plugin": "ocr"}))
    asyncio.run(events.emit_event(events.EVENT_BUDGET_EXHAUSTED, {"scope_type": "global"}))

    erste = client.get(EVENTS_URL, headers=morfira).json()
    assert [e["event"] for e in erste["events"]] == ["plugin.load_failed", "budget.exhausted"]
    assert erste["events"][0]["payload"] == {"plugin": "ocr"}
    assert erste["next"] == erste["events"][-1]["id"] == erste["latest"]
    assert erste["more"] is False
    assert datetime.fromisoformat(erste["events"][0]["created_at"]).tzinfo is not None

    # The same marker delivers the same, the new one nothing.
    assert client.get(EVENTS_URL, headers=morfira).json()["events"] == erste["events"]
    zweite = client.get(EVENTS_URL, params={"after": erste["next"]}, headers=morfira).json()
    assert zweite["events"] == [] and zweite["next"] == erste["next"]


def test_abholung_in_seiten_ohne_luecke_und_ohne_doppel(client):
    for i in range(5):
        asyncio.run(events.emit_event(events.EVENT_RUN_FAILED, {"agent": f"a{i}"}))
    gesehen: list[str] = []
    marke = 0
    for _ in range(10):
        seite = client.get(
            EVENTS_URL, params={"after": marke, "limit": 2}, headers=ADMIN_HEADERS
        ).json()
        gesehen += [e["payload"]["agent"] for e in seite["events"]]
        marke = seite["next"]
        if not seite["more"]:
            break
    assert gesehen == [f"a{i}" for i in range(5)]


def test_unfertige_ereignisse_warten(client, monkeypatch):
    monkeypatch.setattr(event_log, "SETTLE_SECONDS", 3600)
    asyncio.run(events.emit_event(events.EVENT_RUN_FAILED, {"agent": "a"}))
    assert client.get(EVENTS_URL, headers=ADMIN_HEADERS).json()["events"] == []


def test_kanaele_ohne_konfiguration_und_alle_ereignisse(client):
    client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={
            "name": "hook",
            "plugin": "webhook",
            "config": {"url": "http://intern.local/geheim"},
            "events": ["run.failed"],
        },
    )
    antwort = client.get(ROUTES_URL, headers=ADMIN_HEADERS).json()
    assert antwort["channels"] == [
        {"name": "hook", "plugin": "webhook", "events": ["run.failed"], "active": True}
    ]
    assert "geheim" not in str(antwort)
    assert set(antwort["events"]) == set(events.KERN_EREIGNISSE)
    assert antwort["rules"] == []


# ── Aufbewahrung ─────────────────────────────────────────────────────────────────────────────


def test_aufbewahrung_raeumt_alte_zeilen_ab(client):
    from sqlalchemy import update

    import app.maintenance.cleanup as cl
    from app.db.database import get_session_factory
    from app.db.models import EventLog

    asyncio.run(events.emit_event(events.EVENT_RUN_FAILED, {"agent": "alt"}))
    asyncio.run(events.emit_event(events.EVENT_RUN_FAILED, {"agent": "neu"}))

    async def altern() -> None:
        async with get_session_factory()() as session:
            await session.execute(
                update(EventLog)
                .where(EventLog.id == 1)
                .values(created_at=datetime.now(UTC) - timedelta(days=31))
            )
            await session.commit()

    asyncio.run(altern())
    zaehler = asyncio.run(cl.run_cleanup(trigger="manual"))
    assert zaehler["event_log"] == 1
    assert [p["agent"] for _, p in _zeilen()] == ["neu"]
    assert {"table": "event_log", "setting": "event_log_retention_days"} in cl.describe_jobs()


# ── smtp is deprecated (E6 a), F3 in the operating state ───────────────────────────────────


def test_neuer_smtp_kanal_wird_abgelehnt_webhook_bleibt(client):
    abgelehnt = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": "post", "plugin": "smtp", "config": {"to": "a@b.de", "host": "mail"}},
    )
    assert abgelehnt.status_code == 422, abgelehnt.text
    assert abgelehnt.json()["code"] == "NOTIFIER_DEPRECATED"
    assert "Morfira" in abgelehnt.json()["message"]
    assert client.get("/api/v1/admin/channels", headers=ADMIN_HEADERS).json() == []

    angelegt = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": "hook", "plugin": "webhook", "config": {"url": "http://h.local/x"}},
    )
    assert angelegt.status_code == 201, angelegt.text


async def test_betriebszustand_nennt_versand_ohne_anmeldung(client):
    from sqlalchemy import update

    from app.db.database import get_session_factory
    from app.db.models import Plugin
    from app.db.settings_service import get_settings_service
    from app.maintenance import ops

    async with get_session_factory()() as session:
        await session.execute(
            update(Plugin).where(Plugin.name == "email_send").values(active=False)
        )
        await session.commit()
    ruhig = await ops.pruefe_smtp()
    assert ruhig.status == "ok"

    async with get_session_factory()() as session:
        await session.execute(update(Plugin).where(Plugin.name == "email_send").values(active=True))
        await session.commit()
    settings = get_settings_service()
    await settings.set("smtp_host", "mail.firma.de")
    laut = await ops.pruefe_smtp()
    assert laut.status == "warn"
    assert "without login" in laut.detail and "mail.firma.de" in laut.detail
    assert laut.key == "smtpToolActive"
    assert laut.data is not None and laut.data["host"] == "mail.firma.de"

    stand = await ops.ops_status(probe_netz=False)
    assert "smtp" in {c["name"] for c in stand["checks"]}


def test_morfira_ordnet_jedes_kern_ereignis_zu():
    """Counterpart to the guard in Apps (`core-ereignisse.test.ts`): whoever adds an event here
    also gets a red run in the Core gate as long as Morfira does not map it — the list
    `CORE_EREIGNIS_BEHANDLUNG` is in `@morfira/zod-schemas` (ADR-073, Apps ADR 0465)."""
    import re
    from pathlib import Path

    liste = (
        Path(events.__file__).resolve().parents[4]
        / "morfira-apps/packages/zod-schemas/src/benachrichtigungen.ts"
    ).read_text(encoding="utf-8")
    block = liste.split("CORE_EREIGNIS_BEHANDLUNG")[1].split("};")[0]
    zugeordnet = set(re.findall(r"'([a-z_]+\.[a-z_]+)':", block))
    assert zugeordnet == set(events.KERN_EREIGNISSE)
