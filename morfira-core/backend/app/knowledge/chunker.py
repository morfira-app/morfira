"""Recursive text chunking with overlap (pure functions).

Two entry points, deliberately separate:

* ``chunk_text`` — structure-blind, for anything that arrives as plain text (ingested PDFs, mails,
  scraped pages). It cuts at paragraph/line/sentence/word boundaries and knows nothing else.
* ``chunk_markdown`` — for authored notes (K7). Markdown *has* structure, and throwing it away
  costs answer quality twice: a chunk straddling two headings mixes two topics into one vector,
  and a citation can then only name the note, never the passage. Sections are cut first, each is
  chunked with the same recursive splitter, and every chunk carries the heading path it came from.
"""

import re
from dataclasses import dataclass

SEPARATORS = ("\n\n", "\n", ". ", " ")

#: ATX headings (`## Titel`). Setext headings (underlined with === / ---) are deliberately not
#: recognised: they are rare in authored notes and ambiguous against horizontal rules and tables.
_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
#: Fence markers. A `#` inside a code block is a comment or a shell prompt — never a heading.
_FENCE_RE = re.compile(r"^\s*(```|~~~)")


@dataclass(frozen=True)
class Section:
    """A slice of a document under one heading. ``path`` is the chain of enclosing headings,
    outermost first — the same thing a reader sees in a breadcrumb."""

    path: tuple[str, ...]
    text: str


def split_sections(markdown: str) -> list[Section]:
    """Cut markdown at its headings, keeping each heading's ancestry.

    Text before the first heading belongs to the document itself and gets an empty path. A heading
    with nothing under it is dropped: it has nothing to retrieve and would only become an empty
    chunk."""
    sections: list[Section] = []
    path: list[str] = []
    buffer: list[str] = []
    in_fence = False

    def flush() -> None:
        text = "\n".join(buffer).strip()
        if text:
            sections.append(Section(path=tuple(path), text=text))
        buffer.clear()

    for line in (markdown or "").splitlines():
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            buffer.append(line)
            continue
        heading = None if in_fence else _HEADING_RE.match(line)
        if heading is None:
            buffer.append(line)
            continue
        flush()
        level, title = len(heading.group(1)), heading.group(2).strip()
        # Authored documents skip levels all the time (H1 → H3). The ancestry keeps what is there
        # and pads the gap, so the path stays aligned with the heading depth.
        del path[level - 1 :]
        while len(path) < level - 1:
            path.append("")
        path.append(title)
    flush()
    return sections


def heading_titles(markdown: str) -> list[str]:
    """Every heading of a note, in document order — the targets of `[[Titel#Abschnitt]]`.

    Unlike `split_sections` this keeps headings with nothing under them: an empty section is
    nothing to retrieve, but it is still a place a link can point to. Same rules as the sections —
    ATX only, nothing inside a code fence — so the list matches what the chunker cuts at."""
    titles: list[str] = []
    in_fence = False
    for line in (markdown or "").splitlines():
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        heading = None if in_fence else _HEADING_RE.match(line)
        if heading is not None and heading.group(2).strip():
            titles.append(heading.group(2).strip())
    return titles


def chunk_markdown(
    markdown: str, chunk_size: int, chunk_overlap: int
) -> list[tuple[str, tuple[str, ...]]]:
    """Chunks of an authored note, each with the heading path it came from.

    Sections are chunked independently, so a chunk never spans a heading boundary. A section
    shorter than ``chunk_size`` stays whole even when the next one would fit beside it — merging
    them would recreate exactly the topic-mixing this exists to prevent."""
    return [
        (chunk, section.path)
        for section in split_sections(markdown)
        for chunk in chunk_text(section.text, chunk_size, chunk_overlap)
    ]


def heading_label(path: tuple[str, ...] | list[str]) -> str:
    """The heading path as one readable line — what a citation shows under the note title."""
    return " › ".join(part for part in path if part)


def chunk_text(text: str, chunk_size: int, chunk_overlap: int) -> list[str]:
    """Split text into chunks of at most `chunk_size` characters.

    Splits recursively at paragraph/line/sentence/word boundaries and
    carries a word-aligned overlap from the previous chunk."""
    text = text.strip()
    if not text:
        return []
    if len(text) <= chunk_size:
        return [text]
    pieces = _split(text, chunk_size, 0)
    return _merge(pieces, chunk_size, chunk_overlap)


def _split(text: str, size: int, separator_index: int) -> list[str]:
    if len(text) <= size:
        return [text]
    if separator_index >= len(SEPARATORS):
        return [text[i : i + size] for i in range(0, len(text), size)]
    separator = SEPARATORS[separator_index]
    parts = text.split(separator)
    if len(parts) == 1:
        return _split(text, size, separator_index + 1)
    result: list[str] = []
    for part in parts:
        result.extend(_split(part, size, separator_index + 1))
    return result


def _overlap_tail(chunk: str, overlap: int, budget: int) -> str:
    if overlap <= 0 or budget <= 0:
        return ""
    tail = chunk[-min(overlap, budget) :]
    # Align to a word boundary so chunks never start mid-word.
    if " " in tail:
        tail = tail[tail.index(" ") + 1 :]
    return tail.strip()


def _merge(pieces: list[str], size: int, overlap: int) -> list[str]:
    chunks: list[str] = []
    current = ""
    for piece in pieces:
        piece = piece.strip()
        if not piece:
            continue
        if not current:
            current = piece
        elif len(current) + 1 + len(piece) <= size:
            current = f"{current} {piece}"
        else:
            chunks.append(current)
            tail = _overlap_tail(current, overlap, size - len(piece) - 1)
            current = f"{tail} {piece}" if tail else piece
    if current:
        chunks.append(current)
    return chunks
