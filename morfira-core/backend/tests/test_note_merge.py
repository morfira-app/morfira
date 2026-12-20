"""Three-way reconciliation for outdated proposals (M1, spike V1) — pure, no database.

The promise these tests hold: **Never merge silently wrong.** Independent changes both go through,
changes to the same or to adjacent lines become a conflict, and a conflict comes back with both
versions to edit."""

from app.knowledge.merge import (
    MARK_CURRENT,
    MARK_PROPOSAL,
    MARK_SPLIT,
    has_markers,
    merge3,
    with_markers,
)

BASE = (
    "# Regiestunden\n"
    "\n"
    "Stundensatz: 55 €\n"
    "Anfahrt: 30 €\n"
    "\n"
    "## Abrechnung\n"
    "\n"
    "- Stunden auf Viertelstunden runden\n"
    "- Material extra\n"
    "- Rechnung binnen 14 Tagen\n"
)


def test_an_unchanged_note_takes_the_proposal_as_it_is():
    proposal = BASE.replace("55 €", "58 €")
    assert merge3(BASE, BASE, proposal).text == proposal


def test_independent_changes_both_survive():
    """The normal case of parallel work: someone changes the top, the proposal changes the
    bottom."""
    current = BASE.replace("55 €", "58 €")
    proposal = BASE.replace("14 Tagen", "10 Tagen")
    merged = merge3(BASE, current, proposal).text
    assert merged is not None
    assert "58 €" in merged and "10 Tagen" in merged


def test_two_lines_of_the_same_list_are_not_a_conflict():
    """Spike V1: This is exactly where paragraph granularity rejected every time, line granularity
    never."""
    current = BASE.replace("- Stunden auf Viertelstunden runden", "- Stunden auf Minuten genau")
    proposal = BASE.replace("- Rechnung binnen 14 Tagen", "- Rechnung binnen 10 Tagen")
    merged = merge3(BASE, current, proposal).text
    assert merged is not None
    assert "Minuten genau" in merged and "10 Tagen" in merged


def test_the_same_line_changed_differently_is_a_conflict():
    current = BASE.replace("55 €", "58 €")
    proposal = BASE.replace("55 €", "60 €")
    result = merge3(BASE, current, proposal)
    assert result.text is None
    assert result.conflicts == 1


def test_neighbouring_lines_are_a_conflict():
    """Like diff3: someone who changes adjoining lines usually means the same sentence."""
    current = BASE.replace("55 €", "58 €")
    proposal = BASE.replace("Anfahrt: 30 €", "Anfahrt: 35 €")
    assert merge3(BASE, current, proposal).text is None


def test_the_same_change_on_both_sides_is_no_conflict():
    both = BASE.replace("Material extra\n", "")
    assert merge3(BASE, both, both).text == both


def test_a_proposal_that_was_already_applied_changes_nothing():
    current = BASE.replace("55 €", "58 €")
    assert merge3(BASE, current, BASE).text == current


def test_a_conflict_comes_back_with_both_versions_marked():
    current = BASE.replace("55 €", "58 €")
    proposal = BASE.replace("55 €", "60 €")
    text = with_markers(BASE, current, proposal)
    lines = text.splitlines()
    start = lines.index(MARK_CURRENT)
    assert lines[start + 1] == "Stundensatz: 58 €"
    assert lines[start + 2] == MARK_SPLIT
    assert lines[start + 3] == "Stundensatz: 60 €"
    assert lines[start + 4] == MARK_PROPOSAL
    # What is not in dispute appears exactly once.
    assert text.count("Anfahrt: 30 €") == 1
    assert has_markers(text)


def test_a_clean_merge_has_no_markers():
    current = BASE.replace("55 €", "58 €")
    proposal = BASE.replace("14 Tagen", "10 Tagen")
    assert not has_markers(with_markers(BASE, current, proposal))


def test_a_last_line_without_newline_does_not_glue_onto_the_marker():
    base = "eins\nzwei"
    text = with_markers(base, "eins\nZWEI", "eins\nzwo")
    assert f"ZWEI\n{MARK_SPLIT}\nzwo\n{MARK_PROPOSAL}" in text


def test_a_marker_inside_a_sentence_is_not_a_marker():
    """Only a whole line is a marker — text about Git conflicts stays acceptable."""
    assert not has_markers("Git schreibt `<<<<<<< HEAD` an die Stelle.\n")
