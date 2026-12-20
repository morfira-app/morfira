"""Knowledge at the workplace (knowledge expansion M4, ADR-063).

The promise: **A note attached to a table in Apps comes along when working — and stays
attached when Apps renames.** The anchor is the property ``data_ref`` with all levels; filters in
list, search and agent tool find it, and renaming carries it along in every note, without
touching other text."""

import asyncio
import importlib.util
from pathlib import Path

import pytest
from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import KnowledgeGap
from app.knowledge.anchors import is_anchor, lies_under, rename_anchor, rewrite_anchors
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
RENAME = "/v1/morfira/anchors/rename"

ANKER = """---
data_ref:
  - "app:dach"
  - "app:dach/auftraege"
  - "app:dach/auftraege/dachart"
---
# Dachart Biber

Bei Biberschwanz immer zwei Lagen Unterspannbahn. Siehe app:dach/auftraege in der Liste.
"""

DATENSATZ = """---
data_ref:
  - "app:dach"
  - "app:dach/auftraege"
  - "app:dach/auftraege#A-1042"
quelle: Gespräch mit dem Meister
---
# Auftrag A-1042

Der Kunde will nur vormittags Lärm.
"""

FREMD = """---
data_ref:
  - "app:dachdecker/auftraege"
---
# Andere App

Gehört nicht zu dach.
"""


# --------------------------------------------------------------------------- reine Regeln


def test_an_anchor_names_an_app_a_table_a_field_or_a_record():
    for good in ("app:dach", "app:dach/auftraege", "app:dach/auftraege/dachart"):
        assert is_anchor(good)
    assert is_anchor("app:dach/auftraege#A-1042")
    assert is_anchor("app:dach/kunden#Müller GmbH")
    for bad in ("dach/auftraege", "app:Dach", "app:dach/auftraege/a/b", "app:dach#1", "app:"):
        assert not is_anchor(bad), bad


def test_a_rename_stops_at_the_name_boundary():
    assert lies_under("app:dach/auftraege#A-1", "app:dach")
    assert lies_under("app:dach/auftraege", "app:dach/auftraege")
    assert not lies_under("app:dachdecker/auftraege", "app:dach")
    assert not lies_under("app:dach/auftraege_alt", "app:dach/auftraege")
    assert rename_anchor("app:dach/auftraege#A-1", "app:dach/auftraege", "app:dach/auftrag") == (
        "app:dach/auftrag#A-1"
    )
    assert rename_anchor("app:dachdecker", "app:dach", "app:bedachung") is None


def test_only_the_anchors_change_never_the_text():
    neu = rewrite_anchors(ANKER, "app:dach/auftraege", "app:dach/auftrag")
    assert neu is not None
    assert '"app:dach/auftrag/dachart"' in neu
    assert '"app:dach"' in neu
    # In the text the name is only mentioned — not an entry that would need rewriting.
    assert "Siehe app:dach/auftraege in der Liste." in neu
    assert rewrite_anchors(FREMD, "app:dach", "app:bedachung") is None


def test_a_rename_that_would_touch_another_property_is_refused():
    """Replace, then prove: if the same name appears in a different entry, the note is not
    touched — better an anchor left over than a silently changed entry."""
    body = '---\ndata_ref: ["app:dach/auftraege"]\nsiehe: "app:dach/auftraege"\n---\nText\n'
    with pytest.raises(ValueError):
        rewrite_anchors(body, "app:dach/auftraege", "app:dach/auftrag")


# --------------------------------------------------------------------------- via the API


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "morfira-apps", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str, groups: str = "") -> dict[str, str]:
    headers = {"X-API-Key": key, "X-End-User": user}
    if groups:
        headers["X-End-User-Groups"] = groups
    return headers


def _note(client, headers, title, body, visibility="shared"):
    res = client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": body, "visibility": visibility},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _titles(client, headers, anchor: str) -> list[str]:
    res = client.get(f"{NOTES}?collection=docs&property=data_ref={anchor}", headers=headers)
    assert res.status_code == 200, res.text
    return [row["title"] for row in res.json()]


