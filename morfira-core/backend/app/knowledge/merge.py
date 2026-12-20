"""Three-way merge at line level (Knowledge expansion M1, spike V1) — pure, without a database.

A change proposal is made against a state of the note. If the note has changed by the time of
review,
there are three texts: the base state, the current state and the proposal. This
module merges the two changes **if they do not touch**, and otherwise reports
a conflict — it never decides silently which side wins.

**Why lines and not paragraphs (spike V1, measured on 76 Markdown documents, ~4300 pairs):**
Both levels never merged wrongly and silently in a single case. But the paragraph level rejected
every second change in the same paragraph (100% for two different lines of the same list,
21% for two table rows), the line level none. So it is not less safe, it just rejects
less. Changes to **adjacent** lines still count as a conflict (as with diff3):
Two people who change abutting lines often mean the same sentence.

A conflict is output for editing with markers (``with_markers``) that name both sides
— the human decides, and ``has_markers`` prevents a marker from being taken over
into the note.
"""

import difflib
from dataclasses import dataclass

#: Markers of a conflict — German and descriptive, because a human reads them in the editor.
MARK_CURRENT = "<<<<<<< Aktueller Stand"
MARK_SPLIT = "======="
MARK_PROPOSAL = ">>>>>>> Vorschlag"
_MARKS = (MARK_CURRENT, MARK_SPLIT, MARK_PROPOSAL)


@dataclass(frozen=True)
class Hunk:
    """A change against the base state: ``base[start:end]`` becomes ``lines``."""

    start: int
    end: int
    lines: tuple[str, ...]
    side: str  # "current" | "proposal"


@dataclass(frozen=True)
class MergeResult:
    """``text`` is the result, ``None`` on conflict; ``conflicts`` counts the places."""

    text: str | None
    conflicts: int


def _lines(text: str) -> list[str]:
    return text.splitlines(keepends=True)


def _hunks(base: list[str], other: list[str], side: str) -> list[Hunk]:
    matcher = difflib.SequenceMatcher(None, base, other, autojunk=False)
    return [
        Hunk(i1, i2, tuple(other[j1:j2]), side)
        for tag, i1, i2, j1, j2 in matcher.get_opcodes()
        if tag != "equal"
    ]


def _groups(base: list[str], current: list[str], proposal: list[str]) -> list[list[Hunk]]:
    """Changes of both sides sorted by position and joined into groups that overlap
    or touch. A group with both sides is a conflict — unless both are equal."""
    hunks = sorted(
        _hunks(base, current, "current") + _hunks(base, proposal, "proposal"),
        key=lambda h: (h.start, h.end),
    )
    groups: list[list[Hunk]] = []
    for hunk in hunks:
        if groups and hunk.start <= max(h.end for h in groups[-1]):
            groups[-1].append(hunk)
        else:
            groups.append([hunk])
    return groups


def _is_conflict(group: list[Hunk]) -> bool:
    sides = {h.side for h in group}
    if len(sides) < 2:
        return False
    # Both sides changed the same thing (e.g. deleted the same line) — unambiguous.
    current = [(h.start, h.end, h.lines) for h in group if h.side == "current"]
    proposal = [(h.start, h.end, h.lines) for h in group if h.side == "proposal"]
    return current != proposal


def _side_text(base: list[str], group: list[Hunk], side: str) -> list[str]:
    """What the range of the group looks like on one side."""
    start = min(h.start for h in group)
    end = max(h.end for h in group)
    out: list[str] = []
    pos = start
    for hunk in (h for h in group if h.side == side):
        out.extend(base[pos : hunk.start])
        out.extend(hunk.lines)
        pos = hunk.end
    out.extend(base[pos:end])
    return out


def _assemble(base: str, current: str, proposal: str, markers: bool) -> MergeResult:
    b, c, p = _lines(base), _lines(current), _lines(proposal)
    out: list[str] = []
    pos = 0
    conflicts = 0
    for group in _groups(b, c, p):
        start = min(h.start for h in group)
        end = max(h.end for h in group)
        out.extend(b[pos:start])
        if _is_conflict(group):
            conflicts += 1
            if markers:
                out.append(MARK_CURRENT + "\n")
                out.extend(_ensure_newline(_side_text(b, group, "current")))
                out.append(MARK_SPLIT + "\n")
                out.extend(_ensure_newline(_side_text(b, group, "proposal")))
                out.append(MARK_PROPOSAL + "\n")
        else:
            side = group[0].side
            out.extend(_side_text(b, group, side))
        pos = end
    out.extend(b[pos:])
    if conflicts and not markers:
        return MergeResult(None, conflicts)
    return MergeResult("".join(out), conflicts)


def _ensure_newline(lines: list[str]) -> list[str]:
    """The last line of a side without a line ending would otherwise get the marker glued on."""
    if lines and not lines[-1].endswith("\n"):
        return [*lines[:-1], lines[-1] + "\n"]
    return lines


def merge3(base: str, current: str, proposal: str) -> MergeResult:
    """Transfer the proposal to the current state — or conflict (``text is None``)."""
    if current == base:
        return MergeResult(proposal, 0)
    if proposal == base or proposal == current:
        return MergeResult(current, 0)
    return _assemble(base, current, proposal, markers=False)


def with_markers(base: str, current: str, proposal: str) -> str:
    """Like ``merge3``, but conflicts as a marked place with both versions — for editing."""
    result = merge3(base, current, proposal)
    if result.text is not None:
        return result.text
    return _assemble(base, current, proposal, markers=True).text or ""


def has_markers(text: str) -> bool:
    """Is a conflict marker still in the text? Then it cannot be taken over."""
    return any(line.rstrip() in _MARKS for line in text.splitlines())
