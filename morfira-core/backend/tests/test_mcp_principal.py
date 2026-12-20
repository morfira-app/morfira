"""Spike V2 — an MCP access carries its own groups and is never `UNRESTRICTED`.

The finding: an API key so far knew only
two routes to ACL-protected documents — `admin` (sees everything) and `act_as` (speaks for an
end user, groups from the header). Neither fits a foreign consumer, and in
practice he therefore got `admin` — which made every source ACL ineffective.

The third route attaches the groups to the **key** (`api_keys.principal_groups`, mig. 0034).
These tests prove the three promises that hang on it, and that the retrieval primitive
already enforces them — without `retrieve()` having to change its signature.
"""

from types import SimpleNamespace

from app.api.auth import SCOPE_ACT_AS, SCOPE_ADMIN, SCOPE_API, SCOPE_MCP, _apply_acl_scope
from app.knowledge.acl import UNRESTRICTED, current_principal, enforces, scope_allows
from app.pluginkernel.contracts import Principal


def _scope_for(principal: Principal, headers: dict[str, str] | None = None):
    """Applies the ACL derivation and returns the scope that was set."""
    token = current_principal.set(frozenset())
    try:
        request = SimpleNamespace(headers=headers or {}, state=SimpleNamespace())
        _apply_acl_scope(request, principal)
        return current_principal.get()
    finally:
        current_principal.reset(token)


def test_mcp_key_gets_its_own_groups_not_unrestricted():
    scope = _scope_for(
        Principal(subject="crm-team", scopes=(SCOPE_API, SCOPE_MCP), groups=("hr", "finance"))
    )
    assert scope == frozenset({"hr", "finance"})
    # The decisive difference to `admin`: this scope filters at all.
    assert enforces(scope) is True


def test_mcp_without_groups_sees_only_public_documents():
    # Fail-closed: an access without explicitly granted groups gets the empty set —
    # not UNRESTRICTED, and no error either.
    scope = _scope_for(Principal(subject="neu", scopes=(SCOPE_API, SCOPE_MCP)))
    assert scope == frozenset()
    assert enforces(scope) is True


def test_mcp_wins_over_an_accidental_admin_scope():
    """The narrower scope wins — otherwise a typo on creation lifts the ACL."""
    scope = _scope_for(
        Principal(subject="crm-team", scopes=(SCOPE_ADMIN, SCOPE_MCP), groups=("hr",))
    )
    assert scope == frozenset({"hr"})
    assert scope is not UNRESTRICTED


def test_mcp_ignores_the_end_user_groups_header():
    """The rights hang on the key, not on a claim by the caller.

    An MCP access must not give itself additional groups via a header — that would be exactly the
    gap that `act_as` deliberately puts behind a scope of its own."""
    scope = _scope_for(
        Principal(subject="crm-team", scopes=(SCOPE_API, SCOPE_MCP), groups=("hr",)),
        headers={"x-end-user-groups": "board,vorstand", "x-end-user": "chef"},
    )
    assert scope == frozenset({"hr"})


def test_act_as_and_admin_keep_working():
    """The two existing routes are unchanged — the third comes in additively beside them."""
    assert _scope_for(Principal(subject="sys", scopes=(SCOPE_ADMIN,))) is UNRESTRICTED
    assert _scope_for(
        Principal(subject="apps", scopes=(SCOPE_API, SCOPE_ACT_AS)),
        headers={"x-end-user-groups": "hr"},
    ) == frozenset({"hr"})
    # A plain API key stays at the middleware's restrictive default.
    assert _scope_for(Principal(subject="plain", scopes=(SCOPE_API,))) == frozenset()


def test_retrieval_primitive_already_enforces_the_mcp_scope():
    """The proof that finding 3 is closed — without a signature change to `retrieve()`.

    According to its docstring `scope_allows` is the *single decision point* of retrieval. What
    holds
    here therefore holds for every query that runs through the scope."""
    scope = _scope_for(Principal(subject="crm-team", scopes=(SCOPE_API, SCOPE_MCP), groups=("hr",)))
    assert scope_allows(scope, None) is True  # public
    assert scope_allows(scope, []) is True  # public
    assert scope_allows(scope, ["hr"]) is True  # own group
    assert scope_allows(scope, ["board"]) is False  # foreign group
    assert scope_allows(scope, ["board", "hr"]) is True  # one overlap suffices

    # For comparison: with `admin` the same check always comes out positive — that was the finding.
    admin_scope = _scope_for(Principal(subject="sys", scopes=(SCOPE_ADMIN,)))
    assert scope_allows(admin_scope, ["board"]) is True
