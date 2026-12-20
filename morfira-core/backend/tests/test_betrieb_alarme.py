"""K4: the four states that trigger a warning.

The event bus was fully in place — channels, rules, notifier plugins, admin UI. What was missing
were the **triggers**: `run.failed` and `sync.completed` had been in the list since ADR-009 and
fired nowhere. For plugin load failures and failed migrations there were not even constants.

An event that never fires is a promise nobody keeps — exactly what these tests
prevent.
"""

import uuid

import pytest

from app.autonomy import events
from tests import fake_notify
from tests.conftest import ADMIN_HEADERS
from tests.test_tool_calling import register_plugin


def _kanal(client, name: str = "alle") -> None:
    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    antwort = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={"name": name, "plugin": "fake-notifier", "events": ["*"]},
    )
    assert antwort.status_code == 201, antwort.text


def _gemeldet(name: str) -> list[dict]:
    return [payload for event, payload, _ in fake_notify.notified if event == name]


# --- The constants themselves -----------------------------------------------------------


def test_jedes_kern_ereignis_hat_einen_auslöser():
    """The actual finding of K4, as a guard.

    The source is checked: every `EVENT_*` constant must be **fired** somewhere. Two
    of seven did not do that — they had been there since ADR-009, waiting. If a new
    constant is added without anyone triggering it, this fails.
    """
    from pathlib import Path

    wurzel = Path(events.__file__).resolve().parents[2] / "app"
    quelltext = "\n".join(p.read_text(encoding="utf-8") for p in wurzel.rglob("*.py"))
    konstanten = [n for n in dir(events) if n.startswith("EVENT_")]
    assert len(konstanten) >= 7, "die Ereignisliste ist geschrumpft — Absicht?"

    # Every constant appears at least once: in its own assignment. Anyone who also
    # **uses** it appears more often. An import without use would already have been caught by the
    # linter.
    ohne_auslöser = [n for n in konstanten if quelltext.count(n) < 2]
    assert ohne_auslöser == [], (
        f"Ereignisse ohne Auslöser: {ohne_auslöser} — eine Konstante, die nie gefeuert wird, "
        "ist eine Zusage, die niemand einlöst"
    )


# --- sync.completed / sync.failed -------------------------------------------------------


async def test_ein_gescheiterter_sync_meldet_sich(client, monkeypatch):
    import app.knowledge.sync as sync

    _kanal(client)

    async def platzt(_source_id):
        raise RuntimeError("IMAP: connection refused")

    monkeypatch.setattr(sync, "sync_source", platzt)
    quelle = uuid.uuid4()
    await sync._melde_sync_fehler(quelle, "postfach", "IMAP: connection refused")

    treffer = _gemeldet("sync.failed")
    assert len(treffer) == 1, "der Fehlschlag wurde nicht gemeldet"
    assert treffer[0]["source"] == "postfach"
    assert "connection refused" in treffer[0]["error"]


async def test_dieselbe_stoerung_meldet_sich_nur_einmal(client):
    """Without debouncing, a permanently broken source sends the same message every five
    minutes — and a channel that reports too often gets switched off. Then the message
    that matters is gone too."""
    import app.knowledge.sync as sync
    from tests.test_knowledge_api import setup_collection

    _kanal(client)
    setup_collection(client, "docs")
    quelle_id = await _quelle_anlegen(client)

    await sync._melde_sync_fehler(quelle_id, "postfach", "IMAP: connection refused")
    await sync._melde_sync_fehler(quelle_id, "postfach", "IMAP: connection refused")
    assert len(_gemeldet("sync.failed")) == 1, "dieselbe Störung wurde doppelt gemeldet"

    # A DIFFERENT error is worth a new message.
    await sync._melde_sync_fehler(quelle_id, "postfach", "IMAP: authentication failed")
    assert len(_gemeldet("sync.failed")) == 2


async def test_nach_der_erholung_meldet_sich_die_quelle_wieder(client):
    """Otherwise the debouncing would stay in place forever: an error that was reported once and
    then fixed and occurs again would be silent."""
    import app.knowledge.sync as sync
    from tests.test_knowledge_api import setup_collection

    _kanal(client)
    setup_collection(client, "docs")
    quelle_id = await _quelle_anlegen(client)

    await sync._melde_sync_fehler(quelle_id, "postfach", "IMAP: connection refused")
    await sync._melde_sync_erfolg(quelle_id, "postfach", {"added": 3, "failed": 0})
    await sync._melde_sync_fehler(quelle_id, "postfach", "IMAP: connection refused")

    assert len(_gemeldet("sync.failed")) == 2
    erfolg = _gemeldet("sync.completed")
    assert erfolg and erfolg[0]["added"] == 3


async def test_einzelne_unlesbare_dokumente_reisen_in_der_erfolgsmeldung(client):
    """A batch import with 200 unreadable files would be worthless as an avalanche of individual
    events.
    The number is in `sync.completed`; the individual failure stays on the document."""
    import app.knowledge.sync as sync
    from tests.test_knowledge_api import setup_collection

    _kanal(client)
    setup_collection(client, "docs")
    quelle_id = await _quelle_anlegen(client)

    await sync._melde_sync_erfolg(quelle_id, "postfach", {"added": 8, "failed": 200})
    treffer = _gemeldet("sync.completed")
    assert len(treffer) == 1, "ein Lauf, eine Meldung"
    assert treffer[0]["failed"] == 200


