"""API authentication via a provider chain (ADR-010).

Order: DB-managed keys (`api_keys`, hashed) → plugin providers
(`auth_provider`, header-only e.g. OIDC) → bootstrap `.env` keys (fallback so a
fresh deployment starts without DB keys). The first provider returning a
`Principal` wins; routes gate on `scopes` (`admin`/`api`) instead of a boolean
admin flag. `require_api_key`/`require_admin_key` keep their names so this stays
the single auth seam.
"""

import hashlib
import hmac
import logging
from datetime import UTC, datetime

from fastapi import Request
from sqlalchemy import select

from app.autonomy.usage_context import (
    APPS_USAGE_HEADER,
    APPS_USAGE_VALUE,
    SOURCE_ADMIN,
    SOURCE_API,
    SOURCE_APPS,
    SOURCE_MCP,
    set_source,
)
from app.core.config import get_config
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import ApiKey
from app.knowledge.acl import (
    UNRESTRICTED,
    current_end_user,
    current_principal,
    principal_from_header,
)
from app.pluginkernel.contracts import AuthRequest, Principal

logger = logging.getLogger(__name__)

SCOPE_ADMIN = "admin"
SCOPE_API = "api"
#: Permission to speak for an end user: only keys carrying this scope may pass an identity via
#: `X-End-User-Groups` (ADR-018). Without it the header is ignored, so possession of any API key
#: is not enough to impersonate a group. Server-to-server callers (Morfira) get this scope.
SCOPE_ACT_AS = "act_as"
#: An access for third-party consumers via MCP. It sees **only** the documents of the groups stored
#: on its
#: key (`api_keys.principal_groups`, mig. 0034) — never everything, not even
#: if the same key accidentally carries `admin` (see `_apply_acl_scope`).
#: And it applies **only** on the MCP server (ADR-038, `_mcp_only`): there it needs no `api`, and
#: with
#: `mcp` a key reaches no other route.
SCOPE_MCP = "mcp"

#: **The** set of grantable scopes — here and nowhere else. The administration API kept
#: its own list, and when `mcp` was added nobody updated it: an MCP access could
#: therefore only be created by hand in the database, i.e. past any validation. A scope
#: that is missing here is a dead scope.
#: Guard: `tests/test_auth.py::test_every_scope_is_grantable`.
KNOWN_SCOPES = frozenset({SCOPE_ADMIN, SCOPE_API, SCOPE_ACT_AS, SCOPE_MCP})


def _matches(candidate: str | None, expected: str) -> bool:
    if not candidate or not expected:
        return False
    return hmac.compare_digest(candidate.encode(), expected.encode())


def hash_key(key: str) -> str:
    """SHA-256 hex digest used to store/look up API keys (not reversible)."""
    return hashlib.sha256(key.encode()).hexdigest()


def _bearer(headers: dict[str, str]) -> str | None:
    auth = headers.get("authorization")
    if auth and auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return None


def _present_tokens(req: AuthRequest) -> list[str]:
    """Candidate secrets presented on the request (any auth header)."""
    tokens = [req.headers.get("x-admin-key"), req.headers.get("x-api-key"), _bearer(req.headers)]
    seen: list[str] = []
    for token in tokens:
        if token and token not in seen:
            seen.append(token)
    return seen


async def _db_key_provider(req: AuthRequest) -> Principal | None:
    tokens = _present_tokens(req)
    if not tokens:
        return None
    try:
        async with get_session_factory()() as session:
            for token in tokens:
                digest = hash_key(token)
                row = (
                    await session.execute(select(ApiKey).where(ApiKey.key_hash == digest))
                ).scalar_one_or_none()
                if (
                    row is not None
                    and row.active
                    and row.deleted_at is None
                    and hmac.compare_digest(row.key_hash, digest)
                ):
                    row.last_used_at = datetime.now(UTC)
                    await session.commit()
                    return Principal(
                        subject=row.name,
                        scopes=tuple(row.scopes or ()),
                        kind="api_key",
                        groups=tuple(str(g) for g in (row.principal_groups or ())),
                    )
    except Exception:  # fresh deployment before migration / DB hiccup → defer
        logger.warning("DB api-key lookup failed; falling back", exc_info=True)
    return None


