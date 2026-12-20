"""Responsibility and review deadline per note (knowledge expansion M5, ADR-061).

The promise: **Every note can mean someone.** Who is responsible and how often it is reviewed
is set on the note or comes from its folder; "My review tasks" shows a person exactly their
due notes, gardener and ranking measure "overdue" against the note's deadline, and a
handover names every affected note before it happens."""

import asyncio
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document
from app.knowledge.acl import UNRESTRICTED
from app.knowledge.stewardship import (
    Policy,
    folder_chain,
    interval_for,
    is_steward,
    resolve,
    steward_token,
)
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
POLICIES = f"{NOTES}/folder-policies"
TASKS = f"{NOTES}/review-tasks?collection=docs"
HANDOVER = f"{NOTES}/stewardship/handover"
RETRIEVAL = "/api/v1/admin/retrieval-test"


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "zustaendig", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str, groups: str = "") -> dict[str, str]:
    headers = {"X-API-Key": key, "X-End-User": user}
    if groups:
        headers["X-End-User-Groups"] = groups
    return headers


def _setup(client):
    setup_collection(client)
    key = _act_as_key(client)
    # alice and bob write, chef belongs to the approval group (`admin` out of the box), tina to
    # `technik`.
    return (
        _as(key, "alice"),
        _as(key, "bob"),
        _as(key, "chef", "admin"),
        _as(key, "tina", "technik"),
    )


def _note(client, headers, title="Preisliste", folder=None, visibility="shared", body=None):
    res = client.post(
        NOTES,
        headers=headers,
        json={
            "collection": "docs",
            "title": title,
            "body_md": body if body is not None else f"# {title}\n\nInhalt.\n",
            "folder": folder,
            "visibility": visibility,
        },
    )
    assert res.status_code == 201, res.text
    return res.json()


def _steward(client, headers, note_id, **body):
    return client.put(f"{NOTES}/{note_id}/stewardship", headers=headers, json=body)


def _confirmed_days_ago(note_id: str, days: int) -> None:
    async def run() -> None:
        async with get_session_factory()() as session:
            row = await session.get(Document, uuid.UUID(note_id))
            assert row is not None
            row.reviewed_at = datetime.now(UTC) - timedelta(days=days)
            await session.commit()

    asyncio.run(run())


def _doc(**fields) -> Document:
    base = {"folder": None, "owner": None, "acl": None, "steward": None}
    return Document(**{**base, **fields})


# --- The rules (pure) --------------------------------------------------------------------------


def test_folder_chain_runs_from_the_own_folder_to_the_whole_area():
    assert folder_chain("Projekte/2026") == ["Projekte/2026", "Projekte", ""]
    assert folder_chain(None) == [""]
    assert folder_chain("/Projekte/") == ["Projekte", ""]


def test_the_note_wins_then_the_nearest_folder_then_the_default():
    policies = {
        "": Policy("technik", 180),
        "Projekte": Policy(None, 30),
        "Projekte/2026": Policy("user:anna", None),
    }
    rule = resolve(_doc(folder="Projekte/2026"), policies, 365)
    # Responsibility and deadline are resolved separately: person from the nearest, deadline from
    # the further one.
    assert (rule.steward, rule.steward_source, rule.steward_folder) == (
        "user:anna",
        "folder",
        "Projekte/2026",
    )
    assert (rule.interval_days, rule.interval_source, rule.interval_folder) == (
        30,
        "folder",
        "Projekte",
    )
    own = resolve(
        _doc(folder="Projekte/2026", steward="user:bob", review_interval_days=7), policies, 365
    )
    assert (own.steward, own.steward_source, own.interval_days) == ("user:bob", "note", 7)
    elsewhere = resolve(_doc(folder="Lager"), policies, 365)
    assert (elsewhere.steward, elsewhere.interval_days) == ("technik", 180)
    assert resolve(_doc(), {}, 365).interval_source == "default"
    assert interval_for("Projekte/x", None, policies, 365) == (30, "folder", "Projekte")


def test_a_personal_note_belongs_to_its_author():
    rule = resolve(
        _doc(owner="alice", acl=["user:alice"], folder="Projekte"),
        {"Projekte": Policy("technik", None)},
        365,
    )
    assert (rule.steward, rule.steward_source) == ("user:alice", "owner")


def test_the_administration_is_nobodys_steward():
    """Otherwise, for the administration, every note would appear under "My review tasks"."""
    assert is_steward("user:anna", frozenset({"user:anna"}), "anna") is True
    assert is_steward("technik", frozenset({"technik", "user:tina"}), "tina") is True
    assert is_steward("technik", frozenset({"user:bob"}), "bob") is False
    assert is_steward("technik", UNRESTRICTED, None) is False
    assert is_steward(None, UNRESTRICTED, None) is False


