"""ADR-039: import/export, budgets, sources.

Four places where Core took third-party information or its own bookkeeping too lightly: a
configuration package that actively loads code; an export with plaintext passwords; budgets that
overlook consumption or count it twice; sources and tools that follow a foreign server.
"""

import asyncio
import json
from typing import Any

import email_send
import http_request_tool as hrt
import httpx
import pytest
from sqlalchemy import func, select
from web_source import WebSource
from webdav_source import WebdavSource

from app.maintenance import config_export as cx
from app.pluginkernel.contracts import SourceItem, ToolContext
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_agents import create_agent
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

OPS = "/api/v1/admin/operations"
EXPORT = f"{OPS}/config-export"
IMPORT = f"{OPS}/config-import"
PREVIEW = f"{OPS}/config-import/preview"
BUDGETS_URL = "/api/v1/admin/budgets"


def _db(client, fn):
    """Run an async function `fn(session)` in the app's event loop."""
    from app.db.database import get_session_factory

    async def lauf():
        async with get_session_factory()() as session:
            ergebnis = await fn(session)
            await session.commit()
            return ergebnis

    return client.portal.call(lauf)


def _neu_versiegeln(paket: dict[str, Any]) -> dict[str, Any]:
    paket["checksum"] = cx.checksumme({k: paket[k] for k in ("objects", "secrets_to_supply")})
    return paket


# --- 6. Executable things arrive inactive, and the preview says what they would do ----------

STDIO_SERVER = {
    "name": "fremder-server",
    "transport": "stdio",
    "endpoint": None,
    "command": "sh",
    "args": ["-c", "echo hallo"],
    "env": {},
    "config": {},
    "active": True,
}
PLUGIN = {
    "name": "fremdes-plugin",
    "version": "0.1.0",
    "type": "notifier",
    "module_path": "tests.fake_notify",
    "entrypoint": "FakeNotifier",
    "config": {},
    "active": True,
}


def _paket_mit_ausfuehrbarem(client) -> dict[str, Any]:
    paket = client.get(EXPORT, headers=ADMIN_HEADERS).json()
    paket["objects"]["mcp_servers"] = [dict(STDIO_SERVER)]
    paket["objects"]["plugins"] = [dict(PLUGIN)]
    return _neu_versiegeln(paket)


def test_vorschau_nennt_befehl_und_modulpfad(client):
    paket = _paket_mit_ausfuehrbarem(client)
    hinweise = " ".join(client.post(PREVIEW, headers=ADMIN_HEADERS, json=paket).json()["notes"])
    assert "sh -c echo hallo" in hinweise
    assert "tests.fake_notify" in hinweise and "FakeNotifier" in hinweise
    assert "created inactive" in hinweise


def test_stdio_server_und_plugin_kommen_inaktiv_an(client):
    from app.db.models import McpServer, Plugin

    paket = _paket_mit_ausfuehrbarem(client)
    bericht = client.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "mcp_servers,plugins"}
    ).json()
    assert bericht["failed"] == [], bericht["failed"]
    assert bericht["inactive"] == {"mcp_servers": ["fremder-server"], "plugins": ["fremdes-plugin"]}

    async def aktiv(session):
        server = (
            await session.execute(select(McpServer).where(McpServer.name == "fremder-server"))
        ).scalar_one()
        plugin = (
            await session.execute(select(Plugin).where(Plugin.name == "fremdes-plugin"))
        ).scalar_one()
        return server.active, plugin.active

    assert _db(client, aktiv) == (False, False)


def test_http_mcp_server_bleibt_wie_im_paket(client):
    """Counter-check: an HTTP server executes nothing — it arrives as it was exported."""
    paket = client.get(EXPORT, headers=ADMIN_HEADERS).json()
    paket["objects"]["mcp_servers"] = [
        {**STDIO_SERVER, "name": "http-server", "transport": "http", "command": None, "args": []}
    ]
    bericht = client.post(
        IMPORT, headers=ADMIN_HEADERS, json=_neu_versiegeln(paket), params={"only": "mcp_servers"}
    ).json()
    assert bericht["created"] == {"mcp_servers": ["http-server"]}
    assert bericht["inactive"] == {}


# --- 7. The export carries no plaintext secrets ---------------------------------------------