def _bootstrap_provider(req: AuthRequest) -> Principal | None:
    cfg = get_config()
    # Can be switched off once DB keys are set up (K6). They win in the chain anyway
    # — the switch makes the key from the environment finally ineffective and thus
    # rotatable, without a second, silent access remaining open anywhere.
    if not cfg.bootstrap_keys_enabled:
        return None
    admin_token = req.headers.get("x-admin-key") or _bearer(req.headers)
    api_token = req.headers.get("x-api-key") or _bearer(req.headers)
    if _matches(admin_token, cfg.admin_api_key):
        return Principal("admin", (SCOPE_ADMIN, SCOPE_API), "bootstrap")
    if _matches(api_token, cfg.api_key):
        return Principal("api", (SCOPE_API,), "bootstrap")
    return None


async def _plugin_providers(req: AuthRequest) -> Principal | None:
    try:
        from app.pluginkernel.registry import get_plugin_registry

        providers = get_plugin_registry().by_type("auth_provider")
    except Exception:
        return None
    for provider in providers:
        try:
            principal = await provider.authenticate(req)  # type: ignore[attr-defined]
        except Exception:
            logger.warning("auth provider %s failed", type(provider).__name__, exc_info=True)
            continue
        if principal is not None:
            return principal
    return None


def _auth_request(request: Request) -> AuthRequest:
    headers = {k.lower(): v for k, v in request.headers.items()}
    return AuthRequest(method=request.method, path=request.url.path, headers=headers)


def _reject(request: Request, key_provided: bool) -> ApiError:
    client = request.client.host if request.client else "unknown"
    if key_provided:
        logger.critical(
            "auth failed: INVALID key on %s %s from %s", request.method, request.url.path, client
        )
    else:
        logger.warning(
            "auth failed: missing key on %s %s from %s", request.method, request.url.path, client
        )
    return ApiError(401, "UNAUTHORIZED", "Invalid or missing API key")


async def authenticate(request: Request) -> Principal:
    """Run the provider chain; raise 401 if no provider authenticates."""
    req = _auth_request(request)
    for principal in (
        await _db_key_provider(req),
        await _plugin_providers(req),
        _bootstrap_provider(req),
    ):
        if principal is not None:
            return principal
    raise _reject(request, key_provided=bool(_present_tokens(req)))


def _apply(request: Request, principal: Principal) -> None:
    # Keep `principal` short for the request log; admin stays "admin".
    request.state.principal = "admin" if SCOPE_ADMIN in principal.scopes else principal.subject
    request.state.scopes = principal.scopes
    # Who exactly — for the audit trail (K5). The name above is condensed to "admin" for admin keys;
    # a DB key "core-console" and the bootstrap key were thus
    # indistinguishable in the trail, although `Principal.kind` knows both.
    request.state.actor_key = principal.subject
    request.state.actor_kind = principal.kind
    _apply_acl_scope(request, principal)
    _apply_identity(request, principal)
    set_source(booking_source(request, principal))


#: The path of the MCP server (`mcp_server.router`, prefix `/mcp`).
MCP_PATH = "/mcp"


def booking_source(request: Request, principal: Principal) -> str:
    """The origin of the bookings of this request (ADR-071).

    Order as with visibility — the narrower first: an MCP access (or any call to the
    MCP server) stays `mcp:<access>`, even if it also sent the header from Morfira; its
    consumption is never one that Morfira counted. Then the header with which Morfira says
    that it counts the call itself (`X-Morfira-Usage: apps`, set only on the core connection
    of Apps); then administration; otherwise an ordinary caller.

    The header is a property of the **path**, not of the key: Apps addresses the core depending on
    the
    installation with the `act_as` key or the bootstrap key, and with the same
    `act_as` key it also calls endpoints that it does not book. Whoever forges it only removes their
    consumption from Morfira's total — the budgets and the overview of the core still count
    it.
    """
    if SCOPE_MCP in principal.scopes or request.url.path.rstrip("/") == MCP_PATH:
        # The same name as the session `mcp:<access>` of the MCP server (`request.state.principal`).
        return f"{SOURCE_MCP}:{getattr(request.state, 'principal', None) or principal.subject}"
    if (request.headers.get(APPS_USAGE_HEADER) or "").strip().lower() == APPS_USAGE_VALUE:
        return SOURCE_APPS
    if SCOPE_ADMIN in principal.scopes:
        return SOURCE_ADMIN
    return SOURCE_API


