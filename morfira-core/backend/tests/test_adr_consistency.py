"""Guard: ADR inventory ↔ KAD list in CLAUDE.md.

Core had 19 ADRs, of which the control file linked **not a single one** until 2026-08-12 — only
the sentence "Architekturentscheidungen sind in `docs/adr/` dokumentiert" (architecture decisions
are documented in `docs/adr/`). That way an ADR could become orphaned or a decision be made
without an ADR, without anyone noticing. The Apps side has solved the same problem for a while
with a KAD list plus `adr-consistency.test.ts`; this test is the counterpart.

The check goes in **both** directions: no ADR without an entry (otherwise nobody finds it) and no
entry without an ADR (otherwise the list points into the void).
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

CORE_ROOT = Path(__file__).resolve().parents[2]
CLAUDE_MD = CORE_ROOT / "CLAUDE.md"
ADR_DIR = CORE_ROOT / "docs" / "adr"

# The published state contains neither CLAUDE.md nor the ADRs (they stay in the working repo).
# It is skipped only if BOTH are missing — if one is missing in the working repo, the guard trips.
# Counterpart in Apps: src/__tests__/helpers/oeffentlicher-stand.ts.
pytestmark = pytest.mark.skipif(
    not CLAUDE_MD.exists() and not ADR_DIR.exists(),
    reason="veröffentlichter Stand: CLAUDE.md und ADRs bleiben im Arbeits-Repo",
)

ADR_FILE_RE = re.compile(r"^(\d{3})-[a-z0-9-]+\.md$")


def _adr_files() -> dict[str, str]:
    """Number → file name for all ADRs (README and drafts stay out of it)."""
    out: dict[str, str] = {}
    for path in sorted(ADR_DIR.iterdir()):
        match = ADR_FILE_RE.match(path.name)
        if match:
            out[match.group(1)] = path.name
    return out


def _linked_numbers(text: str) -> set[str]:
    return set(re.findall(r"docs/adr/(\d{3})-", text))


def test_adr_directory_is_readable() -> None:
    # Without this assertion all following checks would be empty and thus pointlessly green.
    assert len(_adr_files()) >= 15


def test_adr_numbers_are_unique() -> None:
    matches = [ADR_FILE_RE.match(p.name) for p in ADR_DIR.iterdir()]
    numbers = [m.group(1) for m in matches if m]
    duplicates = {n for n in numbers if numbers.count(n) > 1}
    assert not duplicates, f"doppelt vergebene ADR-Nummern: {sorted(duplicates)}"


def test_every_adr_is_linked_in_claude_md() -> None:
    text = CLAUDE_MD.read_text(encoding="utf-8")
    missing = sorted(set(_adr_files()) - _linked_numbers(text))
    assert not missing, (
        f"ADRs ohne Eintrag in der KAD-Liste: {missing} — "
        "eine Entscheidung, die niemand findet, wirkt nicht."
    )


def test_no_link_points_at_a_missing_adr() -> None:
    text = CLAUDE_MD.read_text(encoding="utf-8")
    ghosts = sorted(_linked_numbers(text) - set(_adr_files()))
    assert not ghosts, f"KAD-Liste verweist auf nicht vorhandene ADRs: {ghosts}"


def test_highest_number_claim_is_current() -> None:
    text = CLAUDE_MD.read_text(encoding="utf-8")
    claimed = re.search(r"Aktuell höchste Nummer: `(\d{3})`", text)
    assert claimed, "Angabe zur hoechsten ADR-Nummer fehlt in der CLAUDE.md"
    highest = max(_adr_files())
    assert claimed.group(1) == highest, (
        f"CLAUDE.md nennt {claimed.group(1)}, höchstes ADR ist {highest} — "
        "bei paralleler Arbeit ist die Angabe der einzige Schutz vor Nummern-Kollisionen."
    )


# --- ADR-069: every decision asks about agent and oversight ---
#
# Without the question, things came about unnoticed that only work via REST or interface (writing
# notes, deciding proposals, uploading knowledge).

#: First number that must carry the section. Older ADRs stay as they are; the threshold must
#: never lie above the next free number (own test below).
PFLICHT_AB = 69

#: A section that only pretends to answer.
_PLATZHALTER = re.compile(r"^(?:[-–—.…]+|tbd|todo|offen|n/a|folgt)$", re.IGNORECASE)
_ABSCHNITT = re.compile(
    r"^## Agent und Aufsicht[ \t]*\r?\n(.*?)(?=^## |\Z)", re.MULTILINE | re.DOTALL
)


def _agent_und_aufsicht(adr: str) -> str | None:
    """The text under ``## Agent und Aufsicht`` up to the next second-level heading."""
    match = _ABSCHNITT.search(adr)
    return match.group(1).strip() if match else None


def _beantwortet(adr: str) -> bool:
    """At least one sentence, no placeholder — “Kein Agentenweg, weil …” (no agent path, because …)
    suffices."""
    abschnitt = _agent_und_aufsicht(adr)
    if abschnitt is None or _PLATZHALTER.match(abschnitt):
        return False
    return len(" ".join(abschnitt.split())) >= 40


_KOPF = "# ADR-999: Beispiel\n\n## Kontext\n\nText.\n\n"


def test_section_check_accepts_an_answer() -> None:
    assert _beantwortet(
        _KOPF + "## Agent und Aufsicht\n\nKein Agentenweg, weil es eine reine Betriebsfrage ist.\n"
        "\n## Konsequenzen\n\n-\n"
    )
    assert _beantwortet(
        _KOPF + "## Agent und Aufsicht\n\nÜber `core_search_knowledge`, Audit je Zugang.\n"
    )


def test_section_check_rejects_missing_empty_and_placeholder() -> None:
    assert not _beantwortet(_KOPF + "## Konsequenzen\n\nText.\n")
    assert not _beantwortet(
        _KOPF + "## Agent und Aufsicht\n\n## Konsequenzen\n\nLanger Text danach.\n"
    )
    assert not _beantwortet(_KOPF + "## Agent und Aufsicht\n\nTODO\n\n## Konsequenzen\n")
    # A third-level heading of the same name is not the section.
    assert not _beantwortet(_KOPF + "### Agent und Aufsicht\n\n" + "x" * 80 + "\n")


def test_every_new_adr_answers_agent_and_oversight() -> None:
    pflichtig = {n: f for n, f in _adr_files().items() if int(n) >= PFLICHT_AB}
    # Without this assertion the check would stay empty and thus be green for no reason.
    assert pflichtig
    ohne = sorted(
        f for f in pflichtig.values() if not _beantwortet((ADR_DIR / f).read_text(encoding="utf-8"))
    )
    assert not ohne, (
        f"ADRs ohne beantworteten Abschnitt „## Agent und Aufsicht“: {ohne} — wie nutzt ein Agent "
        "das, und wer beaufsichtigt es? „Kein Agentenweg, weil …“ genügt."
    )


def test_threshold_never_lies_beyond_the_next_free_number() -> None:
    assert PFLICHT_AB <= int(max(_adr_files())) + 1
