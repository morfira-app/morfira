"""Every setting describes itself in German and English (Mehrsprachigkeit AP12).

The descriptions in `SETTINGS_SEED` are English (the stored, stable text); the German ones live in
`app/db/settings_de.py`. The settings page — Core's own and the one in Morfira's Core
administration — gets them in the reader's language: `X-End-User-Language` (Morfira names the
person) → `Accept-Language` → the instance language (Core ADR-112).

Guard: both languages for every setting, unit and category, no orphan in the German catalog, the
English one really English, and the API picks by the request's language. The category itself
stays the stable key; its name travels as `category_label`.
"""

from __future__ import annotations

import pytest

from app.db.seed_data import _EINHEITEN, CATEGORY_NAMES, SETTINGS_SEED
from app.db.settings_de import CATEGORIES_DE, DESCRIPTIONS_DE, UNITS_DE
from tests.conftest import ADMIN_HEADERS
from tests.test_fehlermeldungen_englisch import UMLAUT, is_german

SETTINGS_URL = "/api/v1/admin/settings"


def test_every_setting_has_an_english_description() -> None:
    not_english = [
        s.key
        for s in SETTINGS_SEED
        if not s.description.strip() or is_german(s.description) or UMLAUT.search(s.description)
    ]
    assert not_english == []


def test_every_setting_has_a_german_description() -> None:
    missing = [s.key for s in SETTINGS_SEED if not DESCRIPTIONS_DE.get(s.key, "").strip()]
    assert missing == []


def test_the_german_catalog_has_no_orphans() -> None:
    keys = {s.key for s in SETTINGS_SEED}
    assert sorted(set(DESCRIPTIONS_DE) - keys) == []


def test_every_unit_has_a_german_counterpart() -> None:
    english_units = {unit for _, unit in _EINHEITEN}
    assert sorted(english_units - set(UNITS_DE)) == []
    assert sorted(set(UNITS_DE) - english_units) == []


def test_every_category_has_a_name_in_both_languages() -> None:
    used = {s.category for s in SETTINGS_SEED}
    assert sorted(used - set(CATEGORY_NAMES)) == []
    assert sorted(set(CATEGORY_NAMES) ^ set(CATEGORIES_DE)) == []
    blank = [k for k in CATEGORY_NAMES if not CATEGORY_NAMES[k].strip() or not CATEGORIES_DE[k]]
    assert blank == []
    assert [n for n in CATEGORY_NAMES.values() if is_german(n) or UMLAUT.search(n)] == []


def test_category_names_are_distinct_per_language() -> None:
    # A page groups by the name — two categories with one name would merge into one group.
    for names in (CATEGORY_NAMES, CATEGORIES_DE):
        assert len(set(names.values())) == len(names)


def test_the_guard_catches_a_german_description() -> None:
    assert is_german("Aufbewahrung der Chat-Historie in Tagen")
    assert not is_german("Retention of the chat history in days")


_EN = ("Retention of agent_runs in days", "days", "Maintenance")
_DE = ("Aufbewahrung von agent_runs in Tagen", "Tage", "Wartung")


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        ({"X-End-User-Language": "en"}, _EN),
        ({"X-End-User-Language": "de"}, _DE),
        # A browser (Core's own frontend) says it with Accept-Language.
        ({"Accept-Language": "en-GB,en;q=0.9"}, _EN),
        ({"Accept-Language": "de-DE,de;q=0.9"}, _DE),
        # Morfira's header wins over the browser's.
        ({"X-End-User-Language": "en", "Accept-Language": "de-DE"}, _EN),
        # Any other language gets English (Core ADR-112, point 4).
        ({"X-End-User-Language": "fr"}, _EN),
    ],
)
def test_the_api_answers_in_the_requests_language(
    client, headers: dict[str, str], expected: tuple[str, str, str]
) -> None:
    entries = {
        e["key"]: e for e in client.get(SETTINGS_URL, headers={**ADMIN_HEADERS, **headers}).json()
    }
    entry = entries["agent_run_retention_days"]
    assert (entry["description"], entry["unit"], entry["category_label"]) == expected
    # The key stays the key, whatever the language.
    assert entry["category"] == "maintenance"


@pytest.mark.parametrize(("language", "names"), [("en", CATEGORY_NAMES), ("de", CATEGORIES_DE)])
def test_every_category_arrives_named(client, language: str, names: dict[str, str]) -> None:
    entries = client.get(
        SETTINGS_URL, headers={**ADMIN_HEADERS, "X-End-User-Language": language}
    ).json()
    assert entries
    assert [e["key"] for e in entries if e["category_label"] != names[e["category"]]] == []


def test_the_single_answer_follows_the_language_too(client) -> None:
    response = client.put(
        f"{SETTINGS_URL}/agent_run_retention_days",
        headers={**ADMIN_HEADERS, "X-End-User-Language": "en"},
        json={"value": "30"},
    )
    assert response.status_code == 200
    assert response.json()["description"] == "Retention of agent_runs in days"
    assert response.json()["unit"] == "days"
    assert response.json()["category_label"] == "Maintenance"
