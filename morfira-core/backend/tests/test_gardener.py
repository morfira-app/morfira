"""The knowledge gardener (K9): finds upkeep needs, changes nothing.

Four findings, all deterministic — that is the actual promise. A gardener that reports something
different on every
run gets ignored after two weeks."""

import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from app.knowledge.gardener import (
    DUPLICATE_SCAN_LIMIT,
    duplicate_pairs,
    format_report,
    is_series,
    is_stale,
    normalize_title,
)
from tests.conftest import ADMIN_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"
GARDEN = f"{NOTES}/gardening"


def _act_as_key(client) -> str:
    return client.post(
        "/api/v1/admin/api-keys",
        headers=ADMIN_HEADERS,
        json={"name": "gaertner", "scopes": ["api", "act_as"]},
    ).json()["key"]


def _as(key: str, user: str) -> dict[str, str]:
    return {"X-API-Key": key, "X-End-User": user}


def _note(client, headers, title: str, body: str = "Inhalt", **extra) -> dict:
    res = client.post(
        NOTES,
        headers=headers,
        json={"collection": "docs", "title": title, "body_md": body, **extra},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _kinds(report: dict) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for finding in report["findings"]:
        out.setdefault(finding["kind"], []).append(finding["title"])
    return out


# --- Overdue (pure) ----------------------------------------------------------------------------


def test_never_confirmed_counts_as_overdue():
    """Otherwise the stock nobody has ever looked after would stay invisible — that is
    exactly the stock that needs upkeep most urgently."""
    now = datetime.now(UTC)
    assert is_stale(None, now, 90) is True
    assert is_stale(now - timedelta(days=91), now, 90) is True
    assert is_stale(now - timedelta(days=10), now, 90) is False


def test_zero_days_means_everything_is_overdue():
    """Edge case without special treatment: `stale_days=0` means “look at everything"."""
    now = datetime.now(UTC)
    assert is_stale(now - timedelta(seconds=1), now, 0) is True


# --- Dublettenregel (rein) ---------------------------------------------------------------------


def _doc(title: str, body: str = "") -> SimpleNamespace:
    return SimpleNamespace(id=uuid.uuid4(), title=title, body_md=body)


LANG = " ".join(f"Satz {i} über den Ablauf der Rechnungsprüfung im Haus." for i in range(12))


def test_umlauts_and_spelling_are_aligned_before_comparing():
    """The case the rule exists for — it occurred in this project's own stock."""
    assert normalize_title("Rechnungsprüfung") == normalize_title("Rechnungspruefung")
    assert normalize_title("Tool-Bewertung") == "tool bewertung"


def test_a_series_is_not_a_duplicate():
    """Daily notes and numbered logs deliberately belong side by side."""
    assert is_series("2026-10-01", "2026-10-02") is True
    assert is_series("Protokoll 3", "Protokoll 4") is True
    assert is_series("Urlaubsantrag", "Urlaubsantrag 2026") is False
    pairs = duplicate_pairs([_doc("2026-10-01", LANG), _doc("2026-10-02", LANG)])  # type: ignore[list-item]
    assert pairs == []


def test_a_mention_is_not_a_duplicate():
    """The regression of 2026-10-02: the README names the tool assessment — that is a reference,
    not a duplicate. Before, the gardener reported every mention (46 of 96 findings)."""
    readme = _doc("README", "Inhalt: Geschaeftsidee, Tool-Bewertung, Marketing, Support-Angebot.")
    tool = _doc("Tool-Bewertung", "Reifegrad der Werkzeuge, Kundennutzen heute.")
    assert duplicate_pairs([readme, tool]) == []  # type: ignore[list-item]


def test_nearly_equal_titles_and_nearly_equal_texts_are_duplicates():
    a, b = _doc("Rechnungsprüfung"), _doc("Rechnungspruefung")
    [(_, _, reason, sim)] = duplicate_pairs([a, b])  # type: ignore[list-item]
    assert reason == "title" and sim == 1.0

    c, d = (
        _doc("Ablauf Eingangsrechnungen", LANG),
        _doc("Wie wir Rechnungen prüfen", LANG + " Ende."),
    )
    [(_, _, reason, sim)] = duplicate_pairs([c, d])  # type: ignore[list-item]
    assert reason == "content" and sim > 0.9


def test_short_texts_are_not_compared():
    """Two nearly empty notes are not duplicates, they are empty."""
    assert duplicate_pairs([_doc("Alpha", "Kurz."), _doc("Beta", "Kurz.")]) == []  # type: ignore[list-item]


# --- Findings end to end -----------------------------------------------------------------------


def test_a_dangling_link_is_reported_as_a_named_gap(client):
    """The most valuable finding: there a human has explicitly said that something is missing."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Onboarding", "Siehe [[Arbeitsvertrag]] — den gibt es noch nicht.")

    report = client.get(f"{GARDEN}?collection=docs", headers=alice).json()
    gaps = [f for f in report["findings"] if f["kind"] == "gap"]
    assert [g["detail"]["missing_title"] for g in gaps] == ["Arbeitsvertrag"]


def test_a_resolved_link_is_not_a_gap_and_connects_both_notes(client):
    """Two notes, one link: no gap, and neither of the two is orphaned."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Ziel")
    _note(client, alice, "Quelle", "Siehe [[Ziel]].")

    kinds = _kinds(client.get(f"{GARDEN}?collection=docs", headers=alice).json())
    assert "gap" not in kinds
    assert "orphan" not in kinds


