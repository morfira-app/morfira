"""Wikilinks in code are examples, not references.

Found during our own use: a document **describes** the syntax `[[Titel]]`. On
filing it became a real reference — and a `[[` in a code span (`` `[[`-Ver…` ``)
had no partner, so the parser ran **1,500 characters further** to the next `]]`. The resulting
"title" blew `document_links.to_title` (varchar 255): **every save of the
document ended in a 500.** A document about the syntax could thus not be saved."""

from app.knowledge.notes import parse_wikilinks, rewrite_wikilinks, split_code_segments


def test_inline_code_is_not_a_link():
    assert parse_wikilinks("Die Syntax `[[Titel]]` verweist auf eine Notiz.") == []


def test_fenced_block_is_not_a_link():
    assert parse_wikilinks("```md\n[[Titel]]\n```\n\nText.") == []


def test_real_links_beside_code_still_count():
    """The fix must not break the function it protects."""
    body = "Siehe [[Onboarding]]. Die Syntax dafür ist `[[Titel]]`, siehe auch [[Urlaub|hier]]."
    assert parse_wikilinks(body) == ["Onboarding", "Urlaub"]


def test_an_unclosed_bracket_in_code_does_not_swallow_the_document():
    """The original case: `[[` without a partner in a code span, a real `[[Titel]]` far
    behind it."""
    body = (
        "die Anbindung der `[[`-Vervollständigung an eine Titelquelle …\n\n"
        + ("Fließtext. " * 200)
        + "\n\nDieses Konzept beschreibt `[[Titel]]` als Beispiel."
    )
    assert parse_wikilinks(body) == []


def test_an_absurdly_long_target_is_dropped_not_stored():
    """Second line of defense: even if a pattern gets through, a 1,500-character
    "title" must not strike through to the database — there it costs the entire save."""
    assert parse_wikilinks("[[" + "x" * 300 + "]]") == []
    assert parse_wikilinks("[[" + "x" * 255 + "]]") == ["x" * 255]


def test_rename_leaves_syntax_examples_alone():
    """Symmetry: what was never a reference must not be changed by a rename."""
    body = "Siehe [[Alt]]. Beispiel: `[[Alt]]`."
    assert rewrite_wikilinks(body, "Alt", "Neu") == "Siehe [[Neu]]. Beispiel: `[[Alt]]`."


def test_segments_are_lossless():
    """On renaming, the text is reassembled from the segments — if something gets
    lost in the process, a rename mutilates other people's notes."""
    body = "a `code` b\n```\nblock\n```\nc"
    assert "".join(segment for _, segment in split_code_segments(body)) == body