def test_a_steward_is_a_person_or_a_group_never_both():
    assert steward_token("anna", None) == "user:anna"
    assert steward_token(None, "technik") == "technik"
    assert steward_token("", " ") is None
    for user, group in (
        ("anna", "technik"),
        (None, "user:anna"),
        (None, "a,b"),
        # A template that nobody has resolved is nobody — not a group either.
        (None, "${page.elements.an.value}"),
        ("${user.USERNAME}", None),
    ):
        with pytest.raises(ApiError):
            steward_token(user, group)


# --- An der Notiz ------------------------------------------------------------------------------


def test_anyone_who_may_write_names_a_steward_while_there_is_none(client):
    alice, bob, chef, _ = _setup(client)
    note = _note(client, alice)
    assert note["steward"] is None and note["stewardship_label"] is None
    before = note["updated_at"] if "updated_at" in note else None

    res = _steward(client, bob, note["id"], steward_user="alice", review_interval_days=30)
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["steward_user"], body["steward_source"]) == ("alice", "note")
    assert (body["review_interval_days"], body["review_interval_source"]) == (30, "note")
    assert body["stewardship_label"] == "Zuständig: alice · noch nie bestätigt"
    assert body["review_overdue"] is True
    assert body["version"] == note["version"], "Zuständigkeit ist keine neue Fassung"
    assert before is None or body.get("updated_at") == before

    # Now alice is responsible: bob does not take it out of her hands …
    taken = _steward(client, bob, note["id"], steward_user="bob")
    assert taken.status_code == 403
    assert taken.json()["code"] == "STEWARDSHIP_FORBIDDEN"
    # … alice herself and the approval group may.
    assert _steward(client, alice, note["id"], steward_group="technik").status_code == 200
    assert _steward(client, chef, note["id"], steward_user="bob").json()["steward_user"] == "bob"


def test_the_label_names_the_due_date_once_confirmed(client):
    alice, *_ = _setup(client)
    note = _note(client, alice)
    _steward(client, alice, note["id"], steward_user="alice", review_interval_days=30)
    _confirmed_days_ago(note["id"], 10)
    body = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    due = datetime.now(UTC) + timedelta(days=20)
    assert body["stewardship_label"] == f"Zuständig: alice · prüfen bis {due:%d.%m.%Y}"
    assert body["review_overdue"] is False


def test_claiming_makes_me_the_steward_and_keeps_the_interval(client):
    alice, bob, _, _ = _setup(client)
    note = _note(client, alice)
    _steward(client, alice, note["id"], review_interval_days=60)
    res = client.post(f"{NOTES}/{note['id']}/stewardship/claim", headers=bob)
    assert res.status_code == 200, res.text
    assert (res.json()["steward_user"], res.json()["review_interval_days"]) == ("bob", 60)
    # Without a person nobody can say "me".
    anonym = client.post(f"{NOTES}/{note['id']}/stewardship/claim", headers=ADMIN_HEADERS)
    assert anonym.status_code == 400


def test_a_personal_note_takes_no_other_steward(client):
    alice, *_ = _setup(client)
    note = _note(client, alice, visibility="private")
    assert note["steward_user"] == "alice" and note["steward_source"] == "owner"
    res = _steward(client, alice, note["id"], steward_user="bob")
    assert res.status_code == 409
    assert res.json()["code"] == "NOTE_IS_PRIVATE"
    # It may still carry the deadline.
    assert _steward(client, alice, note["id"], review_interval_days=14).status_code == 200


def test_an_interval_outside_the_bounds_is_refused(client):
    alice, *_ = _setup(client)
    note = _note(client, alice)
    for days in (-1, 5000):
        res = _steward(client, alice, note["id"], review_interval_days=days)
        assert res.status_code == 400, days
    # An empty form field is "no own deadline", not an error.
    assert _steward(client, alice, note["id"], review_interval_days="").status_code == 200


# --- Ordner-Vorgaben ---------------------------------------------------------------------------


def test_folder_policies_are_set_by_the_approve_group_and_inherited(client):
    alice, _, chef, _ = _setup(client)
    policy = {"collection": "docs", "folder": "Projekte", "steward_group": "technik"}
    refused = client.put(POLICIES, headers=alice, json={**policy, "review_interval_days": 30})
    assert refused.status_code == 403

    res = client.put(POLICIES, headers=chef, json={**policy, "review_interval_days": 30})
    assert res.status_code == 200, res.text
    assert res.json()[0]["steward_label"] == "Gruppe technik"

    note = _note(client, alice, folder="Projekte/2026")
    body = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    assert (body["steward_group"], body["steward_source"]) == ("technik", "folder")
    assert (body["review_interval_days"], body["review_interval_source"]) == (30, "folder")
    # The own entry stays empty — the form shows what is on the note.
    assert body["own_steward_group"] is None and body["own_review_interval_days"] is None

    listed = client.get(f"{NOTES}?collection=docs", headers=alice).json()
    assert next(n for n in listed if n["id"] == note["id"])["steward_group"] == "technik"

    # Empty entries remove the default.
    cleared = client.put(POLICIES, headers=chef, json={"collection": "docs", "folder": "Projekte"})
    assert cleared.json() == []
    assert client.get(f"{NOTES}/{note['id']}", headers=alice).json()["steward"] is None