def test_an_unconnected_note_is_reported_as_orphan(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Alleine")

    kinds = _kinds(client.get(f"{GARDEN}?collection=docs", headers=alice).json())
    assert kinds["orphan"] == ["Alleine"]


def test_the_report_states_how_much_of_the_stock_is_connected(client):
    """The share of connected notes — counted before discarding,
    because “may stand alone” takes the note out of the report but does not connect it."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Ziel")
    _note(client, alice, "Quelle", "Siehe [[Ziel]].")
    allein = _note(client, alice, "Alleine")

    counts = client.get(f"{GARDEN}?collection=docs", headers=alice).json()["counts"]
    assert (counts["linked"], counts["linked_pct"]) == (2, 67)

    res = client.post(
        f"{GARDEN}/dismiss",
        headers=alice,
        json={"collection": "docs", "kind": "orphan", "note_id": allein["id"]},
    )
    assert res.status_code == 201, res.text
    counts = client.get(f"{GARDEN}?collection=docs", headers=alice).json()["counts"]
    assert counts["orphan"] == 0
    assert (counts["linked"], counts["linked_pct"]) == (2, 67)


def test_overlapping_titles_are_reported_once_as_a_pair(client):
    """What is checked here is the **mechanism**: a pair yields exactly one finding, with a reason —
    as data and as a sentence."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Urlaubsantrag", "Ablauf für den Antrag.")
    _note(client, alice, "Urlaubsantrag 2026", "Ablauf für den Antrag.")

    report = client.get(f"{GARDEN}?collection=docs", headers=alice).json()
    duplicates = [f for f in report["findings"] if f["kind"] == "duplicate"]
    assert len(duplicates) == 1, "ein Paar ist ein Befund, nicht zwei"
    assert duplicates[0]["detail"]["reason"] == "title"
    assert duplicates[0]["detail"]["similarity"] > 0.5
    assert "Titel fast gleich" in duplicates[0]["explanation"], "die Begründung reist mit"
    # Flat on the finding, so that a row action can pass it on to `dismiss`.
    assert duplicates[0]["other_key"] == duplicates[0]["detail"]["other_id"]


def test_unrelated_notes_are_not_reported_as_duplicates(client):
    """The counter-check that justifies the threshold: a gardener that reports related notes as
    duplicates
    produces work instead of saving it. With a weak embedder every note lies
    close to every other — the value alone must not suffice."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Urlaubsantrag", "Ablauf für den Antrag.")
    _note(client, alice, "Kantine", "Mittags von elf bis vierzehn Uhr.")

    report = client.get(f"{GARDEN}?collection=docs", headers=alice).json()
    assert [f for f in report["findings"] if f["kind"] == "duplicate"] == []


def test_every_finding_explains_itself_in_a_sentence(client):
    """The column “Begründung" (reason) showed `reviewed_at: · origin: human` — identifiers instead
    of language."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Onboarding", "Siehe [[Arbeitsvertrag]].")

    report = client.get(f"{GARDEN}?collection=docs", headers=alice).json()
    by_kind = {f["kind"]: f["explanation"] for f in report["findings"]}
    assert by_kind["stale"] == "Noch nie bestätigt."
    assert by_kind["gap"] == "Verweist auf „Arbeitsvertrag“ — diese Notiz gibt es noch nicht."
    assert by_kind["orphan"].startswith("Keine Notiz verweist hierher")


