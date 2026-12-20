"""K7 phase 0: credentials do not belong in the plaintext configuration.

Three JSONB columns potentially carried secrets in plaintext and were **returned in full**
by the admin API: `mcp_servers.env`, `notification_channels.config`,
`plugins.config`. On the installation where this was noticed all three were empty — a structural
gap, not an acute leak, but exactly the kind that becomes a data breach with the first export
feature.

The design already existed in the house (`data_sources`): a visible `config` next to an encrypted
`secret_encrypted`, merged on use. These tests record that the separation holds
**at both ends** — the secret arrives at the recipient and nowhere else.
"""

import pytest

from app.core.secret_config import effective_config, encrypt_secret
from tests.conftest import ADMIN_HEADERS

# --- The merge itself -------------------------------------------------------------------


def test_klartext_und_geheimnis_werden_zusammengefuehrt():
    verschluesselt = encrypt_secret({"api_key": "geheim"})
    assert effective_config({"host": "example.org"}, verschluesselt) == {
        "host": "example.org",
        "api_key": "geheim",
    }


def test_der_geheime_teil_gewinnt():
    """Otherwise a value accidentally left in plaintext could override the protected one
    — exactly the error the separation is meant to prevent."""
    verschluesselt = encrypt_secret({"token": "richtig"})
    assert effective_config({"token": "versehentlich"}, verschluesselt)["token"] == "richtig"


def test_ohne_geheimnis_bleibt_alles_wie_bisher():
    assert effective_config({"host": "a"}, None) == {"host": "a"}
    assert effective_config(None, None) == {}


def test_ein_leeres_geheimnis_loescht_statt_zu_speichern():
    assert encrypt_secret(None) is None
    assert encrypt_secret({}) is None


def test_ein_unlesbarer_teil_wird_ausgelassen_nicht_durchgereicht(caplog):
    """After a key change without re-keying (ADR-031) the part would not be decipherable.
    Passing a ciphertext on as a password fails only at the recipient — with an
    error message that explains nothing."""
    ergebnis = effective_config({"host": "a"}, "gAAAAAB-kaputt")
    assert ergebnis == {"host": "a"}
    assert any("unreadable" in r.message for r in caplog.records), "der Ausfall blieb still"


# --- MCP-Server --------------------------------------------------------------------------


def test_mcp_die_umgebung_traegt_ihr_geheimnis_getrennt(client):
    antwort = client.post(
        "/api/v1/admin/mcp-servers",
        headers=ADMIN_HEADERS,
        json={
            "name": "extern",
            "transport": "stdio",
            "command": "npx",
            "env": {"LOG_LEVEL": "info"},
            "env_secret": {"API_TOKEN": "sehr-geheim"},
        },
    )
    assert antwort.status_code == 201, antwort.text
    body = antwort.json()
    assert body["env"] == {"LOG_LEVEL": "info"}
    assert body["has_env_secret"] is True
    assert "sehr-geheim" not in antwort.text, "das Geheimnis stand in der Antwort"

    # The list does not give it out either.
    liste = client.get("/api/v1/admin/mcp-servers", headers=ADMIN_HEADERS)
    assert "sehr-geheim" not in liste.text
    assert "env_secret" not in liste.text or liste.json()[0].get("env_secret") is None


def test_mcp_der_server_bekommt_beides(client):
    """The connector starts the process — it needs the full environment."""
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import McpServer
    from app.tools.binder import server_config

    client.post(
        "/api/v1/admin/mcp-servers",
        headers=ADMIN_HEADERS,
        json={
            "name": "extern",
            "transport": "stdio",
            "command": "npx",
            "env": {"LOG_LEVEL": "info"},
            "env_secret": {"API_TOKEN": "sehr-geheim"},
        },
    )

    async def lies() -> McpServer:
        async with get_session_factory()() as session:
            return (
                await session.execute(select(McpServer).where(McpServer.name == "extern"))
            ).scalar_one()

    row = client.portal.call(lies)
    assert server_config(row)["env"] == {"LOG_LEVEL": "info", "API_TOKEN": "sehr-geheim"}


# --- Notification channels -----------------------------------------------------------------


def test_kanal_die_webhook_url_bleibt_drin(client):
    """The webhook URL of a Slack/Teams channel is a bearer equivalent — whoever has it can
    write into the channel."""
    antwort = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={
            "name": "team",
            "plugin": "webhook",
            "config": {"format": "kurz"},
            "secret": {"url": "https://hooks.example.org/T000/B000/XyZ"},
        },
    )
    assert antwort.status_code == 201, antwort.text

    liste = client.get("/api/v1/admin/channels", headers=ADMIN_HEADERS)
    assert "XyZ" not in liste.text, "die Webhook-URL stand in der Antwort"
    eintrag = next(c for c in liste.json() if c["name"] == "team")
    assert eintrag["config"] == {"format": "kurz"}
    assert eintrag["has_secret"] is True


