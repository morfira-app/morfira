"""Change proposals for notes (knowledge expansion M1, ADR-057).

The promise of these tests: **An improvement does not create a second note.** Whoever proposes — a
human, an agent, a harvest — creates a proposal *on* the note; it is accepted via the normal save
path, with version and confirmation. If the note has changed in the meantime, it is merged or a
conflict is honestly reported — never silently overwritten."""

import asyncio
import importlib.util
from pathlib import Path

from app.agents.registry import ResolvedAgent
from app.agents.retrieval_tool import make_note_tool, make_read_note_tool
from app.db import seed_data
from tests.conftest import ADMIN_HEADERS
from tests.test_harvest import _record
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
PROPOSALS = f"{NOTES}/proposals"

TEXT = "# Regiestunden\n\nStundensatz: 55 €\nAnfahrt: 30 €\n\n## Abrechnung\n\nBinnen 14 Tagen.\n"


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "vorschlag", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str, groups: str = "") -> dict[str, str]:
    headers = {"X-API-Key": key, "X-End-User": user}
    if groups:
        headers["X-End-User-Groups"] = groups
    return headers


def _note(client, headers, title="Regiestunden", body=TEXT, visibility="shared") -> dict:
    res = client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": body, "visibility": visibility},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _propose(client, headers, note_id, body, **extra):
    return client.post(
        f"{NOTES}/{note_id}/proposals", headers=headers, json={"body_md": body, **extra}
    )


def _setup(client):
    setup_collection(client)
    key = _act_as_key(client)
    # alice writes, chef belongs to the approval group (`admin` out of the box).
    return _as(key, "alice"), _as(key, "chef", "admin"), key


# --- The core: proposal instead of a second note -----------------------------------------------


def test_a_proposal_becomes_part_of_the_note_not_a_second_note(client):
    alice, chef, _ = _setup(client)
    note = _note(client, alice)
    created = _propose(
        client, alice, note["id"], TEXT.replace("55 €", "58 €"), reason="Neuer Satz ab 1.11."
    )
    assert created.status_code == 201, created.text
    proposal = created.json()
    assert proposal["status"] == "open"
    assert proposal["origin"] == "human"
    assert proposal["author"] == "alice"
    assert proposal["stale"] is False
    assert proposal["result_body_md"] == TEXT.replace("55 €", "58 €")
    assert proposal["current_body_md"] == TEXT
    assert client.get(f"{NOTES}/{note['id']}", headers=alice).json()["open_proposals"] == 1

    accepted = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef)
    assert accepted.status_code == 200, accepted.text
    body = accepted.json()
    assert body["status"] == "accepted"
    assert body["decided_by"] == "chef"
    assert body["note"]["body_md"] == TEXT.replace("55 €", "58 €")
    # Accepting is a confirmation — someone has reviewed the note.
    assert body["note"]["reviewed_by"] == "chef"
    assert body["accepted_version"] == body["note"]["version"] > note["version"]
    assert body["note"]["open_proposals"] == 0

    titles = [n["title"] for n in client.get(f"{NOTES}?collection=docs", headers=alice).json()]
    assert titles == ["Regiestunden"], "keine zweite Notiz"


def test_the_list_route_is_not_swallowed_by_the_note_route(client):
    """`/notes/proposals` comes before `/notes/{id}` — otherwise the list would be a 422."""
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    _propose(client, alice, note["id"], TEXT + "\nNachtrag.\n")
    res = client.get(f"{PROPOSALS}?collection=docs", headers=alice)
    assert res.status_code == 200, res.text
    assert [p["note_title"] for p in res.json()] == ["Regiestunden"]
    by_note = client.get(f"{PROPOSALS}?collection=docs&document_id={note['id']}", headers=alice)
    assert len(by_note.json()) == 1


# --- Outdated: merge or conflict ---------------------------------------------------------------