def test_a_dismissed_finding_leaves_the_report_and_is_counted(client):
    """“Keine Dublette" (not a duplicate) must hold — otherwise the reviewed false alarm is back
    tomorrow."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    a = _note(client, alice, "Urlaubsantrag", "Ablauf.")
    b = _note(client, alice, "Urlaubsantrag 2026", "Ablauf.")

    for first, second in (
        (b, a),
        (a, b),
    ):  # the order of the pair does not matter, nor does doing it twice
        res = client.post(
            f"{GARDEN}/dismiss",
            headers=alice,
            json={
                "collection": "docs",
                "kind": "duplicate",
                "note_id": first["id"],
                "other_key": second["id"],
            },
        )
        assert res.status_code == 201, res.text

    report = client.get(f"{GARDEN}?collection=docs", headers=alice).json()
    assert [f for f in report["findings"] if f["kind"] == "duplicate"] == []
    assert report["dismissed"] == 1
    assert report["counts"]["duplicate"] == 0


def test_an_overdue_confirmation_cannot_be_dismissed_only_confirmed(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    a = _note(client, alice, "Alt")
    res = client.post(
        f"{GARDEN}/dismiss",
        headers=alice,
        json={"collection": "docs", "kind": "stale", "note_id": a["id"]},
    )
    assert res.status_code == 400
    assert res.json()["code"] == "FINDING_NOT_DISMISSABLE"


def test_nobody_dismisses_findings_on_notes_they_cannot_see(client):
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    privat = _note(client, alice, "Gehalt", "vertraulich", visibility="private")
    res = client.post(
        f"{GARDEN}/dismiss",
        headers=bob,
        json={"collection": "docs", "kind": "orphan", "note_id": privat["id"]},
    )
    assert res.status_code == 404


def test_the_kind_filter_narrows_the_list_but_not_the_counts(client):
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    _note(client, alice, "Onboarding", "Siehe [[Arbeitsvertrag]].")

    report = client.get(f"{GARDEN}?collection=docs&kind=gap", headers=alice).json()
    assert {f["kind"] for f in report["findings"]} == {"gap"}
    assert report["counts"]["stale"] == 1
    # A selection “Alle" (all) sends the parameter empty — that is no filter.
    alle = client.get(f"{GARDEN}?collection=docs&kind=", headers=alice).json()
    assert {f["kind"] for f in alle["findings"]} == {"stale", "gap", "orphan"}


def test_the_gardener_changes_nothing(client):
    """The core promise. After a run the stock is the same, character for character."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    note = _note(client, alice, "Unverändert", "Siehe [[Fehlt]].")
    before = client.get(f"{NOTES}/{note['id']}", headers=alice).json()

    client.get(f"{GARDEN}?collection=docs", headers=alice)

    after = client.get(f"{NOTES}/{note['id']}", headers=alice).json()
    assert after == before


def test_the_report_hides_other_peoples_private_notes(client):
    """An upkeep report would otherwise be a detour to get at other people's personal notes — they
    are
    by definition unmaintained and would therefore show up in *every* report."""
    setup_collection(client)
    key = _act_as_key(client)
    alice, bob = _as(key, "alice"), _as(key, "bob")
    _note(client, alice, "Gehalt", "vertraulich", visibility="private")
    _note(client, bob, "Offen")

    report = client.get(f"{GARDEN}?collection=docs", headers=bob).json()
    assert report["checked_notes"] == 1
    assert all(f["title"] != "Gehalt" for f in report["findings"])