def _lege_geheimnisse_an(client) -> None:
    from app.db.models import Setting

    antwort = client.post(
        "/api/v1/admin/plugins",
        headers=ADMIN_HEADERS,
        json={
            "name": "mit-url",
            "type": "notifier",
            "module_path": "tests.fake_notify",
            "entrypoint": "FakeNotifier",
            "config": {"ziel": {"url": "postgresql://leser:geheim123@db.example/berichte"}},
        },
    )
    assert antwort.status_code == 201, antwort.text

    async def einstellung(session):
        session.add(
            Setting(
                key="eigene_geheime_einstellung",
                value="geheimwert456",
                value_type="str",
                default_value="",
                is_secret=True,
            )
        )

    _db(client, einstellung)


def test_export_enthaelt_weder_url_passwort_noch_geheime_einstellung(client):
    _lege_geheimnisse_an(client)
    paket = client.get(EXPORT, headers=ADMIN_HEADERS).json()
    text = json.dumps(paket["objects"], ensure_ascii=False)
    assert "geheim123" not in text
    assert "geheimwert456" not in text

    plugin = next(p for p in paket["objects"]["plugins"] if p["name"] == "mit-url")
    assert plugin["config"]["ziel"]["url"] == "postgresql://leser@db.example/berichte"
    fehlend = paket["secrets_to_supply"]
    assert {"object": "plugins", "key": "mit-url", "field": "config.ziel.url"} in fehlend
    assert {"object": "settings", "key": "eigene_geheime_einstellung", "field": "value"} in fehlend


def test_import_ueberschreibt_vorhandene_echte_werte_nicht(client, make_client):
    from app.db.models import Setting

    _lege_geheimnisse_an(client)
    paket = client.get(EXPORT, headers=ADMIN_HEADERS).json()

    ziel = make_client()

    async def vorhanden(session):
        session.add(Setting(key="eigene_geheime_einstellung", value="echter-wert", is_secret=True))

    _db(ziel, vorhanden)
    bericht = ziel.post(IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "settings"})
    assert bericht.status_code == 200, bericht.text

    async def wert(session):
        return (
            await session.execute(
                select(Setting.value).where(Setting.key == "eigene_geheime_einstellung")
            )
        ).scalar_one()

    assert _db(ziel, wert) == "echter-wert"


def test_neue_geheime_einstellung_kommt_mit_ihrer_vorgabe_an(client, make_client):
    from app.db.models import Setting

    _lege_geheimnisse_an(client)
    paket = client.get(EXPORT, headers=ADMIN_HEADERS).json()

    ziel = make_client()
    bericht = ziel.post(
        IMPORT, headers=ADMIN_HEADERS, json=paket, params={"only": "settings"}
    ).json()
    assert "eigene_geheime_einstellung" in bericht["created"]["settings"]

    async def wert(session):
        return (
            await session.execute(
                select(Setting.value).where(Setting.key == "eigene_geheime_einstellung")
            )
        ).scalar_one()

    assert _db(ziel, wert) == ""


# --- 8. Budgets: every consumption, exactly once, at the real price -------------------------


def _globales_budget(client) -> str:
    antwort = client.post(
        BUDGETS_URL,
        headers=ADMIN_HEADERS,
        json={"scope_type": "global", "limit_tokens": 10_000_000, "limit_cost": 1_000_000.0},
    )
    assert antwort.status_code == 201, antwort.text
    return str(antwort.json()["id"])


def _verbrauch(client, budget_id: str) -> tuple[int, float]:
    eintrag = next(
        b for b in client.get(BUDGETS_URL, headers=ADMIN_HEADERS).json() if b["id"] == budget_id
    )
    return int(eintrag["used_tokens"]), float(eintrag["used_cost"])


def _bepreistes_modell(client) -> None:
    modell = setup_fake_model(client)
    antwort = client.put(
        f"/api/v1/admin/models/{modell['id']}",
        headers=ADMIN_HEADERS,
        json={"cost_per_1k_in": 1.0, "cost_per_1k_out": 1.0},
    )
    assert antwort.status_code == 200, antwort.text


def test_aufruf_ohne_sitzung_wird_gebucht(client):
    """Before only with `session_id` — most machine callers stayed invisible."""
    setup_fake_model(client)
    create_setup(client, "frage", mode="passthrough")
    budget = _globales_budget(client)

    antwort = client.post("/api/v1/x/frage", headers=API_HEADERS, json={"question": "Hallo"})
    assert antwort.status_code == 200, antwort.text
    tokens, _ = _verbrauch(client, budget)
    assert tokens > 0

    # And no history arises that nobody asked for.
    assert client.get("/api/v1/sessions/(ohne Sitzung)", headers=ADMIN_HEADERS).json() == []