def test_a_stale_proposal_merges_with_an_independent_change(client):
    alice, chef, _ = _setup(client)
    note = _note(client, alice)
    proposal = _propose(client, alice, note["id"], TEXT.replace("14 Tagen", "10 Tagen")).json()
    client.put(
        f"{NOTES}/{note['id']}",
        headers=alice,
        json={"body_md": TEXT.replace("Regiestunden\n", "Regie\n")},
    )

    view = client.get(f"{PROPOSALS}/{proposal['id']}", headers=chef).json()
    assert view["stale"] is True and view["conflict"] is False
    note_after = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef).json()["note"]
    assert "# Regie\n" in note_after["body_md"], "die Änderung von alice bleibt"
    assert "10 Tagen" in note_after["body_md"], "der Vorschlag kommt dazu"


def test_a_conflict_is_not_resolved_by_guessing(client):
    alice, chef, _ = _setup(client)
    note = _note(client, alice)
    proposal = _propose(client, alice, note["id"], TEXT.replace("55 €", "60 €")).json()
    client.put(
        f"{NOTES}/{note['id']}", headers=alice, json={"body_md": TEXT.replace("55 €", "58 €")}
    )

    view = client.get(f"{PROPOSALS}/{proposal['id']}", headers=chef).json()
    assert view["conflict"] is True
    assert view["result_body_md"] is None
    assert "<<<<<<< Aktueller Stand" in view["edit_body_md"]
    refused = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef)
    assert refused.status_code == 409
    assert refused.json()["code"] == "PROPOSAL_CONFLICT"
    assert "58 €" in client.get(f"{NOTES}/{note['id']}", headers=alice).json()["body_md"]

    # "Edit and accept": saved with markers, it is not yet acceptable …
    client.put(
        f"{PROPOSALS}/{proposal['id']}", headers=chef, json={"body_md": view["edit_body_md"]}
    )
    marked = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef)
    assert marked.status_code == 409
    assert marked.json()["code"] == "PROPOSAL_HAS_MARKERS"
    # … decided, and it goes through — rebased onto the current state.
    edited = client.put(
        f"{PROPOSALS}/{proposal['id']}",
        headers=chef,
        json={"body_md": TEXT.replace("55 €", "59 €")},
    ).json()
    assert edited["stale"] is False
    done = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef)
    assert done.status_code == 200, done.text
    assert "59 €" in done.json()["note"]["body_md"]


# --- Who decides (E2) --------------------------------------------------------------------------


def test_deciding_is_reserved_for_the_approve_group(client):
    alice, chef, key = _setup(client)
    note = _note(client, alice)
    proposal = _propose(client, alice, note["id"], TEXT + "\nMehr.\n").json()
    assert proposal["may_decide"] is False
    for verb in ("accept", "reject"):
        res = client.post(f"{PROPOSALS}/{proposal['id']}/{verb}", headers=alice)
        assert res.status_code == 403, verb
        assert res.json()["code"] == "PROPOSAL_DECISION_NOT_ALLOWED"
    assert client.get(f"{PROPOSALS}/{proposal['id']}", headers=chef).json()["may_decide"] is True


def test_the_author_of_a_personal_note_decides_alone(client):
    alice, _, _ = _setup(client)
    note = _note(client, alice, title="Mein Zettel", visibility="private")
    proposal = _propose(client, alice, note["id"], TEXT + "\nMehr.\n").json()
    assert client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=alice).status_code == 200


def test_a_foreign_private_note_stays_invisible(client):
    alice, _, key = _setup(client)
    note = _note(client, alice, title="Mein Zettel", visibility="private")
    proposal = _propose(client, alice, note["id"], TEXT + "\nMehr.\n").json()
    bob = _as(key, "bob")
    assert _propose(client, bob, note["id"], "Fremd.").status_code == 404
    assert client.get(f"{PROPOSALS}/{proposal['id']}", headers=bob).status_code == 404
    assert client.get(f"{PROPOSALS}?collection=docs", headers=bob).json() == []


