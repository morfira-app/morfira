"""Before/after delta of section-aware chunking (K7) — against a real set of existing data.

**Why an instrument of its own and not the eval suite:** that measures *answers*. It sends cases
through a setup, that is through a language model, and checks the text at the end. What K7 changed
lies one layer below — which sections come about at all and whether a hit can name its
location. A model in between adds noise to the measurement and makes it dependent on an
API key; the three metrics here are **deterministic** and need neither model
nor network.

Compared are the old chunker (`chunk_text`, blind by length) and the new one
(`chunk_markdown`, along the headings) on the same, real text:

1. **Section purity** — share of sections that cross a heading boundary. Two
   topics in one vector are the actual loss of quality: the hit fits "somehow", and
   the answer quotes something that does not belong together like that.
2. **Citability** — share of sections that can name their location. Without it
   a piece of evidence points to the whole document; at 40,000 characters that is no location.
3. **Answer locality** — per section a passage from the middle: does it lie **entirely** in one
   section? If a boundary cuts it, no retrieval can cite it cleanly —
   independent of embedder and ranking. The passages are drawn automatically, so that the selection
   does not flatter.

**What is NOT measured here:** the semantic hit quality. That needs a real
embedder; with the deterministic `hash_embedder` (default of this installation) the
vector space considers arbitrary German texts similar, and any number from it would be decoration.
The gap is
named, not covered up.

Call (from `backend/`):

    uv run python scripts/chunking_delta.py [--collection wissen]
"""

import argparse
import asyncio
import sys
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

#: Length of the passage with which citability is measured (characters) — a whole statement,
#: not a sentence fragment, and short enough to fit into a section.
PASSAGE_CHARS = 200


def normalise(text: str) -> str:
    """Normalize whitespace — the old chunker joins lines with spaces.

    Without this normalization one compares line breaks instead of content: a heading sits in
    a `chunk_text` section **in the middle of the string**, not at the start of a line. Whoever
    measures with
    `splitlines()` measures nothing there — an error that looks like a good result."""
    return " ".join(text.split())


def crosses_boundary(chunk: str, sections: list[str]) -> bool:
    """Whether a section does **not** lie completely within a heading.

    The definition is deliberately the strict and at the same time simplest one: `split_sections`
    cuts at
    the headings, so a section is clean exactly when its text sits completely in
    **one** section text. Anything else has either crossed a boundary or picked up a
    heading line — both the same problem.

    An earlier attempt compared the head and foot of a section separately and left 114 cases
    as "cannot be assigned". Exactly those were the boundary crossers: a piece of text that runs
    across a
    heading sits in **no** section. Computing them out would have made the old chunker
    look better than it is.

    **Limit of the test, in favor of the old chunker:** for `chunk_markdown` a small
    remainder is left although by construction it cannot mix (every section carries exactly one
    heading path). The cause is the joining when splitting long sections — the text is
    then no longer character-identical to the source. The remainder is shown instead of computed
    away."""
    text = normalise(chunk)
    return not any(text in section for section in sections)


def sample_passages(markdown: str) -> list[str]:
    """Per section a passage from the middle — drawn automatically.

    Hand-picked quotes do not measure the chunker but the person choosing. The middle is also
    the place where a blind length split is most likely to cut right through."""
    from app.knowledge.chunker import split_sections

    passages: list[str] = []
    for section in split_sections(markdown):
        text = " ".join(section.text.split())
        if len(text) < PASSAGE_CHARS:
            continue  # shorter than the measuring length — the comparison says nothing about it
        start = (len(text) - PASSAGE_CHARS) // 2
        passages.append(text[start : start + PASSAGE_CHARS])
    return passages


def contains_passage(chunks: list[str], passage: str) -> bool:
    """Does the passage lie entirely in one of the sections? (Whitespace normalized.)"""
    return any(passage in " ".join(chunk.split()) for chunk in chunks)