def _apply_acl_scope(request: Request, principal: Principal) -> None:
    """Widen the request's fail-closed ACL scope for callers that have earned it (ADR-018).

    `PrincipalMiddleware` starts every request at "public documents only". Admin callers are the
    system itself and see everything; a caller holding `act_as` speaks for an end user and gets
    that user's groups. Everyone else keeps the restrictive default — an API key alone never
    unlocks ACL-protected documents, and never lets its holder claim someone else's groups.

    **`mcp` is the third way, and it is checked first — on purpose.** A foreign consumer is
    neither the system (so `admin` would be wrong) nor a stand-in for a person (so `act_as`
    has nobody to speak for). Its groups hang on the key itself, set by the operator. Testing
    it before `admin` means a key that carries both scopes still stays confined: an accidental
    `admin` on an MCP access must not silently turn it into `UNRESTRICTED`. Narrower wins.

    **Visibility only.** Who the call *is* is decided by `_apply_identity` (K5) — ADR-018
    (addendum K2) separates the two questions, and here they hung together: the admin branch
    returned
    before the identity was read.
    """
    if SCOPE_MCP in principal.scopes:
        # Empty tuple → empty frozenset → public documents only. Never UNRESTRICTED.
        current_principal.set(frozenset(principal.groups))
        return
    if SCOPE_ADMIN in principal.scopes:
        current_principal.set(UNRESTRICTED)
        return
    if SCOPE_ACT_AS in principal.scopes:
        end_user = (request.headers.get("x-end-user") or "").strip() or None
        current_end_user.set(end_user)
        current_principal.set(
            principal_from_header(request.headers.get("x-end-user-groups"), end_user)
        )


def _apply_identity(request: Request, principal: Principal) -> None:
    """Who stands behind the call? (K5)

    **Separate from `_apply_acl_scope`, and that is the core.** There it is about *visibility* —
    what this call may see —, here about *authorship*: who did it. ADR-018 (addendum
    K2) names that as two questions; in the code they hung together in one function, and the
    admin branch returned **before** the `act_as` check. An admin key that
    sent `X-End-User` was therefore ignored.

    **Why an admin key needs no `act_as` for this:** `act_as` is a
    *visibility* permission — it allows claiming foreign groups and thereby seeing
    ACL-protected documents. An admin key is `UNRESTRICTED` anyway; the
    statement "I act for alice" gains it nothing, it only says who it was. Authorship
    is a log entry, not a right. For every other key `act_as` stays mandatory.

    Visibility stays untouched: admin is and remains `UNRESTRICTED` (guard
    `tests/test_acl.py`).

    The identity travels as an unsigned header — deliberately (ADR-018): Apps↔Core crosses no
    trust boundary, whoever has the key can claim any identity. That is the pattern
    "trusted subsystem" and is explicitly not opened up here.
    """
    darf = SCOPE_ADMIN in principal.scopes or SCOPE_ACT_AS in principal.scopes
    if not darf:
        return
    end_user = (request.headers.get("x-end-user") or "").strip() or None
    request.state.end_user = end_user
    # For admin callers `_apply_acl_scope` does not set the identity (there UNRESTRICTED wins
    # and returns) — for the trail it is recorded here anyway.
    if end_user and SCOPE_ADMIN in principal.scopes:
        current_end_user.set(end_user)


def _mcp_only(principal: Principal) -> bool:
    """An MCP access applies only on the MCP server (ADR-038).

    It used to have to carry `api` to reach `/mcp` — and thereby also reached
    `/v1/chat/completions` with **every** registry model, under the global budget instead of its
    own (`mcp_client`) and without MCP audit. Now it carries `mcp` alone, and where `mcp` is
    present,
    it ends outside `/mcp` — even if the key additionally carries `api` or `admin`:
    the narrower scope wins, the same rule as in `_apply_acl_scope`."""
    return SCOPE_MCP in principal.scopes


async def require_api_key(request: Request) -> str:
    principal = await authenticate(request)
    if SCOPE_API not in principal.scopes and SCOPE_ADMIN not in principal.scopes:
        raise _reject(request, key_provided=True)
    if _mcp_only(principal):
        raise _reject(request, key_provided=True)
    _apply(request, principal)
    return request.state.principal


async def require_admin_key(request: Request) -> str:
    principal = await authenticate(request)
    if SCOPE_ADMIN not in principal.scopes or _mcp_only(principal):
        raise _reject(request, key_provided=True)
    _apply(request, principal)
    return "admin"


async def require_mcp_key(request: Request) -> str:
    """Access to the MCP server: an MCP access (`mcp`) **or** an ordinary key
    (`api`/`admin`), as before. Only here is `mcp` accepted without `api` (ADR-038)."""
    principal = await authenticate(request)
    if not {SCOPE_API, SCOPE_ADMIN, SCOPE_MCP} & set(principal.scopes):
        raise _reject(request, key_provided=True)
    _apply(request, principal)
    return request.state.principal