def test_a_rejection_keeps_its_reason_and_ends_the_proposal(client):
    alice, chef, _ = _setup(client)
    note = _note(client, alice)
    proposal = _propose(client, alice, note["id"], TEXT + "\nFalsch.\n").json()
    rejected = client.post(
        f"{PROPOSALS}/{proposal['id']}/reject", headers=chef, json={"reason": "Stimmt nicht"}
    ).json()
    assert rejected["status"] == "rejected"
    assert rejected["decision_note"] == "Stimmt nicht"
    late = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef)
    assert late.status_code == 409 and late.json()["code"] == "PROPOSAL_DECIDED"
    assert client.get(f"{NOTES}/{note['id']}", headers=alice).json()["body_md"] == TEXT
    assert client.get(f"{PROPOSALS}?collection=docs", headers=alice).json() == []
    assert (
        len(client.get(f"{PROPOSALS}?collection=docs&status=rejected", headers=alice).json()) == 1
    )


# --- Grenzen -----------------------------------------------------------------------------------


def test_a_proposal_must_change_something(client):
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    res = _propose(client, alice, note["id"], TEXT)
    assert res.status_code == 400 and res.json()["code"] == "PROPOSAL_EMPTY"


def test_a_draft_is_edited_not_proposed_to(client):
    alice, _, _ = _setup(client)
    from app.knowledge.notes import create_draft_note

    draft = asyncio.run(create_draft_note("docs", "Entwurf", "Text."))
    res = _propose(client, alice, draft["id"], "Anders.")
    assert res.status_code == 409 and res.json()["code"] == "NOTE_IS_DRAFT"


def test_invented_sources_are_dropped(client):
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    other = _note(client, alice, title="Preisliste", body="Preise.")
    proposal = _propose(
        client,
        alice,
        note["id"],
        TEXT + "\nSiehe Preisliste.\n",
        sources=[other["uri"], "note://gibt-es-nicht"],
    ).json()
    assert proposal["sources"] == [other["uri"]]


# --- Agent and harvest write proposals instead of second notes ---------------------------------


def _agent() -> ResolvedAgent:
    return ResolvedAgent(
        id=None, name="gaertner", parent_id=None, model_name="m", collections=("docs",)
    )


def test_an_agent_must_read_the_whole_note_before_proposing(client):
    """A proposal made from search snippets would replace the note with a fragment."""
    alice, _, _ = _setup(client)
    note = _note(client, alice)
    write = make_note_tool(_agent())
    blind = asyncio.run(write.run({"title": "Regiestunden", "body_md": "Bruchstück"}))
    assert blind.error and "read_note" in blind.content

    gelesen = asyncio.run(make_read_note_tool(_agent()).run({"title": "Regiestunden"}))
    assert not gelesen.error and TEXT in gelesen.content
    stand = gelesen.content.split("stand: ")[1].split(")")[0]
    falsch = asyncio.run(write.run({"title": "Regiestunden", "body_md": "x", "stand": "abc"}))
    assert falsch.error and "read it again" in falsch.content

    ok = asyncio.run(
        write.run(
            {
                "title": "Regiestunden",
                "body_md": TEXT.replace("55 €", "58 €"),
                "stand": stand,
                "reason": "Tarif",
            }
        )
    )
    assert not ok.error, ok.content
    [proposal] = client.get(f"{PROPOSALS}?collection=docs", headers=alice).json()
    assert proposal["origin"] == "agent"
    assert proposal["author"] == "agent:gaertner"
    assert proposal["reason"] == "Tarif"
    drafts = client.get(f"{NOTES}?collection=docs&drafts=true", headers=alice).json()
    assert drafts == [], "kein Entwurf „– Vorschlag“ daneben"
    assert client.get(f"{NOTES}/{note['id']}", headers=alice).json()["body_md"] == TEXT


