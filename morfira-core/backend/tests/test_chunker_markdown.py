"""Section-aware chunking (K7) — the basis for precise citations and filters.

Pure functions, hence testable without a database. What breaks here would otherwise only show up as
worse answers — and then you look in the wrong place."""

from app.knowledge.chunker import (
    chunk_markdown,
    chunk_text,
    heading_label,
    heading_titles,
    split_sections,
)

DOC = """Vorspann ohne Überschrift.

# Personal

Allgemeines zum Bereich.

## Urlaub

Anträge gehen an die Personalabteilung.

## Krankmeldung

Ab dem dritten Tag.

# Finanzen

Rechnungen prüfen.
"""


def test_sections_carry_their_ancestry():
    sections = split_sections(DOC)
    assert [(s.path, s.text.splitlines()[0]) for s in sections] == [
        ((), "Vorspann ohne Überschrift."),
        (("Personal",), "Allgemeines zum Bereich."),
        (("Personal", "Urlaub"), "Anträge gehen an die Personalabteilung."),
        (("Personal", "Krankmeldung"), "Ab dem dritten Tag."),
        (("Finanzen",), "Rechnungen prüfen."),
    ]


def test_text_before_the_first_heading_belongs_to_the_document():
    """It does not belong to the first heading — otherwise it would get an origin it does not
    have."""
    assert split_sections(DOC)[0].path == ()


def test_a_hash_inside_a_code_block_is_not_a_heading():
    """The most common false alarm of all: comments and shell prompts in code blocks."""
    markdown = "# Echt\n\n```bash\n# nur ein Kommentar\necho hi\n```\n\nText danach."
    assert [s.path for s in split_sections(markdown)] == [("Echt",)]


def test_skipped_heading_levels_keep_the_ancestor():
    """H1 → H3 without H2 happens all the time in real documents."""
    sections = split_sections("# Eins\n\na\n\n### Drei\n\nb")
    assert sections[1].path == ("Eins", "", "Drei")
    assert heading_label(sections[1].path) == "Eins › Drei"


def test_empty_headings_are_dropped():
    """A heading with no text below it has nothing that could be found."""
    assert [s.path for s in split_sections("# Leer\n\n# Voll\n\nInhalt")] == [("Voll",)]


def test_a_chunk_never_spans_two_headings():
    """The actual purpose: a section does not mix two topics into one vector.

    Both sections are short enough that the length-based chunker would have merged them."""
    markdown = "# Urlaub\n\nAntrag stellen.\n\n# Kantine\n\nEssen ab elf."
    chunks = chunk_markdown(markdown, chunk_size=500, chunk_overlap=50)
    assert [path for _, path in chunks] == [("Urlaub",), ("Kantine",)]
    assert all("Essen" not in text for text, path in chunks if path == ("Urlaub",))

    # Counter-check: the structure-blind chunker would have pulled exactly that together.
    assert len(chunk_text(markdown, chunk_size=500, chunk_overlap=50)) == 1


def test_long_sections_are_still_split_by_length():
    """Structure does not replace the length limit, it comes before it."""
    long_section = "# Lang\n\n" + ("Ein Satz mit Inhalt. " * 200)
    chunks = chunk_markdown(long_section, chunk_size=300, chunk_overlap=40)
    assert len(chunks) > 1
    assert all(len(text) <= 300 for text, _ in chunks)
    assert all(path == ("Lang",) for _, path in chunks)


def test_markdown_without_headings_behaves_like_before():
    """Notes without an outline must not behave differently than before."""
    plain = "Nur Fließtext, keine Überschrift. " * 30
    assert [text for text, _ in chunk_markdown(plain, 200, 20)] == chunk_text(plain, 200, 20)


def test_heading_label_skips_gaps():
    assert heading_label(("A", "", "C")) == "A › C"
    assert heading_label(()) == ""


def test_heading_titles_list_every_link_target_in_order():
    """`[[Title#Section]]` needs the headings — including empty ones that do not become a
    section."""
    text = "# Personal\n\n## Leer\n## Urlaub\n\nText\n\n```sh\n# kein Titel\n```\n### Tief ###\n"
    assert heading_titles(text) == ["Personal", "Leer", "Urlaub", "Tief"]
    assert heading_titles(DOC) == ["Personal", "Urlaub", "Krankmeldung", "Finanzen"]
    assert heading_titles("") == []
