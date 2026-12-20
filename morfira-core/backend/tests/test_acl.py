"""Document-permissioning (ACL mirroring): retrieval respects mirrored source ACLs.

Pure checks for the enforcement primitive + end-to-end via the retrieval tester (explicit
principal) and the gateway (the end user's groups arrive via the X-End-User-Groups header)."""

import io

from app.knowledge.acl import (
    UNRESTRICTED,
    acl_allows,
    enforces,
    principal_from_header,
    scope_allows,
)
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection
from tests.test_openai_gateway import setup_fake_model
from tests.test_setups import create_setup

UPLOAD = "/api/v1/ingestion/upload"
RETRIEVAL_TEST = "/api/v1/admin/retrieval-test"


def _upload(client, collection: str, filename: str, text: str, acl: str | None = None) -> None:
    data = {"collection": collection}
    if acl is not None:
        data["acl"] = acl
    res = client.post(
        UPLOAD,
        headers=ADMIN_HEADERS,  # ingesting is administration (ADR-035)
        data=data,
        files={"file": (filename, io.BytesIO(text.encode()), "text/plain")},
    )
    assert res.status_code == 200, res.text


def _set(client, key: str, value: str) -> None:
    res = client.put(f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value})
    assert res.status_code == 200, res.text


def test_acl_allows_public_and_membership():
    assert acl_allows(None, {"hr"}) is True  # public
    assert acl_allows([], {"hr"}) is True  # public
    assert acl_allows(["hr"], {"hr", "x"}) is True
    assert acl_allows(["hr", "board"], {"board"}) is True
    assert acl_allows(["hr"], {"sales"}) is False


def test_principal_from_header_parsing():
    # Absent/blank header = an identified-as-anonymous caller (public documents only), NOT
    # "unrestricted" — that distinction is the whole point of ADR-018.
    assert principal_from_header(None) == frozenset()
    assert principal_from_header("   ") == frozenset()
    assert principal_from_header("hr, finance ,") == frozenset({"hr", "finance"})


def test_scope_semantics():
    """The three states: unrestricted sees all, tokens filter, empty tokens = public only."""
    secret = ["hr"]
    assert enforces(UNRESTRICTED) is False
    assert enforces(frozenset()) is True

    assert scope_allows(UNRESTRICTED, secret) is True  # system context
    assert scope_allows(frozenset({"hr"}), secret) is True  # member
    assert scope_allows(frozenset({"sales"}), secret) is False  # non-member
    assert scope_allows(frozenset(), secret) is False  # anonymous → no ACL'd documents
    assert scope_allows(frozenset(), None) is True  # …but public ones always pass


def _retrieve(client, principal=None):
    body = {"collection": "docs", "query": "thema", "max_distance": 2.0, "top_k": 10}
    if principal is not None:
        body["principal"] = principal
    return client.post(RETRIEVAL_TEST, headers=ADMIN_HEADERS, json=body).json()


def test_retrieval_tester_filters_by_principal(client):
    setup_collection(client)
    _upload(client, "docs", "public.txt", "thema oeffentlich fuer alle")
    _upload(client, "docs", "secret.txt", "thema vertraulich nur hr", acl="hr")

    # No principal → unrestricted (both visible).
    assert {h["uri"] for h in _retrieve(client)["hits"]} == {"public.txt", "secret.txt"}
    # HR member sees both.
    assert {h["uri"] for h in _retrieve(client, ["hr"])["hits"]} == {"public.txt", "secret.txt"}
    # Sales sees only the public document.
    assert {h["uri"] for h in _retrieve(client, ["sales"])["hits"]} == {"public.txt"}


def _act_as_key(client) -> dict[str, str]:
    """Create an API key allowed to speak for end users (the Morfira server case)."""
    res = client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "apps-server", "scopes": ["api", "act_as"]},
    )
    assert res.status_code in (200, 201), res.text
    return {"X-API-Key": res.json()["key"]}


def _sources(client, headers, body) -> set[str]:
    res = client.post("/v1/chat/completions", headers=headers, json=body)
    assert res.status_code == 200, res.text
    return {s["uri"] for s in res.json().get("sources", [])}


def _acl_fixture(client) -> dict:
    setup_collection(client)
    setup_fake_model(client)
    _set(client, "retriever_max_distance", "2.0")  # fake embeddings: include all candidates
    _upload(client, "docs", "public.txt", "thema oeffentlich")
    _upload(client, "docs", "secret.txt", "thema vertraulich", acl="hr")
    create_setup(client, "ragbot", collections=[{"collection": "docs"}])  # mode rag (default)
    return {"model": "ragbot", "messages": [{"role": "user", "content": "thema"}]}


def test_gateway_is_fail_closed_without_identity(client):
    """ADR-018: a plain API key carries no identity, so it must not unlock ACL'd documents.

    This is the S-02 regression guard — the old behaviour returned *everything* here."""
    body = _acl_fixture(client)
    assert _sources(client, API_HEADERS, body) == {"public.txt"}


def test_end_user_groups_require_the_act_as_scope(client):
    """A key without `act_as` cannot claim someone else's groups — the header is ignored."""
    body = _acl_fixture(client)
    hr_header = {**API_HEADERS, "X-End-User-Groups": "hr"}
    # Plain api key claiming to be HR: ignored, still public only.
    assert _sources(client, hr_header, body) == {"public.txt"}

    # The same claim from a key that is allowed to speak for users does pass through.
    act_as = _act_as_key(client)
    assert _sources(client, {**act_as, "X-End-User-Groups": "hr"}, body) == {
        "public.txt",
        "secret.txt",
    }
    # …and it still filters correctly for a different group.
    assert _sources(client, {**act_as, "X-End-User-Groups": "sales"}, body) == {"public.txt"}
    # No header at all on an act_as key = anonymous end user → public only.
    assert _sources(client, act_as, body) == {"public.txt"}


def test_admin_scope_is_unrestricted(client):
    """The admin key is the system itself and keeps seeing everything."""
    body = _acl_fixture(client)
    assert _sources(client, ADMIN_HEADERS, body) == {"public.txt", "secret.txt"}


def test_native_setup_endpoint_enforces_acl(client):
    """S-02 covered the *native* route too: it never set a principal and leaked every document."""
    _acl_fixture(client)
    res = client.post("/api/v1/x/ragbot", headers=API_HEADERS, json={"question": "thema"})
    assert res.status_code == 200, res.text
    assert {s["uri"] for s in res.json().get("sources", [])} == {"public.txt"}