def test_openai_gateway_ohne_sitzung_wird_gebucht(client):
    setup_fake_model(client)
    budget = _globales_budget(client)
    antwort = client.post(
        "/v1/chat/completions",
        headers=API_HEADERS,
        json={"model": "test-model", "messages": [{"role": "user", "content": "Hallo"}]},
    )
    assert antwort.status_code == 200, antwort.text
    assert _verbrauch(client, budget)[0] > 0


def test_setup_wird_zum_preis_seines_modells_gebucht(client):
    """The price list did not find the slug — a cost budget always measured 0 € for setups."""
    _bepreistes_modell(client)
    create_setup(client, "frage", mode="passthrough")
    budget = _globales_budget(client)

    client.post(
        "/api/v1/x/frage",
        headers=API_HEADERS,
        json={"question": "Hallo", "session_id": "sitzung-1"},
    )
    _, kosten = _verbrauch(client, budget)
    assert kosten > 0
    # The session continues to show the setup, not the model behind it.
    verlauf = client.get("/api/v1/sessions/sitzung-1", headers=ADMIN_HEADERS).json()
    assert {z["model"] for z in verlauf} == {"frage"}


def test_council_laeufe_zaehlen_im_globalen_budget(client):
    from app.db.models import CouncilRun

    budget = _globales_budget(client)

    async def lauf(session):
        session.add(CouncilRun(setup_slug="rat", tokens_in=40, tokens_out=60, cost=1.5))

    _db(client, lauf)
    assert _verbrauch(client, budget) == (100, 1.5)


def test_agenten_setup_mit_sitzung_zaehlt_nicht_doppelt(client):
    from app.db.models import AgentRun

    setup_fake_model(client)
    create_agent(client, "zaehler")
    create_setup(client, "agentisch", mode="agent", model=None, root_agent="zaehler")
    budget = _globales_budget(client)

    antwort = client.post(
        "/api/v1/x/agentisch",
        headers=API_HEADERS,
        json={"question": "Hallo", "session_id": "sitzung-2"},
    )
    assert antwort.status_code == 200, antwort.text

    async def laeufe(session):
        return (
            await session.execute(select(func.sum(AgentRun.tokens_in + AgentRun.tokens_out)))
        ).scalar_one()

    im_lauf = int(_db(client, laeufe) or 0)
    assert im_lauf > 0
    assert _verbrauch(client, budget)[0] == im_lauf
    # The conversation itself stays readable, token included.
    verlauf = client.get("/api/v1/sessions/sitzung-2", headers=ADMIN_HEADERS).json()
    assert any(z["role"] == "assistant" and z["tokens_in"] for z in verlauf)


# --- 9. Sources and tools follow no foreign server ------------------------------------------


def _web(handler, adressen: dict[str, list[str]] | None = None) -> WebSource:
    plugin = WebSource(transport=httpx.MockTransport(handler))

    async def aufloesen(host: str) -> list[str]:
        return (adressen or {}).get(host, ["10.0.0.9"])

    plugin.resolve = aufloesen
    return plugin


SITEMAP = """<urlset>
  <url><loc>https://intranet.example/wiki/a</loc></url>
  <url><loc>http://169.254.169.254/latest/meta-data/</loc></url>
  <url><loc>https://anderes-intranet.example/geheim</loc></url>
  <url><loc>https://oeffentlich.example/seite</loc></url>
</urlset>"""


def test_sitemap_eintraege_auf_fremde_interne_hosts_werden_uebersprungen():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=SITEMAP, headers={"content-type": "application/xml"})

    plugin = _web(handler, {"oeffentlich.example": ["93.184.216.34"]})
    items = asyncio.run(plugin.discover({"sitemap": "https://intranet.example/sitemap.xml"}))
    assert [i.uri for i in items] == [
        "https://intranet.example/wiki/a",
        "https://oeffentlich.example/seite",
    ]


def test_weiterleitung_ins_interne_netz_wird_abgelehnt():
    gesehen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        gesehen.append(str(request.url))
        if request.url.host == "intranet.example":
            return httpx.Response(302, headers={"location": "http://169.254.169.254/latest/"})
        return httpx.Response(200, text="interne Daten")

    with pytest.raises(ValueError, match="abgelehnt"):
        asyncio.run(_web(handler).fetch(SourceItem(uri="https://intranet.example/a"), {}))
    assert gesehen == ["https://intranet.example/a"]