# --- My review tasks ---------------------------------------------------------------------------


def test_review_tasks_show_exactly_my_due_notes(client):
    alice, bob, chef, tina = _setup(client)
    nie = _note(client, alice, title="Nie bestätigt")
    frisch = _note(client, alice, title="Frisch bestätigt")
    faellig = _note(client, alice, title="Fällig")
    fremd = _note(client, alice, title="Gehört bob")
    gruppe = _note(client, alice, title="Gehört der Technik")
    for note in (nie, frisch, faellig):
        _steward(client, alice, note["id"], steward_user="alice", review_interval_days=30)
    _steward(client, alice, fremd["id"], steward_user="bob")
    _steward(client, alice, gruppe["id"], steward_group="technik")
    _confirmed_days_ago(frisch["id"], 1)
    _confirmed_days_ago(faellig["id"], 40)

    tasks = client.get(TASKS, headers=alice).json()
    assert [t["title"] for t in tasks] == ["Nie bestätigt", "Fällig"]
    assert tasks[0]["explanation"].startswith("Noch nie bestätigt.")
    assert tasks[0]["due_label"] == "sofort" and tasks[1]["due_label"].startswith("seit ")
    assert tasks[1]["overdue"] is True and "Seit 10 Tagen fällig" in tasks[1]["explanation"]

    # Whoever looks further ahead also sees what is due soon.
    ahead = client.get(f"{TASKS}&within_days=30", headers=alice).json()
    assert "Frisch bestätigt" in [t["title"] for t in ahead]

    assert [t["title"] for t in client.get(TASKS, headers=tina).json()] == ["Gehört der Technik"]
    assert [t["title"] for t in client.get(TASKS, headers=bob).json()] == ["Gehört bob"]
    # The administration is nobody's responsible person.
    assert client.get(TASKS, headers=chef).json() == []
    assert client.get(TASKS, headers=ADMIN_HEADERS).json() == []

    # Confirming completes the task.
    client.post(f"{NOTES}/{faellig['id']}/review", headers=alice)
    assert [t["title"] for t in client.get(TASKS, headers=alice).json()] == ["Nie bestätigt"]


# --- Gardener, list and ranking measure against the note's deadline ----------------------------


def test_the_gardener_and_the_list_measure_against_the_notes_own_interval(client):
    alice, *_ = _setup(client)
    kurz = _note(client, alice, title="Preisliste")
    lang = _note(client, alice, title="Firmengeschichte")
    _steward(client, alice, kurz["id"], steward_user="alice", review_interval_days=30)
    _confirmed_days_ago(kurz["id"], 40)
    _confirmed_days_ago(lang["id"], 40)

    report = client.get(
        f"{NOTES}/gardening?collection=docs&stale_days=90&kind=stale", headers=alice
    ).json()
    stale = {f["title"]: f for f in report["findings"]}
    assert set(stale) == {"Preisliste"}, "40 Tage sind nur bei 30 Tagen Frist zu viel"
    assert "Prüffrist 30 Tage (eigene)" in stale["Preisliste"]["explanation"]
    assert "Zuständig: alice" in stale["Preisliste"]["explanation"]

    listed = client.get(f"{NOTES}?collection=docs&stale_days=90", headers=alice).json()
    assert [n["title"] for n in listed] == ["Preisliste"]
    # Control check: without its own deadline the price list would not be overdue either.
    _steward(client, alice, kurz["id"], steward_user="alice")
    assert client.get(f"{NOTES}?collection=docs&stale_days=90", headers=alice).json() == []


def _ranking(client) -> list[str]:
    body = client.post(
        RETRIEVAL, headers=ADMIN_HEADERS, json={"collection": "docs", "query": "Urlaubsantrag"}
    ).json()
    return [hit["title"] for hit in body["hits"]]


