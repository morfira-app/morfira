"""Test setup: SQLite in-memory, fresh app per test, LLM-free."""

import os
import sys
from pathlib import Path

from cryptography.fernet import Fernet

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///:memory:"
os.environ["ENCRYPTION_KEY"] = Fernet.generate_key().decode()
os.environ["API_KEY"] = "test-api-key"
os.environ["ADMIN_API_KEY"] = "test-admin-key"
os.environ["LOG_LEVEL"] = "WARNING"

PLUGINS_DIR = Path(__file__).resolve().parents[2] / "plugins"
if str(PLUGINS_DIR) not in sys.path:
    sys.path.insert(0, str(PLUGINS_DIR))

import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

API_HEADERS = {"X-API-Key": "test-api-key"}
ADMIN_HEADERS = {"X-Admin-Key": "test-admin-key"}


def _reset_singletons() -> None:
    from app.agents import runs as agent_runs
    from app.agents.registry import reset_agent_registry
    from app.api.rate_limit import reset_limiter
    from app.core.config import get_config
    from app.core.crypto import reset_crypto
    from app.db.database import reset_state_for_tests
    from app.db.settings_service import reset_settings_service
    from app.gateway.resolver import reset_setup_resolver
    from app.knowledge.attachment_store import reset_attachment_store
    from app.knowledge.embeddings import reset_embedding_service
    from app.knowledge.note_search import reset_trigram_schema_cache
    from app.knowledge.vector_store import reset_vector_store
    from app.llm.model_registry import reset_model_registry
    from app.maintenance.ops import netzproben_zuruecksetzen
    from app.pluginkernel.registry import reset_plugin_registry
    from app.prompts import reset_prompt_template_service

    get_config.cache_clear()
    reset_state_for_tests()
    reset_settings_service()
    reset_limiter()
    reset_crypto()
    reset_plugin_registry()
    reset_model_registry()
    reset_embedding_service()
    reset_attachment_store()
    reset_vector_store()
    reset_trigram_schema_cache()  # otherwise a Postgres run inherits the result of the SQLite run
    reset_setup_resolver()
    reset_agent_registry()
    agent_runs.reset()
    reset_prompt_template_service()
    netzproben_zuruecksetzen()

    import tests.fake_ext_tool as fake_ext_tool
    import tests.fake_llm as fake_llm
    import tests.fake_mcp as fake_mcp
    import tests.fake_notify as fake_notify

    fake_llm.reset()
    fake_mcp.fail = False
    fake_ext_tool.executed = False
    fake_notify.reset()


@pytest.fixture()
def make_client():
    """Factory for a TestClient on a fresh app (optionally mutated before start)."""
    active: list[TestClient] = []

    def _make(mutate=None) -> TestClient:
        _reset_singletons()
        from app.main import create_app

        app: FastAPI = create_app()
        if mutate is not None:
            mutate(app)
        client = TestClient(app, raise_server_exceptions=False)
        client.__enter__()  # runs lifespan (migrations/create_all + seeds)
        active.append(client)
        return client

    yield _make
    for client in active:
        client.__exit__(None, None, None)


@pytest.fixture()
def client(make_client) -> TestClient:
    return make_client()


def versions_of(entity_type: str, entity_id) -> list[dict]:
    """Snapshots straight from the version store, for tests about *deleting* things.

    The `/versions` routes are no help there: they 404 once the entity is gone and would hide
    exactly the leftovers such a test is looking for."""
    import asyncio
    import uuid

    from app.db.versioning import list_versions

    return asyncio.run(list_versions(entity_type, uuid.UUID(str(entity_id))))