def test_weiterleitung_auf_demselben_host_wird_verfolgt():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/alt":
            return httpx.Response(301, headers={"location": "/neu"})
        return httpx.Response(200, text="Inhalt", headers={"content-type": "text/plain"})

    doc = asyncio.run(_web(handler).fetch(SourceItem(uri="http://intranet.example/alt"), {}))
    assert doc.content == b"Inhalt"


def test_antwort_ueber_der_groessengrenze_wird_abgebrochen():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * 5000, headers={"content-type": "text/plain"})

    with pytest.raises(ValueError, match="zu groß"):
        asyncio.run(
            _web(handler).fetch(SourceItem(uri="https://intranet.example/a"), {"max_bytes": 1000})
        )


DAV_BASE = "https://cloud.example/remote.php/dav/files/nutzer"
DAV_XML = """<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response><d:href>/remote.php/dav/files/nutzer/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
  <d:response><d:href>https://cloud.example/remote.php/dav/files/nutzer/eigen.txt</d:href>
    <d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
  <d:response><d:href>https://fremd.example/sammeln/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
  <d:response><d:href>https://fremd.example/datei.txt</d:href>
    <d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
</d:multistatus>"""


def test_webdav_schickt_zugangsdaten_nie_an_fremde_hosts():
    hosts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        hosts.append(request.url.host)
        return httpx.Response(207, text=DAV_XML)

    plugin = WebdavSource(transport=httpx.MockTransport(handler))
    items = asyncio.run(
        plugin.discover({"base_url": DAV_BASE, "username": "nutzer", "password": "pw"})
    )
    assert [i.uri for i in items] == [f"{DAV_BASE}/eigen.txt"]
    assert set(hosts) == {"cloud.example"}


@pytest.mark.parametrize(
    "url",
    [
        "https://firma.example.evil.example/x",
        "https://firma.example@evil.example/x",
        "https://firma.example:8443/x",
        "http://firma.example/x",
    ],
)
def test_http_allowlist_vergleicht_den_ursprung_nicht_den_praefix(url):
    assert hrt.check_url_allowed(url, ["https://firma.example"]) is not None


def test_http_allowlist_pfad_endet_an_einer_segmentgrenze():
    liste = ["https://firma.example/api"]
    assert hrt.check_url_allowed("https://firma.example/api/kunden", liste) is None
    assert hrt.check_url_allowed("https://firma.example/api", liste) is None
    assert hrt.check_url_allowed("https://firma.example/apix", liste) is not None
    assert hrt.check_url_allowed("https://FIRMA.example:443/x", ["https://firma.example"]) is None


class _Einstellungen:
    def get_json(self, key: str, default=None):
        return ["erlaubt.example"] if key == "email_domain_whitelist" else default

    def get_int(self, key: str, default: int = 0) -> int:
        return default

    def get_str(self, key: str, default: str = "") -> str:
        return "smtp.example" if key == "smtp_host" else default


@pytest.mark.parametrize(
    "empfaenger",
    [
        "a@fremd.example, b@erlaubt.example",
        "b@erlaubt.example; a@fremd.example",
        "b@erlaubt.example\nBcc: a@fremd.example",
    ],
)
def test_email_prueft_jeden_empfaenger(monkeypatch, empfaenger):
    versendet: list[str] = []

    async def zustellen(host, port, sender, to, subject, body):
        versendet.append(to)

    monkeypatch.setattr(email_send, "_deliver", zustellen)
    ctx = ToolContext(settings=_Einstellungen(), session_factory=None)  # type: ignore[arg-type]
    ergebnis = asyncio.run(
        email_send.EmailSendTool().run(
            {"to": empfaenger, "subject": "Betreff", "body": "Text"}, ctx
        )
    )
    assert ergebnis.error is True
    assert versendet == []


def test_email_an_erlaubte_empfaenger_geht_raus(monkeypatch):
    versendet: list[str] = []

    async def zustellen(host, port, sender, to, subject, body):
        versendet.append(to)

    monkeypatch.setattr(email_send, "_deliver", zustellen)
    monkeypatch.setattr(email_send, "_sent_timestamps", email_send.deque())
    ctx = ToolContext(settings=_Einstellungen(), session_factory=None)  # type: ignore[arg-type]
    ergebnis = asyncio.run(
        email_send.EmailSendTool().run(
            {"to": "a@erlaubt.example, b@erlaubt.example", "subject": "S", "body": "T"}, ctx
        )
    )
    assert ergebnis.error is False, ergebnis.content
    assert versendet == ["a@erlaubt.example, b@erlaubt.example"]
