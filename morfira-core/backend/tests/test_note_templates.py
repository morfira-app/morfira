"""Templates and daily notes (K10).

The part that decides about the day: if creating a note starts from zero every time,
no existing data builds up. Three statements are pinned down here — a template is a
note · the daily note is idempotent · quick capture appends instead of overwriting."""

import asyncio
from datetime import UTC, datetime

from app.knowledge.templates import apply_template, capture, daily_note, daily_title
from tests.conftest import ADMIN_HEADERS, API_HEADERS
from tests.test_knowledge_api import setup_collection

NOTES = "/api/v1/notes"


def _set(client, key: str, value: str) -> None:
    response = client.put(
        f"/api/v1/admin/settings/{key}", headers=ADMIN_HEADERS, json={"value": value}
    )
    assert response.status_code == 200, response.text


def _create(client, title: str, body: str, folder: str | None = None) -> dict:
    payload = {"collection": "docs", "title": title, "body_md": body}
    if folder is not None:
        payload["folder"] = folder
    response = client.post(NOTES, headers=API_HEADERS, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


# --- Placeholders ------------------------------------------------------------------------------
# Not "pure": rendering needs the configured day boundary so that `{{date}}` means the same day
# as the title of the daily note. That is why these cases depend on the running application.


def test_placeholders_use_the_existing_dialect(client):
    """No second placeholder dialect: `{{date}}`/`{{time}}` is resolved by the render engine of the
    prompts, the same one as in prompts and agent instructions."""
    moment = datetime(2027, 3, 1, 8, 15, tzinfo=UTC)
    out = apply_template("# {{title}}\n\nAm {{date}} um {{time}}.", "Protokoll", moment)
    assert out == "# Protokoll\n\nAm 2027-03-01 um 08:15."


def test_an_unknown_placeholder_stays_as_it_is(client):
    """A `{{…}}` in a code block is content, not an instruction — and a typo should stand out
    instead of swallowing text."""
    assert apply_template("Beispiel: `{{kunde}}`", "T") == "Beispiel: `{{kunde}}`"


def test_the_title_travels_as_a_variable(client):
    """The most common template sets its own heading; without `{{title}}` you would have to give the
    name
    twice."""
    assert apply_template("# {{title}}", "Wochenrückblick") == "# Wochenrückblick"


def test_the_weekday_is_german_like_the_rest_of_the_note(client):
    """`strftime("%A")` depends on the process locale and wrote "Thursday" into an otherwise German
    note — visible only in the text, not in the test, if you do not check it."""
    moment = datetime(2027, 3, 1, 9, 0, tzinfo=UTC)  # a Monday
    assert apply_template("{{weekday}}, KW {{week}}", "T", moment) == "Montag, KW 09"


# --- Tagesgrenze -------------------------------------------------------------------------------


def test_the_day_boundary_follows_the_configured_zone(client):
    """**The reason for the separate setting.** At 00:30 in Berlin it is still the previous day in
    UTC —
    right for budgets and heartbeats, not for a person's note."""
    setup_collection(client)
    kurz_nach_mitternacht = datetime(
        2027, 3, 1, 23, 30, tzinfo=UTC
    )  # = 2027-03-02, 00:30 in Berlin
    assert daily_title(kurz_nach_mitternacht) == "2027-03-01"  # the default is UTC

    _set(client, "notes_daily_timezone", "Europe/Berlin")
    try:
        assert daily_title(kurz_nach_mitternacht) == "2027-03-02"
    finally:
        _set(client, "notes_daily_timezone", "UTC")


def test_an_unknown_zone_is_reported_not_guessed(client):
    """Since ADR-043, setting already rejects an unknown zone. A value that was stored earlier
    can still be wrong — the daily note keeps reporting it instead of guessing."""
    from app.db.settings_service import get_settings_service

    setup_collection(client)
    response = client.put(
        "/api/v1/admin/settings/notes_daily_timezone",
        headers=ADMIN_HEADERS,
        json={"value": "Mitteleuropa"},
    )
    assert response.status_code == 400
    # Recreate existing data: bypassing the setter, like a value from the time before the check.
    eintrag = get_settings_service()._cache["notes_daily_timezone"]
    eintrag.value = "Mitteleuropa"
    try:
        response = client.post(f"{NOTES}/daily", headers=API_HEADERS, json={"collection": "docs"})
        assert response.status_code == 400
        assert response.json()["code"] == "NOTE_TIMEZONE_INVALID"
    finally:
        eintrag.value = "UTC"


# --- Vorlagen ----------------------------------------------------------------------------------


def test_a_template_is_a_note_in_the_template_folder(client):
    setup_collection(client)
    _create(client, "Besprechung", "# {{title}}\n\n## Teilnehmer\n\n## Beschlüsse\n", "Vorlagen")
    _create(client, "Irgendwas", "kein Vorlagentext", "Projekte")

    templates = client.get(f"{NOTES}/templates?collection=docs", headers=API_HEADERS).json()
    assert [t["title"] for t in templates] == ["Besprechung"]


def test_a_new_note_from_a_template_renders_and_leaves_the_template_alone(client):
    setup_collection(client)
    template = _create(client, "Besprechung", "# {{title}}\n\nAm {{date}}.\n", "Vorlagen")

    created = client.post(
        f"{NOTES}/from-template",
        headers=API_HEADERS,
        json={
            "collection": "docs",
            "template": "Besprechung",
            "title": "Jour fixe",
            "folder": "Projekte",
        },
    )
    assert created.status_code == 201, created.text
    note = created.json()
    assert note["title"] == "Jour fixe"
    assert note["body_md"].startswith("# Jour fixe")
    assert "{{date}}" not in note["body_md"]
    assert note["folder"] == "Projekte"

    unchanged = client.get(f"{NOTES}/{template['id']}", headers=API_HEADERS).json()
    assert unchanged["body_md"] == "# {{title}}\n\nAm {{date}}.\n", "die Vorlage bleibt Vorlage"


def test_an_unknown_template_is_a_404_not_an_empty_note(client):
    setup_collection(client)
    response = client.post(
        f"{NOTES}/from-template",
        headers=API_HEADERS,
        json={"collection": "docs", "template": "Gibt es nicht", "title": "X"},
    )
    assert response.status_code == 404
    assert response.json()["code"] == "NOTE_TEMPLATE_NOT_FOUND"


# --- Tagesnotiz --------------------------------------------------------------------------------


def test_opening_the_day_twice_yields_one_note(client):
    """**The core of K10.** The call is the entry point to the day and happens several times — two
    notes for one day would be the start of drifting apart."""
    setup_collection(client)
    first = client.post(f"{NOTES}/daily", headers=API_HEADERS, json={"collection": "docs"})
    second = client.post(f"{NOTES}/daily", headers=API_HEADERS, json={"collection": "docs"})
    assert first.status_code == 200 and second.status_code == 200
    assert first.json()["id"] == second.json()["id"]
    assert first.json()["title"] == daily_title()

    listed = client.get(f"{NOTES}?collection=docs&folder=Tagesnotizen", headers=API_HEADERS).json()
    assert len(listed) == 1


def test_the_template_applies_on_creation_only(client):
    """If the template took effect again on every opening, the afternoon would overwrite the
    morning."""
    setup_collection(client)
    _create(client, "Tag", "## Termine\n\n## Notizen\n", "Vorlagen")

    created = client.post(
        f"{NOTES}/daily", headers=API_HEADERS, json={"collection": "docs", "template": "Tag"}
    ).json()
    assert "## Termine" in created["body_md"]

    client.put(
        f"{NOTES}/{created['id']}",
        headers=API_HEADERS,
        json={"body_md": "## Termine\n\n- 09:00 Jour fixe\n\n## Notizen\n"},
    )
    again = client.post(
        f"{NOTES}/daily", headers=API_HEADERS, json={"collection": "docs", "template": "Tag"}
    ).json()
    assert "09:00 Jour fixe" in again["body_md"], "das Geschriebene überlebt das erneute Öffnen"


def test_an_existing_note_with_the_days_title_is_used_where_it_lies(client):
    """The title is the key of a note (`note://<slug>`, unique per collection) — if
    a note carries the daily title elsewhere, it **is** the daily note.

    The point of this test is the second half: it is **not moved**. A search only in the
    daily folder would not have found it, the subsequent creation would have silently taken it over
    via
    the URI and moved it into the daily folder — a function that rearranges other people's
    notes when opening the day is a trap."""
    setup_collection(client)
    vorhanden = _create(client, daily_title(), "Fremder Text\n", "Projekte")
    daily = client.post(f"{NOTES}/daily", headers=API_HEADERS, json={"collection": "docs"}).json()
    assert daily["id"] == vorhanden["id"]
    assert daily["folder"] == "Projekte", "die Notiz bleibt, wo sie liegt"
    assert daily["body_md"] == "Fremder Text\n", "und behält ihren Inhalt"


# --- Schnellerfassung --------------------------------------------------------------------------


def test_capture_appends_and_never_replaces(client):
    setup_collection(client)
    first = client.post(
        f"{NOTES}/capture", headers=API_HEADERS, json={"collection": "docs", "text": "Anruf Meier"}
    )
    assert first.status_code == 201, first.text
    second = client.post(
        f"{NOTES}/capture", headers=API_HEADERS, json={"collection": "docs", "text": "Angebot raus"}
    ).json()

    assert "Anruf Meier" in second["body_md"], "die erste Zeile steht noch da"
    assert "Angebot raus" in second["body_md"]
    assert second["id"] == first.json()["id"], "beide landen in der Tagesnotiz"


def test_capture_creates_the_day_if_it_is_not_there_yet(client):
    """Quick capture is the way for people who do not want to open a note right now — it must not
    fail because the day is still empty."""
    setup_collection(client)
    note = client.post(
        f"{NOTES}/capture", headers=API_HEADERS, json={"collection": "docs", "text": "Idee"}
    ).json()
    assert note["folder"] == "Tagesnotizen"
    assert note["title"] == daily_title()


def test_capture_stamps_the_time_itself(client):
    setup_collection(client)

    async def run() -> str:
        await daily_note("docs")
        note = await capture("docs", "Kurznotiz", datetime(2027, 3, 1, 14, 5, tzinfo=UTC))
        return str(note["body_md"])

    assert "- 14:05 Kurznotiz" in asyncio.run(run())


def test_empty_capture_is_rejected(client):
    setup_collection(client)
    response = client.post(
        f"{NOTES}/capture", headers=API_HEADERS, json={"collection": "docs", "text": "   "}
    )
    assert response.status_code == 400
    assert response.json()["code"] == "NOTE_CAPTURE_EMPTY"
