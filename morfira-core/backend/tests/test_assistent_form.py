"""ADR-120/121: the `assistent` template says what form an answer takes.

Morfira renders the answer as Markdown in a narrow panel (Apps ADR 0599) and shows every reading
below it as evidence (Apps ADR 0600). The sentence tells the model not to copy rows, to take totals
from the tool, never from its own arithmetic, and to name what stands out.
"""

from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

from app.db.seed_data import ASSISTANT_FORM, ASSISTANT_FREITEXT, ASSISTANT_PROFILE


def _migration(datei: str):
    pfad = Path(__file__).parents[1] / "alembic" / "versions" / datei
    spec = spec_from_file_location(datei.removesuffix(".py"), pfad)
    assert spec and spec.loader
    modul = module_from_spec(spec)
    spec.loader.exec_module(modul)
    return modul


def test_the_profile_ends_with_the_sentence_on_form():
    assert ASSISTANT_PROFILE.endswith(f"{ASSISTANT_FREITEXT}\n\n{ASSISTANT_FORM}")


def test_the_sentence_says_the_evidence_shows_the_rows_and_totals_come_from_the_tool():
    satz = " ".join(ASSISTANT_FORM.split())
    for wort in ("Markdown", "apps_query_view", "apps_query_records", "do not copy rows"):
        assert wort in satz
    assert "aggregates (never added up by yourself)" in satz
    assert "what stands out" in satz
    assert "Filter and sort with the tool, not in your head" in satz


def test_0084_wrote_the_first_sentence_and_0085_replaces_exactly_it():
    m84 = _migration("0084_assistent_form.py")
    m85 = _migration("0085_assistent_belege.py")
    assert m84.FREITEXT == ASSISTANT_FREITEXT
    assert m85.ALT == m84.FORM
    assert m85.NEU == ASSISTANT_FORM
    assert m85.ALT != m85.NEU


def test_the_migrations_turn_the_shipped_profile_into_the_current_one():
    """From the English profile of 0077 via 0084 and 0085 to exactly the seed — nothing else."""
    vorher = _migration("0077_modelltexte_englisch.py").ASSISTANT_PROFILE_EN
    m84 = _migration("0084_assistent_form.py")
    m85 = _migration("0085_assistent_belege.py")
    assert vorher.count(m84.FREITEXT) == 1
    nach_84 = vorher.replace(m84.FREITEXT, f"{m84.FREITEXT}\n\n{m84.FORM}")
    assert nach_84.count(m85.ALT) == 1
    assert nach_84.replace(m85.ALT, m85.NEU) == ASSISTANT_PROFILE