def test_the_table_finds_the_knowledge_about_its_field_and_its_records(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Dachart Biber", ANKER)
    _note(client, alice, "Auftrag A-1042", DATENSATZ)
    _note(client, alice, "Andere App", FREMD)

    assert _titles(client, alice, "app:dach/auftraege") == ["Auftrag A-1042", "Dachart Biber"]
    assert _titles(client, alice, "app:dach/auftraege%23A-1042") == ["Auftrag A-1042"]
    assert _titles(client, alice, "app:dach") == ["Auftrag A-1042", "Dachart Biber"]


def test_search_can_be_narrowed_to_an_anchor(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Dachart Biber", ANKER)
    _note(client, alice, "Andere App", FREMD)

    res = client.get(
        f"{NOTES}/search?q=Unterspannbahn&collection=docs&property=data_ref=app:dachdecker",
        headers=alice,
    )
    assert res.status_code == 200
    assert res.json() == []
    res = client.get(
        f"{NOTES}/search?q=Unterspannbahn&collection=docs&property=data_ref=app:dach",
        headers=alice,
    )
    assert [hit["title"] for hit in res.json()] == ["Dachart Biber"]
    # A narrowed empty search says nothing about the existing data — no gap.
    assert _gaps() == []


def _gaps() -> list[str]:
    async def load() -> list[str]:
        async with get_session_factory()() as session:
            return [row.question for row in (await session.execute(select(KnowledgeGap))).scalars()]

    return asyncio.run(load())


def test_only_the_apps_server_may_rename_anchors(client):
    setup_collection(client)
    body = {"from": "app:dach/auftraege", "to": "app:dach/auftrag"}
    assert client.post(RENAME, headers=API_HEADERS, json=body).status_code == 403
    key = _act_as_key(client)
    assert client.post(RENAME, headers=_as(key, "chef"), json=body).status_code == 200
    assert client.post(RENAME, headers=ADMIN_HEADERS, json=body).status_code == 200


def test_rename_rejects_what_is_not_a_name(client):
    setup_collection(client)
    key = {"X-API-Key": _act_as_key(client)}
    for body in (
        {"from": "app:dach/auftraege#A-1", "to": "app:dach/auftraege#A-2"},  # Datensatz
        {"from": "app:dach/auftraege", "to": "app:dach"},  # andere Ebene
        {"from": "dach", "to": "bedachung"},
        {"from": "app:dach", "to": "app:dach"},
    ):
        assert client.post(RENAME, headers=key, json=body).status_code == 400, body


def test_rename_moves_every_anchor_also_in_private_and_trashed_notes(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    _note(client, alice, "Dachart Biber", ANKER)
    privat = _note(client, bob, "Auftrag A-1042", DATENSATZ, visibility="private")
    weg = _note(client, alice, "Alte Regel", ANKER.replace("Dachart Biber", "Alte Regel"))
    assert client.delete(f"{NOTES}/{weg['id']}", headers=alice).status_code == 204
    _note(client, alice, "Andere App", FREMD)

    plan = client.post(
        RENAME,
        headers=_as(key, "chef"),
        json={"from": "app:dach/auftraege", "to": "app:dach/auftrag", "dry_run": True},
    ).json()
    assert plan == {"notes": 3, "collections": {"docs": 3}, "unproven": 0, "dry_run": True}
    assert _titles(client, alice, "app:dach/auftraege") == ["Dachart Biber"]  # nichts geschrieben

    done = client.post(
        RENAME,
        headers=_as(key, "chef"),
        json={"from": "app:dach/auftraege", "to": "app:dach/auftrag"},
    ).json()
    assert done["notes"] == 3
    assert _titles(client, alice, "app:dach/auftraege") == []
    assert _titles(client, alice, "app:dach/auftrag") == ["Dachart Biber"]
    assert _titles(client, bob, "app:dach/auftrag%23A-1042") == ["Auftrag A-1042"]

    note = client.get(f"{NOTES}/{privat['id']}", headers=bob).json()
    assert note["properties"]["quelle"] == "Gespräch mit dem Meister"
    assert "app:dach/auftrag#A-1042" in note["properties"]["data_ref"]
    # One more version — whoever renamed is listed with it.
    revisions = client.get(f"{NOTES}/{privat['id']}/revisions", headers=bob).json()
    assert revisions[0]["created_by"] == "chef"

    trash = client.get(f"{NOTES}/trash?collection=docs", headers=alice).json()
    assert [row["title"] for row in trash] == ["Alte Regel"]
    restored = client.post(f"{NOTES}/{weg['id']}/restore", headers=alice).json()
    assert "app:dach/auftrag/dachart" in restored["properties"]["data_ref"]


def test_a_renamed_app_takes_all_its_anchors_along(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice = _as(key, "alice")
    _note(client, alice, "Dachart Biber", ANKER)
    _note(client, alice, "Andere App", FREMD)
    done = client.post(
        RENAME, headers=_as(key, "chef"), json={"from": "app:dach", "to": "app:bedachung"}
    ).json()
    assert done["notes"] == 1
    assert _titles(client, alice, "app:bedachung/auftraege/dachart") == ["Dachart Biber"]
    assert _titles(client, alice, "app:dachdecker/auftraege") == ["Andere App"]


# --------------------------------------------------------------------------- Agenten-Werkzeug


def _knowledge_search_module():
    path = Path(__file__).resolve().parents[2] / "plugins" / "knowledge_search" / "__init__.py"
    spec = importlib.util.spec_from_file_location("knowledge_search_plugin", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_configured_anchor_wins_over_the_model():
    """An agent that is set up for a table stays there — as with the folder."""
    properties = _knowledge_search_module()._properties
    preset = {"data_ref": "app:dach/auftraege"}
    assert properties(preset, "app:lager") == {"data_ref": "app:dach/auftraege"}
    assert properties(None, "app:lager") == {"data_ref": "app:lager"}
    assert properties(None, "  ") == {}
