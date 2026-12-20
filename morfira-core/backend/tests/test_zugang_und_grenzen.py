"""ADR-038: Access and limits — rate limit on the principal, MCP access only on the MCP server,
start guard for everything except development, body limit in code.

Each case describes what used to work: a limit that can be shaken off via a header, an
MCP key that reaches the whole gateway, a guard that a typo switches off, and an
upload that Core first reads in full and then measures.
"""

import asyncio
import io
import uuid

import pytest

from app.core.config import BootstrapConfig
from app.core.startup_checks import collect_startup_issues
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

SETTINGS_URL = "/api/v1/admin/settings"
KEYS_URL = "/api/v1/admin/api-keys"


def _setze(client, key: str, value: str) -> None:
    response = client.put(f"{SETTINGS_URL}/{key}", headers=ADMIN_HEADERS, json={"value": value})
    assert response.status_code == 200, response.text


def _zufall() -> str:
    return f"zufall-{uuid.uuid4().hex}"


# --- 1. Rate limit: the principal counts, not the header ------------------------------------


def test_oeffentliches_setup_limit_laesst_sich_nicht_per_zufallsschluessel_umgehen(client):
    """A random `X-API-Key` per request used to give a fresh bucket per request."""
    setup_fake_model(client)
    create_setup(client, "offen", mode="passthrough", auth_mode="public", rate_limit=2)

    codes = [
        client.post(
            "/api/v1/x/offen", headers={"X-API-Key": _zufall()}, json={"question": "Hallo"}
        ).status_code
        for _ in range(3)
    ]
    assert codes[:2] == [200, 200]
    assert codes[2] == 429


def test_gueltiger_schluessel_plus_zufaelliger_admin_header_zaehlt_im_selben_bucket(client):
    """Valid bearer, next to it a random `X-Admin-Key`: before, the random one counted."""
    _setze(client, "rate_limit_gateway_per_minute", "2")
    codes = [
        client.get(
            "/api/v1/sessions/irgendeine",
            headers={"Authorization": "Bearer test-api-key", "X-Admin-Key": _zufall()},
        ).status_code
        for _ in range(3)
    ]
    assert codes[:2] == [200, 200]
    assert codes[2] == 429


def test_verwaiste_buckets_werden_aufgeraeumt(monkeypatch):
    """The dictionary grew with every caller ever seen — forever."""
    import app.api.rate_limit as rl

    jetzt = [1000.0]
    monkeypatch.setattr(rl.time, "monotonic", lambda: jetzt[0])
    limiter = rl.SlidingWindowLimiter()
    for i in range(50):
        limiter.allow(f"gruppe:ip:10.0.0.{i}", 10)
    assert limiter.bucket_count() == 50

    jetzt[0] += 61  # one window later
    limiter.allow("gruppe:ip:10.0.1.1", 10)
    assert limiter.bucket_count() == 1


# --- 2. MCP: batch limit, access only on the MCP server --------------------------------------


def _mcp_an(client) -> None:
    _setze(client, "mcp_server_enabled", "true")


def _schluessel(client, scopes: list[str]) -> str:
    response = client.post(
        KEYS_URL,
        headers=ADMIN_HEADERS,
        json={"name": f"zugang-{uuid.uuid4().hex[:6]}", "scopes": scopes},
    )
    assert response.status_code == 201, response.text
    return str(response.json()["key"])


def test_mcp_batch_hat_eine_obergrenze(client):
    from app.api.routes.mcp_server import MAX_BATCH

    _mcp_an(client)
    batch = [{"jsonrpc": "2.0", "id": i, "method": "ping"} for i in range(MAX_BATCH + 1)]
    body = client.post("/mcp", headers=API_HEADERS, json=batch).json()
    assert isinstance(body, dict), "ein übergroßer Batch wurde ausgeführt"
    assert body["error"]["code"] == -32600

    erlaubt = batch[:MAX_BATCH]
    assert len(client.post("/mcp", headers=API_HEADERS, json=erlaubt).json()) == MAX_BATCH


