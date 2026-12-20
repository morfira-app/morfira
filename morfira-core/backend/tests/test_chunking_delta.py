"""Securing the measurement itself (script `scripts/chunking_delta.py`).

A measuring instrument that silently measures nothing is more dangerous than none: when building
this
delta, **two** versions seemingly delivered good numbers because they checked almost nothing
— once because sections were not found again in the raw text, once because the old
chunker joins lines with spaces and `splitlines()` then no longer sees a heading there.
The cases here record exactly that."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.chunking_delta import crosses_boundary, normalise, sample_passages  # noqa: E402

DOC = """# Titel

Ein Absatz vor jeder Überschrift.

## Erster Bereich

Inhalt des ersten Bereichs mit genug Text, damit er nicht zu kurz ist.

## Zweiter Bereich

Inhalt des zweiten Bereichs, ebenfalls mit etwas Text.
"""


def _sections() -> list[str]:
    from app.knowledge.chunker import split_sections

    return [normalise(section.text) for section in split_sections(DOC)]


def test_a_chunk_inside_one_section_is_clean():
    assert crosses_boundary("Inhalt des ersten Bereichs mit genug Text", _sections()) is False


def test_a_chunk_that_swallows_a_heading_is_not():
    """**The case two earlier versions missed.** The old chunker joins lines with
    spaces — the heading then stands in the middle of the string, not at the start of a line."""
    joined = (
        "Inhalt des ersten Bereichs mit genug Text, damit er nicht zu kurz ist. "
        "## Zweiter Bereich Inhalt des zweiten"
    )
    assert crosses_boundary(joined, _sections()) is True


def test_whitespace_never_decides():
    """Line breaks are not content. Anyone who compares on them measures the formatting."""
    assert crosses_boundary("Inhalt des ersten\n\nBereichs mit genug Text", _sections()) is False


def test_passages_come_from_the_middle_of_every_long_enough_section():
    """Hand-picked citations measure the person choosing, not the chunker."""
    long_doc = "# T\n\n## A\n\n" + ("x " * 200) + "\n\n## B\n\n" + ("y " * 200) + "\n"
    passages = sample_passages(long_doc)
    assert len(passages) == 2
    assert all(len(p) == 200 for p in passages)
    assert passages[0].strip("x ") == "" and passages[1].strip("y ") == ""