async def _quelle_anlegen(client) -> uuid.UUID:
    """A data source whose `last_error` carries the debouncing."""
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import Collection, DataSource

    async with get_session_factory()() as session:
        collection = (
            await session.execute(select(Collection).where(Collection.name == "docs"))
        ).scalar_one()
        quelle = DataSource(
            collection_id=collection.id, name="postfach", plugin="fake-source", config={}
        )
        session.add(quelle)
        await session.commit()
        return quelle.id


# --- run.failed --------------------------------------------------------------------------


async def test_ein_gescheiterter_agentenlauf_meldet_sich(client):
    """Had been in the list since ADR-009 and had **no** caller: the run ended up in
    `agent_runs` and waited for someone to look."""
    from app.agents.executor import _log_run
    from app.agents.registry import ResolvedAgent

    _kanal(client)
    agent = ResolvedAgent(id=uuid.uuid4(), name="rechercheur", parent_id=None, model_name=None)

    await _log_run(agent, "heartbeat", "Frage?", None, "LLM timeout nach 120 s", 120_000, [])

    treffer = _gemeldet("run.failed")
    assert len(treffer) == 1
    assert treffer[0]["agent"] == "rechercheur"
    assert "timeout" in treffer[0]["error"]
    assert treffer[0]["trigger"] == "heartbeat"


async def test_ein_geglueckter_lauf_meldet_nichts(client):
    """Counter-check against the avalanche: `run.failed` means failed."""
    from app.agents.executor import _log_run
    from app.agents.registry import ResolvedAgent

    _kanal(client)
    agent = ResolvedAgent(id=uuid.uuid4(), name="rechercheur", parent_id=None, model_name=None)

    class Ergebnis:
        content = "Antwort"
        tokens_in = 10
        tokens_out = 5

    await _log_run(agent, "api", "Frage?", Ergebnis(), None, 900, [])
    assert _gemeldet("run.failed") == []


# --- plugin.load_failed --------------------------------------------------------------------


async def test_ein_plugin_das_nicht_laedt_meldet_sich(client):
    """The quietest failure of all: the core keeps running, and the capability is simply missing
    (ADR-023 “Active means loaded")."""
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import Plugin

    _kanal(client)
    async with get_session_factory()() as session:
        row = (
            await session.execute(select(Plugin).where(Plugin.name == "fake-notifier"))
        ).scalar_one()
        row.last_error = "ModuleNotFoundError: No module named 'schmu'"
        await session.commit()

    await events.melde_plugin_ladefehler()

    treffer = _gemeldet("plugin.load_failed")
    assert len(treffer) == 1
    assert treffer[0]["plugin"] == "fake-notifier"
    assert "schmu" in treffer[0]["error"]


async def test_ohne_ladefehler_bleibt_es_still(client):
    _kanal(client)
    await events.melde_plugin_ladefehler()
    assert _gemeldet("plugin.load_failed") == []


# --- migration.failed ----------------------------------------------------------------------


async def test_ein_gescheiterter_umzug_meldet_sich(client):
    """Nobody notices a failed migration by themselves: the collection keeps searching with the
    **old** embedder and returns hits — just not the ones the new one would have found."""
    from app.db.database import get_session_factory
    from app.db.models import CollectionMigration
    from app.knowledge.migration import _finish
    from tests.test_knowledge_api import setup_collection

    _kanal(client)
    setup_collection(client, "docs")

    from sqlalchemy import select

    from app.db.models import Collection

    async with get_session_factory()() as session:
        collection = (
            await session.execute(select(Collection).where(Collection.name == "docs"))
        ).scalar_one()
        umzug = CollectionMigration(
            collection_id=collection.id,
            target_embedder_plugin="fake-embedder",
            target_embedder_options={},
            target_embedding_dim=16,
            status="running",
        )
        session.add(umzug)
        await session.commit()
        umzug_id = umzug.id

    await _finish(umzug_id, "failed", "Embedder antwortet nicht")

    treffer = _gemeldet("migration.failed")
    assert len(treffer) == 1
    assert treffer[0]["collection"] == "docs"
    assert "antwortet nicht" in treffer[0]["error"]


@pytest.mark.parametrize("ausgang", ["done", "cancelled"])
async def test_ein_geglueckter_umzug_meldet_nichts(client, ausgang):
    from app.db.database import get_session_factory
    from app.db.models import Collection, CollectionMigration
    from app.knowledge.migration import _finish
    from tests.test_knowledge_api import setup_collection

    _kanal(client)
    setup_collection(client, "docs")

    from sqlalchemy import select

    async with get_session_factory()() as session:
        collection = (
            await session.execute(select(Collection).where(Collection.name == "docs"))
        ).scalar_one()
        umzug = CollectionMigration(
            collection_id=collection.id,
            target_embedder_plugin="fake-embedder",
            target_embedder_options={},
            target_embedding_dim=16,
            status="running",
        )
        session.add(umzug)
        await session.commit()
        umzug_id = umzug.id

    await _finish(umzug_id, ausgang, None)
    assert _gemeldet("migration.failed") == []