def test_mcp_zugang_ohne_api_bereich_erreicht_den_mcp_server(client):
    _mcp_an(client)
    schluessel = _schluessel(client, ["mcp"])
    antwort = client.post(
        "/mcp",
        headers={"X-API-Key": schluessel},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert antwort.status_code == 200, antwort.text
    assert "result" in antwort.json()


@pytest.mark.parametrize("scopes", [["mcp"], ["api", "mcp"], ["admin", "mcp"]])
def test_mcp_zugang_erreicht_ausserhalb_von_mcp_nichts(client, scopes):
    """With `api` an MCP key reached `/v1/chat/completions` with every model — under the
    global budget instead of its own and without MCP audit. The narrower scope wins."""
    setup_fake_model(client)
    schluessel = _schluessel(client, scopes)
    kopf = {"X-API-Key": schluessel, "X-Admin-Key": schluessel}
    assert client.get("/v1/models", headers=kopf).status_code == 401
    antwort = client.post(
        "/v1/chat/completions",
        headers=kopf,
        json={"model": "test-model", "messages": [{"role": "user", "content": "Hallo"}]},
    )
    assert antwort.status_code == 401
    assert client.get(SETTINGS_URL, headers=kopf).status_code == 401


def test_gewoehnlicher_schluessel_bleibt_unberuehrt(client):
    setup_fake_model(client)
    schluessel = _schluessel(client, ["api"])
    assert client.get("/v1/models", headers={"X-API-Key": schluessel}).status_code == 200


def test_mcp_server_hat_ein_rate_limit(client):
    _mcp_an(client)
    _setze(client, "rate_limit_gateway_per_minute", "2")
    ping = {"jsonrpc": "2.0", "id": 1, "method": "ping"}
    codes = [client.post("/mcp", headers=API_HEADERS, json=ping).status_code for _ in range(3)]
    assert codes == [200, 200, 429]


# --- 3. Start guard: production is everything except development ----------------------------

UNSICHER = {
    "api_key": "dev-api-key",
    "admin_api_key": "dev-admin-key",
    "encryption_key": None,
    "database_url": "postgresql+asyncpg://u:p@db/core",
}


@pytest.mark.parametrize("umgebung", ["prod", "Production", "staging", "produktion"])
def test_start_guard_greift_bei_jedem_nicht_entwicklungs_wert(umgebung):
    issues = collect_startup_issues(BootstrapConfig(environment=umgebung, **UNSICHER))
    assert len(issues) == 3, f"ENVIRONMENT={umgebung!r} schaltete den Guard ab"


@pytest.mark.parametrize("umgebung", ["development", "Development", "test", ""])
def test_entwicklung_bleibt_ausgenommen_meldet_aber_warnungen(umgebung):
    from app.core.startup_checks import collect_startup_warnings

    config = BootstrapConfig(environment=umgebung, **UNSICHER)
    assert collect_startup_issues(config) == []
    warnungen = " ".join(collect_startup_warnings(config))
    for marker in ("API_KEY", "ADMIN_API_KEY", "ENCRYPTION_KEY"):
        assert marker in warnungen


def test_buendel_ohne_prod_overlay_startet_weiter():
    """This is how a production instance runs: `ENVIRONMENT=development`, own keys, PostgreSQL."""
    from app.core.startup_checks import collect_startup_warnings

    config = BootstrapConfig(
        environment="development",
        api_key="eigener-api-schluessel-" + "k" * 20,
        admin_api_key="eigener-admin-schluessel-" + "a" * 20,
        encryption_key="x" * 44,
        database_url="postgresql+asyncpg://u:p@db/core",
    )
    assert collect_startup_issues(config) == []
    assert collect_startup_warnings(config) == []


# --- 4. Body limit in code, streamed ---------------------------------------------------------


def test_upload_ueber_der_grenze_wird_abgewiesen(client):
    setup_collection(client)
    _setze(client, "request_body_max_mb", "1")
    antwort = client.post(
        "/api/v1/ingestion/upload",
        headers=ADMIN_HEADERS,
        data={"collection": "docs"},
        files={"file": ("gross.txt", io.BytesIO(b"a" * (2 * 1024 * 1024)), "text/plain")},
    )
    assert antwort.status_code == 413
    assert antwort.json()["code"] == "PAYLOAD_TOO_LARGE"


def test_koerper_ohne_laengenangabe_wird_beim_lesen_abgebrochen(client):
    """Chunked, so without `Content-Length`: the limit counts along instead of trusting the
    announcement."""
    _setze(client, "request_body_max_mb", "1")

    def stuecke():
        for _ in range(40):
            yield b"b" * 64 * 1024  # 40 × 64 KB = 2,5 MB

    antwort = client.post(
        "/api/v1/ingestion/upload",
        headers={**ADMIN_HEADERS, "Content-Type": "multipart/form-data; boundary=grenze"},
        content=stuecke(),
    )
    assert antwort.status_code == 413


def test_upload_unter_der_grenze_laeuft_wie_bisher(client):
    setup_collection(client)
    _setze(client, "request_body_max_mb", "1")
    antwort = client.post(
        "/api/v1/ingestion/upload",
        headers=ADMIN_HEADERS,
        data={"collection": "docs"},
        files={"file": ("klein.txt", io.BytesIO(b"Ein kleiner Text."), "text/plain")},
    )
    assert antwort.status_code == 200, antwort.text


def test_anhang_wird_beim_ueberschreiten_abgebrochen_nicht_erst_gelesen():
    """The note attachments read `request.body()` in full and measured afterwards."""
    from app.api.body_limit import read_body_limited
    from app.core.errors import ApiError

    gelesen = []

    class Anfrage:
        headers: dict[str, str] = {}

        async def stream(self):
            for i in range(100):
                gelesen.append(i)
                yield b"x" * 8

    with pytest.raises(ApiError) as fehler:
        asyncio.run(read_body_limited(Anfrage(), 10, "ATTACHMENT_TOO_LARGE", "Attachment"))  # type: ignore[arg-type]
    assert fehler.value.status_code == 413
    assert len(gelesen) == 2, "der Körper wurde nach dem Überschreiten weitergelesen"


# --- 5. Rate limit per human behind an act_as key (ADR-056) -------------------------------


def test_act_as_schluessel_zaehlt_je_mensch(client):
    """Apps speaks for all users with one key — before, the whole house shared one limit."""
    _setze(client, "rate_limit_gateway_per_minute", "2")
    schluessel = _schluessel(client, ["api", "act_as"])

    def abruf(mensch: str) -> int:
        return client.get(
            "/api/v1/sessions/irgendeine",
            headers={"X-API-Key": schluessel, "X-End-User": mensch},
        ).status_code

    assert [abruf("alice") for _ in range(3)] == [200, 200, 429]
    assert abruf("bob") == 200, "bob zahlte für alice"


def test_act_as_schluessel_ohne_identitaet_zaehlt_am_schluessel(client):
    _setze(client, "rate_limit_gateway_per_minute", "2")
    schluessel = _schluessel(client, ["api", "act_as"])
    codes = [
        client.get("/api/v1/sessions/irgendeine", headers={"X-API-Key": schluessel}).status_code
        for _ in range(3)
    ]
    assert codes == [200, 200, 429]


def test_end_user_header_ohne_act_as_oeffnet_keinen_bucket(client):
    """Without `act_as` Core does not adopt the identity — a random name per request must
    therefore not shake off the limit (the same gap as the random key in ADR-038)."""

    _setze(client, "rate_limit_gateway_per_minute", "2")
    schluessel = _schluessel(client, ["api"])
    codes = [
        client.get(
            "/api/v1/sessions/irgendeine",
            headers={"X-API-Key": schluessel, "X-End-User": _zufall()},
        ).status_code
        for _ in range(3)
    ]
    assert codes == [200, 200, 429]