async def load_notes(collection_name: str) -> tuple[list[tuple[str, str]], Any]:
    from sqlalchemy import select

    from app.db.database import get_session_factory
    from app.db.models import Collection, Document

    async with get_session_factory()() as session:
        collection = (
            await session.execute(select(Collection).where(Collection.name == collection_name))
        ).scalar_one_or_none()
        if collection is None:
            raise SystemExit(f"Collection '{collection_name}' gibt es nicht.")
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection.id,
                        Document.body_md.isnot(None),
                        Document.deleted_at.is_(None),
                    )
                )
            )
            .scalars()
            .all()
        )
        return [(row.title, row.body_md or "") for row in rows], collection


def share(part: int, whole: int) -> str:
    return f"{(100 * part / whole):5.1f} %" if whole else "    — "


async def main() -> None:
    parser = argparse.ArgumentParser(description="Vorher/Nachher-Delta der Zerlegung (K7)")
    parser.add_argument("--collection", default="wissen")
    parser.add_argument("--chunk-size", type=int, default=None)
    parser.add_argument("--chunk-overlap", type=int, default=None)
    args = parser.parse_args()

    from app.db.database import dispose_engine
    from app.knowledge.chunker import (
        chunk_markdown,
        chunk_text,
        heading_label,
        split_sections,
    )

    try:
        notes, collection = await load_notes(args.collection)
    finally:
        await dispose_engine()

    size = args.chunk_size or collection.chunk_size
    overlap = args.chunk_overlap or collection.chunk_overlap
    print(f"Bestand: {len(notes)} Notizen aus '{args.collection}' (Abschnitt {size}/{overlap})\n")

    old_mixed = old_count = new_mixed = new_count = new_labelled = 0
    old_local = new_local = passages = 0

    for _title, body in notes:
        sections = [normalise(section.text) for section in split_sections(body)]
        old_chunks = chunk_text(body, size, overlap)
        new_pairs = chunk_markdown(body, size, overlap)
        new_chunks = [text for text, _ in new_pairs]

        old_count += len(old_chunks)
        new_count += len(new_chunks)
        old_mixed += sum(1 for chunk in old_chunks if crosses_boundary(chunk, sections))
        new_mixed += sum(1 for chunk in new_chunks if crosses_boundary(chunk, sections))
        new_labelled += sum(1 for _, path in new_pairs if heading_label(path))

        for passage in sample_passages(body):
            passages += 1
            old_local += contains_passage(old_chunks, passage)
            new_local += contains_passage(new_chunks, passage)

    print("1) Abschnittsreinheit — Abschnitte, die eine Überschriftsgrenze überschreiten")
    old_line = f"{old_mixed:4d} von {old_count:4d}  {share(old_mixed, old_count)}"
    new_line = f"{new_mixed:4d} von {new_count:4d}  {share(new_mixed, new_count)}"
    print(f"   vorher (chunk_text):      {old_line}")
    print(f"   nachher (chunk_markdown): {new_line}")
    print()

    print("2) Zitierfähigkeit — Abschnitte, die ihre Fundstelle benennen können")
    print(
        f"   vorher:  {0:4d} von {old_count:4d}  {share(0, old_count)}   (kein Überschriftenpfad)"
    )
    print(f"   nachher: {new_labelled:4d} von {new_count:4d}  {share(new_labelled, new_count)}\n")

    if passages:
        print(f"3) Antwort-Lokalität — {PASSAGE_CHARS}-Zeichen-Stelle ganz in einem Abschnitt")
        print(f"   vorher:  {old_local:4d} von {passages:4d}  {share(old_local, passages)}")
        print(f"   nachher: {new_local:4d} von {passages:4d}  {share(new_local, passages)}")
    else:
        print("3) Antwort-Lokalität — keine Textstelle lang genug für den Vergleich")

    print(
        "\nNicht gemessen: die semantische Trefferqualität — dafür braucht es einen echten "
        "Embedder.\nMit dem deterministischen hash_embedder wäre jede Zahl daraus Zierde."
    )


if __name__ == "__main__":
    asyncio.run(main())
