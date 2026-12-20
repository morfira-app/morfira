"""Phase 10 acceptance: startup guard, CORS, auth logging, secrets
redaction, retention cleanup."""

import logging
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.config import BootstrapConfig
from app.core.startup_checks import collect_startup_issues
from app.tools.binder import redact_args
from tests.conftest import ADMIN_HEADERS, _reset_singletons

PROD_OK = {
    "environment": "production",
    "api_key": "k" * 40,
    "admin_api_key": "a" * 40,
    "encryption_key": "x" * 44,
    "database_url": "postgresql+asyncpg://u:p@db/core",
    "cors_origins": "https://morfira-core.firma.de",
}


# --- startup guard (pure) ---


def test_no_issues_outside_production():
    config = BootstrapConfig(environment="development", api_key="dev-api-key")
    assert collect_startup_issues(config) == []


def test_production_with_dev_defaults_lists_all_issues():
    config = BootstrapConfig(
        environment="production",
        api_key="dev-api-key",
        admin_api_key="dev-admin-key",
        encryption_key=None,
        database_url="sqlite+aiosqlite:///:memory:",
        cors_origins="*",
    )
    issues = collect_startup_issues(config)
    assert len(issues) == 5
    joined = " ".join(issues)
    for marker in ("API_KEY", "ADMIN_API_KEY", "ENCRYPTION_KEY", "SQLite", "CORS"):
        assert marker in joined


def test_production_properly_configured_passes():
    assert collect_startup_issues(BootstrapConfig(**PROD_OK)) == []


def test_production_startup_refused(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("API_KEY", "dev-api-key")
    _reset_singletons()
    from app.main import create_app

    app = create_app()
    with pytest.raises(RuntimeError, match="Startup refused"):
        with TestClient(app):
            pass


# --- CORS ---


def test_cors_headers_when_configured(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5173")
    _reset_singletons()
    from app.main import create_app

    with TestClient(create_app()) as client:
        response = client.get("/health", headers={"Origin": "http://localhost:5173"})
        assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_no_cors_headers_by_default(client):
    response = client.get("/health", headers={"Origin": "http://evil.example"})
    assert "access-control-allow-origin" not in response.headers


# --- auth bypass logging ---


def test_invalid_key_logged_critical(client, caplog):
    with caplog.at_level(logging.CRITICAL, logger="app.api.auth"):
        client.get("/api/v1/admin/settings", headers={"X-Admin-Key": "wrong-key"})
    assert any("INVALID key" in record.message for record in caplog.records)


def test_missing_key_logged_warning_only(client, caplog):
    with caplog.at_level(logging.WARNING, logger="app.api.auth"):
        client.get("/api/v1/admin/settings")
    messages = [record.message for record in caplog.records]
    assert any("missing key" in message for message in messages)
    assert not any("INVALID key" in message for message in messages)


# --- secrets redaction ---


def test_redact_masks_sensitive_values():
    redacted = redact_args(
        {"query": "hallo", "api_key": "SECRET123", "Authorization": "Bearer abc"}
    )
    assert "SECRET123" not in redacted["preview"]
    assert "Bearer abc" not in redacted["preview"]
    assert "hallo" in redacted["preview"]
    assert redacted["keys"] == ["Authorization", "api_key", "query"]


def test_redact_truncates_preview():
    redacted = redact_args({"text": "x" * 1000})
    assert len(redacted["preview"]) <= 300


# --- retention cleanup ---


def test_cleanup_removes_old_rows(client):
    async def seed_and_clean():
        from app.db.database import get_session_factory
        from app.db.models import ApiLog, Approval, ChatHistory
        from app.maintenance.cleanup import run_cleanup

        old = datetime.now(UTC) - timedelta(days=400)
        async with get_session_factory()() as session:
            session.add(ChatHistory(session_id="alt", role="user", content="alt", created_at=old))
            session.add(ChatHistory(session_id="neu", role="user", content="neu"))
            session.add(
                ApiLog(route="/alt", method="GET", status_code=200, duration_ms=1, created_at=old)
            )
            session.add(
                Approval(requester="x", action_type="manual", status="executed", created_at=old)
            )
            session.add(
                Approval(requester="x", action_type="manual", status="pending", created_at=old)
            )
            await session.commit()
        return await run_cleanup()

    counts = client.portal.call(seed_and_clean)
    assert counts["chat_history"] == 1
    assert counts["api_log"] >= 1
    assert counts["approvals"] == 1  # pending stays, executed removed

    # The recent chat row survived.
    rows = client.get("/api/v1/sessions/neu", headers=ADMIN_HEADERS).json()
    assert len(rows) == 1


def test_tool_log_drops_personal_data_too():
    """**Audit S-20.** The key-name filter hits `api_key` and `password` — but not `to`
    or a free text with an address in it. Of all things, email sending wrote the
    recipient address into `tool_executions`, a log that is kept for a long time and ends up in
    every
    backup.

    Detection uses **the** detector of the content guardrail — a second one would be a second truth
    about what counts as personal data."""
    redacted = redact_args(
        {
            "to": "kunde@example.com",
            "api_key": "geheim",
            "body": "Zahlung auf IBAN DE44 5001 0517 5407 3249 31, Rückfragen an 0170 1234567",
        }
    )
    preview = redacted["preview"]
    assert "kunde@example.com" not in preview
    assert "DE44 5001 0517 5407 3249 31" not in preview
    assert "geheim" not in preview
    # The structure stays readable — a log that says nothing helps nobody.
    assert "[REDACTED:email]" in preview
    assert redacted["keys"] == ["api_key", "body", "to"]
