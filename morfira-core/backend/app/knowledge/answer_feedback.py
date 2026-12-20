"""Feedback on an answer (Knowledge expansion M2, Core ADR-058).

An answer from the knowledge could not be rated so far: Core had `POST /feedback`, no
question element used it, and whoever noticed a wrong answer had no way back to the
place it came from. Here both become one: The thumb is booked as feedback, and a
thumbs-down **with** the correct statement becomes a proposal on the source note (M1) — there,
where the person who decides for the note reviews it.

Two decisions carry the module:

1. **Inserted, not rewritten.** The system does not know which sentence is wrong; a
   language model that guessed it would, when in doubt, write something third into the note. The
   correction
   therefore goes verbatim to the end of the section the answer quoted, and the comparison
   shows exactly it. Whoever decides adjusts the old sentence — in the proposal's edit dialog.
2. **No correction, no change.** “Not right” alone is feedback, not a proposal:
   A proposal that does not change the text would have nothing to accept. It is booked — with the
   source note, so that maintenance can count it later (M3, `disputed`).
"""

import uuid
from typing import Any

from app.core.errors import ApiError
from app.db import monitoring_service
from app.knowledge.chunker import _FENCE_RE, _HEADING_RE, heading_label
from app.knowledge.notes import read_note
from app.knowledge.proposals import create_proposal

#: Category of the feedback in `feedback` — separates it from ratings of other answers.
CATEGORY = "knowledge_answer"

#: Length from which a quote of the question in the reason is shortened.
QUESTION_IN_REASON = 300


def _section_bounds(lines: list[str], heading: str | None) -> tuple[int, int] | None:
    """Start and end (exclusive) of the section a match comes from.

    ``heading`` is the heading path of the match, as the chunker writes it
    (`Abrechnung › Regiestunden`); without it, it is the text before the first heading. First the
    whole path is looked for, otherwise the last heading alone — a match from an
    earlier version whose parent section was renamed still finds its place this way. No
    match: ``None``."""
    path: list[str] = []
    in_fence = False
    headings: list[tuple[int, str, str]] = []  # line, title, path
    for index, line in enumerate(lines):
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        match = None if in_fence else _HEADING_RE.match(line)
        if match is None:
            continue
        level, title = len(match.group(1)), match.group(2).strip()
        del path[level - 1 :]
        while len(path) < level - 1:
            path.append("")
        path.append(title)
        headings.append((index, title, heading_label(path)))

    if not heading:
        end = headings[0][0] if headings else len(lines)
        return 0, end
    wanted_last = heading.split("›")[-1].strip()
    found = next((h for h in headings if h[2] == heading), None) or next(
        (h for h in headings if h[1] == wanted_last), None
    )
    if found is None:
        return None
    # Up to the next heading of **any** level: The chunker cuts at every heading,
    # so a match comes from the text directly under its heading — not from the subsections.
    start = found[0]
    end = next((h[0] for h in headings if h[0] > start), len(lines))
    return start, end


def insert_into_section(body: str, heading: str | None, paragraph: str) -> str:
    """Put a paragraph at the end of the quoted section (pure).

    If the section no longer exists, the paragraph goes to the end of the note — it is never
    lost."""
    paragraph = paragraph.strip()
    lines = body.splitlines()
    bounds = _section_bounds(lines, heading)
    if bounds is None:
        return f"{body.rstrip()}\n\n{paragraph}\n" if body.strip() else f"{paragraph}\n"
    _, end = bounds
    # Blank lines at the section end stay behind the new paragraph — it joins the text.
    cut = end
    while cut > bounds[0] and not lines[cut - 1].strip():
        cut -= 1
    before = lines[:cut]
    after = lines[end:]
    block = ([""] if before else []) + [paragraph]
    if after:
        block.append("")
    result = "\n".join([*before, *block, *after])
    return f"{result}\n" if body.endswith("\n") or not after else result


def _reason(comment: str, question: str | None) -> str:
    text = f"Rückmeldung zu einer Antwort: „{comment}“"
    question = (question or "").strip()
    if question:
        if len(question) > QUESTION_IN_REASON:
            question = question[: QUESTION_IN_REASON - 1].rstrip() + "…"
        text += f" — Frage: „{question}“"
    return text


async def submit_answer_feedback(
    *,
    rating: int,
    session_id: str | None = None,
    message_no: int | None = None,
    setup_slug: str | None = None,
    question: str | None = None,
    comment: str | None = None,
    correction: str | None = None,
    document_id: uuid.UUID | None = None,
    heading: str | None = None,
) -> dict[str, Any]:
    """Book the thumb; for a thumbs-down with a correction additionally create a proposal.

    First the proposal, then the booking: If the proposal fails (note not visible, a
    draft), the person should learn that and not leave a half feedback behind."""
    if rating not in (-1, 1):
        raise ApiError(422, "invalid_rating", "Rating must be 1 or -1.")
    comment = (comment or "").strip() or None
    correction = (correction or "").strip() or None
    heading = (heading or "").strip() or None

    proposal: dict[str, Any] | None = None
    if document_id is not None:
        # Even without correction: A feedback names only a note the reporter may see —
        # otherwise the maintenance count of foreign notes (M3) could be filled from outside.
        note = await read_note(document_id)
        if rating < 0 and correction:
            if comment is None:
                raise ApiError(
                    422, "COMMENT_REQUIRED", "Say what is wrong before proposing a correction."
                )
            current = str(note.get("body_md") or "")
            proposal = await create_proposal(
                document_id,
                insert_into_section(current, heading, correction),
                reason=_reason(comment, question),
                origin="feedback",
                base_body_md=current,
            )

    feedback_id = await monitoring_service.record_feedback(
        message_id=f"{session_id or '-'}#{message_no if message_no is not None else '-'}",
        rating=rating,
        session_id=session_id,
        setup_slug=setup_slug,
        category=CATEGORY,
        comment=comment,
        document_id=document_id,
        heading=heading,
    )
    return {"id": str(feedback_id), "proposal": proposal}