def test_a_new_title_still_becomes_a_draft(client):
    alice, _, _ = _setup(client)
    res = asyncio.run(make_note_tool(_agent()).run({"title": "Neu", "body_md": "Text"}))
    assert not res.error
    drafts = client.get(f"{NOTES}?collection=docs&drafts=true", headers=alice).json()
    assert [d["title"] for d in drafts] == ["Neu"]


def test_harvesting_onto_an_existing_title_proposes_an_addition(client):
    alice, _, _ = _setup(client)
    note = _note(client, alice, title="Wie beantrage ich Urlaub", body="# Urlaub\n\nFormular.\n")
    _record("sitzung-v", "Wie beantrage ich Urlaub?", "Über das Intranet, zwei Wochen vorher.")
    res = client.post(
        f"{NOTES}/harvest", headers=alice, json={"collection": "docs", "session_id": "sitzung-v"}
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["proposed_for"] == note["id"]
    proposal = body["proposal"]
    assert proposal["origin"] == "harvest"
    assert proposal["result_body_md"].startswith("# Urlaub\n\nFormular.\n\n## Wie beantrage ich")
    assert "zwei Wochen vorher" in proposal["result_body_md"]
    assert client.get(f"{NOTES}?collection=docs&drafts=true", headers=alice).json() == []


def test_accepting_a_models_proposal_marks_the_note_a_humans_does_not(client):
    """ADR-124: the note stays the human's (`origin`), but text a model wrote is in it now. A
    colleague's proposal leaves no such mark."""
    alice, chef, _ = _setup(client)
    by_hand = _note(client, alice)
    proposal = _propose(client, alice, by_hand["id"], TEXT.replace("55 €", "58 €")).json()
    after = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef).json()["note"]
    assert after["ai_assisted"] is False

    harvested = _note(
        client, alice, title="Wie beantrage ich Urlaub", body="# Urlaub\n\nFormular.\n"
    )
    _record("sitzung-k", "Wie beantrage ich Urlaub?", "Über das Intranet, zwei Wochen vorher.")
    res = client.post(
        f"{NOTES}/harvest", headers=alice, json={"collection": "docs", "session_id": "sitzung-k"}
    )
    assert res.status_code == 201, res.text
    proposal = res.json()["proposal"]
    assert proposal["origin"] == "harvest"
    after = client.post(f"{PROPOSALS}/{proposal['id']}/accept", headers=chef).json()["note"]
    assert after["id"] == harvested["id"]
    assert after["origin"] == "human"
    assert after["ai_assisted"] is True


# --- The shipped gardener instruction ---------------------------------------------------------


def test_the_migration_carries_the_shipped_gardener_text():
    """Migration 0048 converts an unchanged instruction — to exactly the shipped text.
    If the text in `seed_data` changes, a new migration is needed, not a silent drift."""
    path = Path(__file__).parents[1] / "alembic" / "versions" / "0048_notiz_vorschlaege.py"
    spec = importlib.util.spec_from_file_location("m0048", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    # Since AP9 the shipped text is English; 0077 swaps exactly the German text of 0048.
    path77 = Path(__file__).parents[1] / "alembic" / "versions" / "0077_modelltexte_englisch.py"
    spec77 = importlib.util.spec_from_file_location("m0077", path77)
    assert spec77 and spec77.loader
    m77 = importlib.util.module_from_spec(spec77)
    spec77.loader.exec_module(m77)
    assert module.PROFILE_NEU == m77.GARDENER_PROFILE_DE
    assert module.PLAYBOOK_NEU == m77.GARDENER_PLAYBOOK_DE
    assert m77.GARDENER_PROFILE_EN == seed_data.GARDENER_PROFILE
    assert m77.GARDENER_PLAYBOOK_EN == seed_data.GARDENER_PLAYBOOK
    assert "– Vorschlag" in module.PROFILE_ALT
