"""Typed/weighted/decaying agent memory: importance ordering, reinforcement, dynamic forgetting."""

import asyncio
import uuid

from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.agents.memory as memory
from app.db.models import Base


class _Settings:
    def __init__(self, **values: int) -> None:
        self._values = values

    def get_int(self, key: str, default: int = 0) -> int:
        return self._values.get(key, default)


def _patch(monkeypatch, factory, **settings) -> None:
    monkeypatch.setattr(memory, "get_session_factory", lambda: factory)
    monkeypatch.setattr(memory, "get_settings_service", lambda: _Settings(**settings))


async def _fresh_db():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    return engine, async_sessionmaker(engine, expire_on_commit=False)


def test_load_orders_by_importance_and_reinforces_duplicates(monkeypatch):
    async def scenario():
        engine, factory = await _fresh_db()
        _patch(monkeypatch, factory, agent_memory_max_entries=100)
        agent = uuid.uuid4()
        assert await memory.write_entry(agent, "a", "knowledge", 1.0) is None
        assert await memory.write_entry(agent, "b", "semantic", 3.0) is None
        # Re-saving 'a' with a higher weight reinforces it (idempotent content, bumped importance).
        assert await memory.write_entry(agent, "a", "knowledge", 4.0) is None

        entries = await memory.load_entries(agent)
        assert [e.content for e in entries] == ["a", "b"]  # importance 4.0 > 3.0
        assert entries[0].importance == 4.0
        await engine.dispose()

    asyncio.run(scenario())


def test_dynamic_forgetting_drops_least_important_at_cap(monkeypatch):
    async def scenario():
        engine, factory = await _fresh_db()
        _patch(monkeypatch, factory, agent_memory_max_entries=2)
        agent = uuid.uuid4()
        await memory.write_entry(agent, "wichtig", "knowledge", 5.0)
        await memory.write_entry(agent, "mittel", "episodic", 2.0)
        # At the cap (2): a new entry evicts the least-important one ("mittel").
        await memory.write_entry(agent, "neu", "procedural", 3.0)

        contents = [e.content for e in await memory.load_entries(agent)]
        assert "mittel" not in contents  # forgotten
        assert contents == ["wichtig", "neu"]  # importance 5.0, 3.0
        await engine.dispose()

    asyncio.run(scenario())


def test_entry_belongs_to_the_person_behind_the_request(monkeypatch):
    """One person's preference never appears in the other's prompt (ADR-024)."""

    async def scenario():
        engine, factory = await _fresh_db()
        _patch(monkeypatch, factory, agent_memory_max_entries=100)
        agent = uuid.uuid4()

        token = memory.current_end_user.set("alice")
        await memory.write_entry(agent, "trinkt Kaffee schwarz", "user_pref", 2.0)
        # Even "general" knowledge stays personal: the kind does not decide ownership.
        await memory.write_entry(agent, "Standort Hamburg", "knowledge", 1.0)
        eigene = await memory.load_entries(agent)
        memory.current_end_user.reset(token)

        assert [e.content for e in eigene] == ["trinkt Kaffee schwarz", "Standort Hamburg"]
        assert all(e.user_key == "alice" for e in eigene)

        token = memory.current_end_user.set("bob")
        fremde = await memory.load_entries(agent)
        memory.current_end_user.reset(token)
        assert fremde == []

        await engine.dispose()

    asyncio.run(scenario())


def test_without_identity_memory_is_agent_wide_and_seen_by_everyone(monkeypatch):
    """Heartbeat, autonomy, administration: no human involved, so it applies to everyone."""

    async def scenario():
        engine, factory = await _fresh_db()
        _patch(monkeypatch, factory, agent_memory_max_entries=100)
        agent = uuid.uuid4()
        await memory.write_entry(agent, "Anlage läuft nachts im Sparbetrieb", "knowledge", 1.0)

        for mensch in ("alice", "bob"):
            token = memory.current_end_user.set(mensch)
            sichtbar = [e.content for e in await memory.load_entries(agent)]
            memory.current_end_user.reset(token)
            assert sichtbar == ["Anlage läuft nachts im Sparbetrieb"]

        # Conversely a run without identity sees nothing personal.
        token = memory.current_end_user.set("alice")
        await memory.write_entry(agent, "mag kurze Antworten", "user_pref", 1.0)
        memory.current_end_user.reset(token)
        assert [e.content for e in await memory.load_entries(agent)] == [
            "Anlage läuft nachts im Sparbetrieb"
        ]

        await engine.dispose()

    asyncio.run(scenario())


def test_cap_and_forgetting_count_per_person(monkeypatch):
    """Otherwise the talkative user displaces everyone else's memories."""

    async def scenario():
        engine, factory = await _fresh_db()
        _patch(monkeypatch, factory, agent_memory_max_entries=2)
        agent = uuid.uuid4()

        token = memory.current_end_user.set("alice")
        await memory.write_entry(agent, "a1", "knowledge", 5.0)
        await memory.write_entry(agent, "a2", "knowledge", 4.0)
        memory.current_end_user.reset(token)

        # Bob fills his own pot up to the limit — alice's entries stay untouched.
        token = memory.current_end_user.set("bob")
        await memory.write_entry(agent, "b1", "knowledge", 1.0)
        await memory.write_entry(agent, "b2", "knowledge", 1.0)
        await memory.write_entry(agent, "b3", "knowledge", 3.0)
        bobs = [e.content for e in await memory.load_entries(agent)]
        memory.current_end_user.reset(token)
        assert sorted(bobs) == ["b2", "b3"]  # b1 displaced (same weight, older)

        token = memory.current_end_user.set("alice")
        alices = sorted(e.content for e in await memory.load_entries(agent))
        memory.current_end_user.reset(token)
        assert alices == ["a1", "a2"]

        await engine.dispose()

    asyncio.run(scenario())


def test_same_sentence_from_two_people_is_two_entries(monkeypatch):
    """No silent merging: the same thing about two people are two facts."""

    async def scenario():
        engine, factory = await _fresh_db()
        _patch(monkeypatch, factory, agent_memory_max_entries=100)
        agent = uuid.uuid4()

        for mensch in ("alice", "bob"):
            token = memory.current_end_user.set(mensch)
            await memory.write_entry(agent, "arbeitet freitags von zu Hause", "user_pref", 1.0)
            memory.current_end_user.reset(token)

        token = memory.current_end_user.set("alice")
        assert len(await memory.load_entries(agent)) == 1
        memory.current_end_user.reset(token)

        await engine.dispose()

    asyncio.run(scenario())
