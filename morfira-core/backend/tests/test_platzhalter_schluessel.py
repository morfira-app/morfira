"""ADR-055: The start guard does not let placeholders and too-short keys through.

The template `.env.morfira.example` carries `change-me`. Whoever copies it instead of letting
`bootstrap.sh` run had an admin key that everyone knows — and the guard knew only `dev-api-key`
and `dev-admin-key`.
"""

import re
from pathlib import Path

import pytest

from app.core.config import BootstrapConfig
from app.core.startup_checks import (
    MIN_KEY_LENGTH,
    collect_startup_issues,
    collect_startup_warnings,
    is_placeholder,
)

GUT = {
    "environment": "production",
    "api_key": "a3f1" * 16,  # shape from bootstrap.sh: openssl rand -hex 32
    "admin_api_key": "9c0e" * 16,
    "encryption_key": "x" * 44,
    "database_url": "postgresql+asyncpg://u:p@db/core",
    "cors_origins": "https://core.example",
}


def test_werte_aus_bootstrap_bestehen():
    assert collect_startup_issues(BootstrapConfig(**GUT)) == []


@pytest.mark.parametrize("feld", ["api_key", "admin_api_key"])
def test_platzhalter_als_schluessel_wird_abgewiesen(feld):
    issues = collect_startup_issues(BootstrapConfig(**{**GUT, feld: "change-me"}))
    assert len(issues) == 1
    assert "placeholder" in issues[0]


def test_zu_kurzer_admin_schluessel_wird_abgewiesen():
    issues = collect_startup_issues(BootstrapConfig(**{**GUT, "admin_api_key": "q7Rk2mWx9Lp4"}))
    assert issues == [f"ADMIN_API_KEY is too short (at least {MIN_KEY_LENGTH} characters)"]


def test_platzhalter_als_verschluesselungsschluessel_wird_abgewiesen():
    issues = collect_startup_issues(BootstrapConfig(**{**GUT, "encryption_key": "change-me"}))
    assert len(issues) == 1
    assert issues[0].startswith("ENCRYPTION_KEY is a placeholder")


def test_dev_default_wird_einmal_gemeldet_nicht_zusaetzlich_als_zu_kurz():
    issues = collect_startup_issues(BootstrapConfig(**{**GUT, "api_key": "dev-api-key"}))
    assert issues == ["API_KEY is the insecure dev default — set your own key"]


def test_entwicklung_warnt_statt_abzubrechen():
    config = BootstrapConfig(**{**GUT, "environment": "development", "api_key": "change-me"})
    assert collect_startup_issues(config) == []
    assert any("placeholder" in w for w in collect_startup_warnings(config))


def test_jeder_platzhalter_der_vorlage_wird_erkannt():
    """Guard against drift: if the template gets a different placeholder, the guard must
    know it."""

    vorlage = (Path(__file__).resolve().parents[3] / ".env.morfira.example").read_text("utf-8")
    werte = re.findall(r"^(?:CORE_API_KEY|CORE_ADMIN_KEY|CORE_ENCRYPTION_KEY)=(\S+)", vorlage, re.M)
    assert len(werte) == 3
    assert all(is_placeholder(w) for w in werte)