async def test_kanal_der_notifier_bekommt_beides(client):
    """The dispatch must know the URL — otherwise the secret is safe but the channel dead."""
    from app.autonomy.events import probe_channel
    from tests import fake_notify
    from tests.test_tool_calling import register_plugin

    register_plugin(client, "fake-notifier", "notifier", "tests.fake_notify", "FakeNotifier")
    angelegt = client.post(
        "/api/v1/admin/channels",
        headers=ADMIN_HEADERS,
        json={
            "name": "team",
            "plugin": "fake-notifier",
            "config": {"format": "kurz"},
            "secret": {"url": "https://hooks.example.org/geheim"},
        },
    )
    import uuid as uuid_modul

    await probe_channel(uuid_modul.UUID(angelegt.json()["id"]))

    assert fake_notify.notified, "der Notifier wurde nicht gerufen"
    _event, _payload, config = fake_notify.notified[-1]
    assert config == {"format": "kurz", "url": "https://hooks.example.org/geheim"}


# --- Plugins -------------------------------------------------------------------------------


def test_plugin_zugangsdaten_getrennt_von_einstellungen(client):
    """The visible `config` stays visible: an operator must be able to read and
    change their settings — only the credentials move into the protected part."""
    antwort = client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={
            "name": "fremd-dienst",
            "type": "notifier",
            "module_path": "tests.fake_notify",
            "entrypoint": "FakeNotifier",
            "config": {"timeout_s": 30},
            "secret": {"api_key": "sehr-geheim"},
        },
    )
    assert antwort.status_code == 201, antwort.text
    body = antwort.json()
    assert body["config"] == {"timeout_s": 30}
    assert body["has_secret"] is True
    assert "sehr-geheim" not in antwort.text


def test_plugin_das_geheimnis_laesst_sich_ersetzen_und_loeschen(client):
    angelegt = client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={
            "name": "fremd-dienst",
            "type": "notifier",
            "module_path": "tests.fake_notify",
            "entrypoint": "FakeNotifier",
            "secret": {"api_key": "alt"},
        },
    )
    plugin_id = angelegt.json()["id"]

    geleert = client.put(
        f"/api/v1/admin/plugins/{plugin_id}", headers=ADMIN_HEADERS, json={"secret": {}}
    )
    assert geleert.status_code == 200, geleert.text
    assert geleert.json()["has_secret"] is False


# --- Einstellungen (Vorsorge) ----------------------------------------------------------------


def test_eine_geheime_einstellung_gibt_ihren_wert_nicht_heraus(client):
    """Today no setting carries a secret — only the mechanism was missing, and a
    configuration export needs it."""
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import Setting
    from app.db.settings_service import get_settings_service

    async def markiere() -> None:
        async with get_session_factory()() as session:
            row = (
                await session.execute(select(Setting).where(Setting.key == "log_retention_days"))
            ).scalar_one()
            row.is_secret = True
            await session.commit()
        await get_settings_service().load()

    client.portal.call(markiere)

    liste = client.get("/api/v1/admin/settings", headers=ADMIN_HEADERS).json()
    eintrag = next(s for s in liste if s["key"] == "log_retention_days")
    assert eintrag["is_secret"] is True
    assert eintrag["value"] == "", "der Wert einer geheimen Einstellung wurde ausgeliefert"
    assert eintrag["has_value"] is True, "dass einer gesetzt ist, darf man sehen"

    # Counter-check: an ordinary setting returns its value as before.
    gewoehnlich = next(s for s in liste if s["key"] == "cleanup_interval_hours")
    assert gewoehnlich["is_secret"] is False
    assert gewoehnlich["value"] != ""


# --- The class -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("modell", "klartext", "geheim"),
    [
        ("DataSource", "config", "secret_encrypted"),
        ("McpServer", "env", "env_secret_encrypted"),
        ("NotificationChannel", "config", "secret_encrypted"),
        ("Plugin", "config", "secret_encrypted"),
    ],
)
def test_jedes_objekt_mit_geteilter_konfiguration_hat_beide_teile(modell, klartext, geheim):
    """Four objects carry a configuration in which parts are secret. Whoever introduces a fifth
    and only creates the plaintext column repeats the finding."""
    import app.db.models as models

    klasse = getattr(models, modell)
    assert hasattr(klasse, klartext), f"{modell}.{klartext} fehlt"
    assert hasattr(klasse, geheim), f"{modell}.{geheim} fehlt"