def test_the_ranking_uses_the_notes_own_interval(client):
    """Two notes with identical text, both confirmed 40 days ago: with the general deadline (365)
    both
    count fully. If the first gets its own deadline of 30 days, it is outdated and falls behind
    the second — the order before that is checked too, otherwise the test would prove nothing."""
    alice, *_ = _setup(client)
    text = "Der Urlaubsantrag geht an die Personalabteilung und braucht zwei Unterschriften."
    kurz = _note(client, alice, title="Kurz", body=text)
    lang = _note(client, alice, title="Lang", body=text)
    _confirmed_days_ago(kurz["id"], 40)
    _confirmed_days_ago(lang["id"], 40)
    client.put(
        "/api/v1/admin/settings/retriever_unconfirmed_weight",
        headers=ADMIN_HEADERS,
        json={"value": "0.5"},
    )
    assert _ranking(client)[:2] == ["Kurz", "Lang"]
    _steward(client, alice, kurz["id"], review_interval_days=30)
    assert _ranking(client)[:2] == ["Lang", "Kurz"]


# --- The responsible person decides on proposals (E2) ------------------------------------------


def test_the_steward_decides_proposals(client):
    alice, bob, chef, tina = _setup(client)
    note = _note(client, alice)
    _steward(client, alice, note["id"], steward_group="technik")
    proposal = client.post(
        f"{NOTES}/{note['id']}/proposals",
        headers=bob,
        json={"body_md": note["body_md"] + "\nNeu.\n"},
    ).json()
    assert proposal["may_decide"] is False
    assert proposal["steward_label"] == "Gruppe technik"
    assert client.post(f"{NOTES}/proposals/{proposal['id']}/accept", headers=bob).status_code == 403
    seen = client.get(f"{NOTES}/proposals/{proposal['id']}", headers=tina).json()
    assert seen["may_decide"] is True
    # The approval group remains the deputy.
    assert client.get(f"{NOTES}/proposals?collection=docs", headers=chef).json()[0]["may_decide"]
    done = client.post(f"{NOTES}/proposals/{proposal['id']}/accept", headers=tina)
    assert done.status_code == 200, done.text


# --- Handover ----------------------------------------------------------------------------------


def test_a_handover_lists_everything_first_and_moves_it_on_apply(client):
    alice, bob, chef, _ = _setup(client)
    eins = _note(client, alice, title="Eins")
    zwei = _note(client, alice, title="Zwei")
    privat = _note(client, alice, title="Privat", visibility="private")
    andere = _note(client, alice, title="Andere")
    for note in (eins, zwei):
        _steward(client, alice, note["id"], steward_user="alice")
    _steward(client, alice, andere["id"], steward_group="technik")
    client.put(
        POLICIES,
        headers=chef,
        json={"collection": "docs", "folder": "Projekte", "steward_user": "alice"},
    )
    request = {"collection": "docs", "from_user": "alice", "to_user": "bob"}

    # Only the approval group hands over other people's notes.
    assert client.post(HANDOVER, headers=bob, json=request).status_code == 403

    preview = client.post(HANDOVER, headers=alice, json=request).json()
    assert preview["applied"] is False
    assert [n["title"] for n in preview["notes"]] == ["Eins", "Zwei"]
    assert [f["folder"] for f in preview["folders"]] == ["Projekte"]
    assert preview["count"] == 3
    assert [(i["kind"], i["label"]) for i in preview["items"]] == [
        ("note", "Eins"),
        ("note", "Zwei"),
        ("folder", "Projekte"),
    ]
    assert client.get(f"{NOTES}/{eins['id']}", headers=alice).json()["steward_user"] == "alice"

    done = client.post(HANDOVER, headers=alice, json={**request, "apply": True}).json()
    assert done["applied"] is True and done["count"] == 3
    assert client.get(f"{NOTES}/{zwei['id']}", headers=bob).json()["steward_user"] == "bob"
    assert client.get(POLICIES + "?collection=docs", headers=bob).json()[0]["steward_user"] == (
        "bob"
    )
    # The personal note and other people's responsibilities stay where they are.
    assert client.get(f"{NOTES}/{privat['id']}", headers=alice).json()["steward_user"] == "alice"
    assert client.get(f"{NOTES}/{andere['id']}", headers=alice).json()["steward_group"] == (
        "technik"
    )
    # A second run finds nothing more.
    assert client.post(HANDOVER, headers=alice, json=request).json()["count"] == 0


def test_a_handover_needs_a_from_and_a_different_to(client):
    alice, *_ = _setup(client)
    _steward(client, alice, _note(client, alice)["id"], steward_user="alice")
    for body in ({"from_user": "alice"}, {"from_user": "alice", "to_user": "alice"}):
        res = client.post(
            HANDOVER, headers=alice, json={"collection": "docs", "apply": True, **body}
        )
        assert res.status_code == 400, body
        # The preview of half a form is empty, not an error — a page loads it while
        # typing.
        preview = client.post(HANDOVER, headers=alice, json={"collection": "docs", **body})
        assert preview.status_code == 200 and preview.json()["items"] == []