def test_drafts_are_not_part_of_the_stock_yet(client):
    """A draft is a proposal — reporting it as unmaintained knowledge would be circular."""
    import asyncio

    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    from app.knowledge.notes import create_draft_note

    asyncio.run(create_draft_note("docs", "Vorschlag", "x"))

    report = client.get(f"{GARDEN}?collection=docs", headers=alice).json()
    assert report["checked_notes"] == 0
    assert report["findings"] == []
    # It is counted anyway — as what it is: waiting (ADR-044).
    assert report["counts"]["drafts"] == 1


# --- Bericht -----------------------------------------------------------------------------------


def test_an_empty_report_says_nothing_to_do(client):
    """“Nothing to do" must be distinguishable from “did not run"."""
    setup_collection(client)
    alice = _as(_act_as_key(client), "alice")
    report = client.get(f"{GARDEN}?collection=docs", headers=alice).json()
    text = format_report(report)
    assert "0 notes checked" in text
    assert "Nothing to do." in text


def test_a_truncated_duplicate_scan_is_stated_in_the_report():
    """A silent cap reads like “everything checked" — that is why it appears in the report."""
    report = {
        "collection": "docs",
        "checked_notes": DUPLICATE_SCAN_LIMIT + 1,
        "stale_days": 90,
        "duplicate_scan_truncated": True,
        "counts": {"stale": 0, "gap": 0, "orphan": 0, "duplicate": 0},
        "findings": [],
    }
    assert f"first {DUPLICATE_SCAN_LIMIT} notes" in format_report(report)


# --- The gardener as a shipped template ----------------------------------------------------------


def test_gardener_agent_ships_but_stays_inert(client):
    """Shipped, but inert: an agent that ran out of the box would cost money nobody ordered
    — and in a fresh installation there is no model at all yet."""
    agenten = client.get("/api/v1/admin/agents", headers=ADMIN_HEADERS).json()
    gaertner = next((a for a in agenten if a["name"] == "wissens-gaertner"), None)
    assert gaertner is not None, "die Vorlage wird mitgeliefert"
    # Inactive like a plugin without its library (ADR-023): without a model it cannot run.
    assert gaertner["active"] is False, "aktiv, aber tot gibt es hier nicht"
    assert gaertner["heartbeat_enabled"] is False, "er läuft erst, wenn jemand ihn einschaltet"
    assert gaertner["heartbeat_cron"], "der Vorschlag steht schon da (montags früh)"
    assert not gaertner.get("model"), "ohne Modell — das weist der Betreiber zu"
    assert "knowledge_gardening" in str(gaertner.get("tools", [])), "mit seinem Werkzeug"


def test_gardener_seed_never_overwrites_what_a_human_changed(client):
    """Second start, same instance: the seed only creates what is missing."""
    import asyncio

    from app.db.database import get_session_factory
    from app.db.seed_data import seed_agents

    async def erneut() -> int:
        async with get_session_factory()() as session:
            return await seed_agents(session)

    assert asyncio.run(erneut()) == 0


# --- V4 finding: the tool without a collection argument ---------------------------------------


class _Wissen:
    def __init__(self, names: list[str]):
        self.names = names
        self.asked: list[str] = []

    async def list_collections(self):
        return [{"name": n} for n in self.names]

    async def gardening(self, collection: str, stale_days: int = 90):
        self.asked.append(collection)
        return {"text": f"Bericht für {collection}"}


def _gaertner_lauf(names: list[str], args: dict):
    import asyncio
    from types import SimpleNamespace

    import knowledge_gardening

    wissen = _Wissen(names)
    ctx = SimpleNamespace(knowledge=wissen, tool_config={})
    plugin = knowledge_gardening.KnowledgeGardeningTool.__new__(
        knowledge_gardening.KnowledgeGardeningTool
    )
    return asyncio.run(plugin.run(args, ctx)), wissen  # type: ignore[arg-type]


def test_gaertner_nimmt_ohne_angabe_die_einzige_collection():
    """The shipped template names no collection, and the model knows no names — live
    it called the tool four times with `{}` and four times got “No collection specified“."""
    result, wissen = _gaertner_lauf(["wissen"], {})
    assert not result.error
    assert wissen.asked == ["wissen"]


def test_gaertner_nennt_bei_mehreren_collections_die_namen():
    result, wissen = _gaertner_lauf(["handbuch", "wissen"], {})
    assert result.error
    assert "handbuch, wissen" in result.content
    assert wissen.asked == []
