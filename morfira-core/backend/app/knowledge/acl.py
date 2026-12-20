"""Document-permissioning for RAG: enforce mirrored source ACLs against the requesting principal.

A document's ``acl`` is a list of allowed principal/group tokens mirrored from the source; NULL or
empty means public (visible to everyone). At retrieval, a document is allowed iff it is public or
its ACL shares at least one token with the principal.

**Three states, no implicit "see everything" (ADR-018).** The old model conflated "no principal"
with "no enforcement", which made every caller that forgot to set one a silent bypass (audit S-02).
The scope is therefore explicit:

- ``UNRESTRICTED`` — no filtering. System context (no HTTP request: heartbeats, evaluation runs,
  scheduled agents) and admin-scoped callers. Set deliberately, never inferred from absence.
- ``frozenset`` of tokens — an end user; documents must share a token (public ones always pass).
  An **empty** frozenset is a valid, meaningful value: an anonymous caller sees only public
  documents. This is the fail-closed default for HTTP requests, applied centrally by
  ``PrincipalMiddleware`` so no route can forget it.

The scope reaches retrieval through the ``current_principal`` context variable, so the many
``retrieve()`` call sites need no signature change; an explicit ``retrieve(principal_tokens=...)``
still wins over the context var (used by the admin retrieval tester)."""

from collections.abc import Iterable
from contextvars import ContextVar


class _Unrestricted:
    """Sentinel for 'no ACL enforcement'. A distinct type (not ``None``) so that forgetting to set
    a scope can never be mistaken for permission to see everything."""

    __slots__ = ()

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return "UNRESTRICTED"


UNRESTRICTED = _Unrestricted()

#: Either unrestricted (system/admin) or the end user's group tokens.
type AclScope = frozenset[str] | _Unrestricted

#: System context by default: code running outside an HTTP request is trusted (there is no external
#: caller to restrict). Every HTTP request gets an explicit scope from ``PrincipalMiddleware``.
current_principal: ContextVar[AclScope] = ContextVar("current_principal", default=UNRESTRICTED)


#: The end user behind the current request (``X-End-User``), or ``None`` for system/admin context.
#: Kept beside the scope because authorship (who owns a note) is a different question from
#: visibility (which groups may read it).
current_end_user: ContextVar[str | None] = ContextVar("current_end_user", default=None)

#: Prefix turning a user name into an ACL token, so a personal note needs no second mechanism:
#: ``acl=["user:alice"]`` is enforced by the very same group check.
USER_TOKEN_PREFIX = "user:"


def user_token(name: str) -> str:
    """ACL token identifying one person (see ``USER_TOKEN_PREFIX``)."""
    return f"{USER_TOKEN_PREFIX}{name}"


def principal_from_header(value: str | None, end_user: str | None = None) -> frozenset[str]:
    """Parse a comma-separated ``X-End-User-Groups`` header into tokens.

    An absent or empty header yields an **empty** frozenset — an identified-as-anonymous caller that
    may only see public documents — not ``UNRESTRICTED``. When ``end_user`` is given, that person's
    own token is included, so personal notes resolve through the normal ACL path."""
    tokens = {token.strip() for token in (value or "").split(",") if token.strip()}
    if end_user:
        tokens.add(user_token(end_user))
    return frozenset(tokens)


def enforces(scope: AclScope) -> bool:
    """Whether this scope filters at all. ``UNRESTRICTED`` does not; any token set does — including
    the empty one. Callers ask this instead of type-checking the sentinel themselves."""
    return not isinstance(scope, _Unrestricted)


def has_token(scope: AclScope, token: str) -> bool:
    """Does this principal carry a given attribute — a group, a `user:<name>`?

    Unrestricted always means yes: Admin and system context have every role. This is asked
    where a **role** decides on an action (e.g. approving, ADR-025) — as opposed to
    `scope_allows`, which decides on the visibility of a document."""
    if not enforces(scope):
        return True
    assert not isinstance(scope, _Unrestricted)  # narrowed by enforces()
    return token in scope


def scope_allows(scope: AclScope, acl: list[str] | None) -> bool:
    """Visibility of one document under a scope — the single decision point for retrieval."""
    if not enforces(scope):
        return True
    assert not isinstance(scope, _Unrestricted)  # narrowed by enforces()
    return acl_allows(acl, scope)


def acl_allows(acl: list[str] | None, tokens: Iterable[str]) -> bool:
    """A document is visible if it is public (no ACL) or shares a token with the principal."""
    if not acl:
        return True
    return bool(set(acl) & set(tokens))
