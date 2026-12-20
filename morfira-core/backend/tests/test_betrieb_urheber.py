"""K5: the change log names the human, not just “admin".

The finding was not that the identity was missing — `act_as` and `X-End-User` have existed since
ADR-018,
and notes, memory and history have long used them as author. It just did not reach the
audit trail: `_apply_acl_scope` **returned** in the admin branch before the identity
was read, and `_apply` condensed every admin key to the literal “admin".

So behind every change from the Core console stood the same entry — no matter who made it.
"""

import pytest
from sqlalchemy import select

from app.db.audit_service import urheber
from app.db.database import get_session_factory
from app.db.models import AuditLog
from tests.conftest import ADMIN_HEADERS


async def _eintraege() -> list[AuditLog]:
    async with get_session_factory()() as session:
        return list(
            (await session.execute(select(AuditLog).order_by(AuditLog.created_at.desc())))
            .scalars()
            .all()
        )


# --- The name form ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("actor", "end_user", "erwartet"),
    [
        ("admin", "alice", "admin:alice"),
        ("admin", None, "admin"),
        ("admin", "", "admin"),
        (None, "alice", "alice"),
        (None, None, None),
    ],
)
def test_urheber_folgt_der_praefix_konvention(actor, end_user, erwartet):
    """`<role>:<human>` — the same form the MCP route has always used (`mcp:<name>`).

    No new column: any evaluation that filters for “admin" today still finds everything with a
    prefix comparison."""
    assert urheber(actor, end_user) == erwartet


def test_der_name_passt_in_die_spalte():
    """`audit_log.actor` is `String(100)` — a value that is too long would otherwise topple the
    entry."""
    lang = urheber("admin", "x" * 300)
    assert lang is not None and len(lang) <= 100


# --- The route through the request --------------------------------------------------------


async def test_eine_aenderung_nennt_den_menschen_dahinter(client):
    """The core of K5. Before, every change from the console said “admin" here."""
    antwort = client.put(
        "/api/v1/admin/settings/log_retention_days",
        headers={**ADMIN_HEADERS, "X-End-User": "alice"},
        json={"value": "60"},
    )
    assert antwort.status_code == 200, antwort.text

    eintraege = await _eintraege()
    assert eintraege, "nichts protokolliert"
    assert eintraege[0].actor == "admin:alice"


async def test_ohne_angabe_bleibt_es_wie_bisher(client):
    """No break for callers that send no identity — the trail stays readable."""
    antwort = client.put(
        "/api/v1/admin/settings/log_retention_days", headers=ADMIN_HEADERS, json={"value": "60"}
    )
    assert antwort.status_code == 200, antwort.text

    eintraege = await _eintraege()
    assert eintraege[0].actor == "admin"


async def test_der_schluessel_steht_im_detail_nicht_in_der_spalte(client):
    """Which access was it? A side question — and `detail` is the place for side questions.

    Until here a DB key “core-console" could **not be told apart** from the bootstrap key in the
    trail, although `Principal.kind` knows both.
    """
    # The bootstrap admin key carries the name “admin" — equal to the actor, so no
    # addition. A DB key would be named differently and would then appear in the detail.
    client.put(
        "/api/v1/admin/settings/log_retention_days",
        headers={**ADMIN_HEADERS, "X-End-User": "alice"},
        json={"value": "60"},
    )
    eintraege = await _eintraege()
    detail = eintraege[0].detail or {}
    assert "key" not in detail, "der Bootstrap-Schlüssel heißt admin — kein Zusatz nötig"


async def test_ein_angelegter_schluessel_ist_im_trail_unterscheidbar(client):
    """With a DB key its name appears in the detail — the question “which access?" has an
    answer, without `actor` losing its form."""
    angelegt = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "core-console", "scopes": ["admin"]},
    )
    assert angelegt.status_code == 201, angelegt.text
    schluessel = angelegt.json()["key"]

    client.put(
        "/api/v1/admin/settings/log_retention_days",
        headers={"X-Admin-Key": schluessel, "X-End-User": "bob"},
        json={"value": "45"},
    )
    eintraege = await _eintraege()
    assert eintraege[0].actor == "admin:bob"
    assert (eintraege[0].detail or {}).get("key") == "core-console"


# --- The boundary: authorship is not a permission -----------------------------------------


async def test_ein_gewoehnlicher_api_schluessel_kann_keine_identitaet_behaupten(client):
    """`act_as` remains mandatory for everyone except admin.

    For an admin key, the statement “I act for alice" is no gain in permissions — it is
    `UNRESTRICTED` anyway. For anyone else it would be one, because visibility depends on it
    via `X-End-User-Groups`."""
    from app.api.auth import SCOPE_API, Principal, _apply_identity

    class FakeRequest:
        def __init__(self, headers):
            self.headers = headers
            self.state = type("S", (), {})()

    req = FakeRequest({"x-end-user": "mallory"})
    _apply_identity(req, Principal("fremd", (SCOPE_API,), "api_key"))
    assert getattr(req.state, "end_user", None) is None


async def test_admin_bleibt_acl_seitig_unbeschraenkt(client):
    """The promise from ADR-018 that K5 must **not** touch: only authorship was
    decoupled, not visibility."""
    from app.api.auth import SCOPE_ADMIN, Principal, _apply_acl_scope
    from app.knowledge.acl import UNRESTRICTED, current_principal

    class FakeRequest:
        headers: dict[str, str] = {}

    _apply_acl_scope(FakeRequest(), Principal("admin", (SCOPE_ADMIN,), "bootstrap"))
    assert current_principal.get() is UNRESTRICTED
