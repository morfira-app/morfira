"""A person's memory (ADR-097) — it hangs on them, not on an agent.

Until here a memory entry belonged to an agent and within it to a person
(``agent_memory.user_key``, ADR-024). For specialist agents that is right: the dunning run remembers
how *it* should deal with someone. For the personal assistant it is wrong — the assistant is
replaceable (removed, set up anew, from a different template), the memory is
not. That is why it lives here: per person, with the **origin** of each entry, and they alone read,
change and delete it.

Rules that apply on every path (tool, bridge, administration):

- **Only a person writes into it here** — never a run without an owner.
- **Every entry carries where it comes from** (``source_kind``, ``source_ref``): from a run of the
  assistant, from the person themselves, or taken over from an agent's old memory.
- **Nothing is displaced at the limit.** A full store accepts nothing new and says so;
  what falls away is decided by the person, not by a weight.
"""

from __future__ import annotations

import logging
import re
import uuid
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import delete, func, select

from app.agents.befleckung import ist_befleckt
from app.agents.memory import MEMORY_KINDS, looks_like_injection
from app.agents.run_context import current_agent_run, current_run_handle
from app.db.database import get_session_factory
from app.db.models import Agent, AgentMemory, PersonMemory
from app.db.settings_service import get_settings_service
from app.pluginkernel.contracts import ToolCategory, ToolResult
from app.prompts.language import answer_language, is_german, language_name
from app.tools.binder import BoundTool

if TYPE_CHECKING:
    from app.agents.registry import ResolvedAgent

logger = logging.getLogger(__name__)

#: Where an entry comes from.
SOURCE_RUN = "run"  # from a run of the assistant (``source_ref`` = identifier of the run)
SOURCE_PERSON = "person"  # written or changed by the person themselves
SOURCE_MIGRATED = "migrated"  # taken over from ``agent_memory`` (``source_label`` = agent)
SOURCES = frozenset({SOURCE_RUN, SOURCE_PERSON, SOURCE_MIGRATED})

STATUS_CONFIRMED = "confirmed"
#: A proposal of the assistant: it is not in the prompt until the person confirms it (E6, E16).
STATUS_PROPOSED = "proposed"

#: At most this many open proposals per person — otherwise confirming becomes work.
MAX_PROPOSALS = 20

#: A condensation merges at least two and at most this many entries (ADR-100).
CONDENSE_MIN = 2
CONDENSE_MAX = 20

#: The names of the other accounts that Morfira passes along per run (ADR-101). They live only in
#: the memory
#: of the run — set by the bridge, read by the content rule.
current_people: ContextVar[frozenset[str]] = ContextVar("person_memory_people", default=frozenset())
PEOPLE_MAX = 1000
#: What a name looks like that the rule searches for as a word: capitalized, letters only, one
#: hyphen allowed. Anything else would rather be a term than a person.
_NAME = re.compile(r"^[A-ZÄÖÜ][a-zäöüß]{2,39}(?:-[A-ZÄÖÜ][a-zäöüß]{1,39})?$")

# ── The rules for what a **run** writes (ADR-098; spike V7) ─────────────────────────

_SPACE = re.compile(r"\s+")

#: The person demands it explicitly — then the entry applies without asking back (E16).
#: ADR-103: condense only if the person asks for it or agrees to a follow-up question — not on
#: its own, not even at the limit. The agreement is usually short ("ja", "mach das"), so
#: a message that begins with an agreement counts too.
_CONDENSE = re.compile(
    r"\b(?:verdicht\w*|zusammenfass\w*|fass\w*\b[^.!?\n]{0,60}\bzusammen|aufräum\w*"
    r"|räum\w*\b[^.!?\n]{0,60}\bauf|platz\s+schaffen|condense|merge"
    r"|summari[sz]e|tidy\s+up|clean\s+up|make\s+room)\b"
    r"|^\s*(?:ja|jo|jep|ok(?:ay)?|gern(?:e)?|einverstanden|mach\s+(?:das|es|mal)|bitte"
    r"|yes|yeah|yep|sure|go\s+ahead|please|agreed)\b",
    re.IGNORECASE,
)


def condense_requested(question: str) -> bool:
    """Does the person's message ask for condensing, or does it agree to a follow-up question?"""
    return bool(_CONDENSE.search(question))


_EXPLICIT = re.compile(
    r"\b(?:merk(?:e|en|t|st)?\s+(?:es\s+)?(?:dir|euch|sie\s+sich)"
    r"|(?:dir|sich)\s+(?:bitte\s+)?(?:das\s+)?merken"
    r"|bitte\s+merken|remember(?:\s+that)?|keep\s+(?:that\s+|this\s+|it\s+)?in\s+mind"
    r"|don'?t\s+forget)\b",
    re.IGNORECASE,
)

#: Existing data does not belong in memory — it is looked up (V4 finding 8:
#: the dunning run answered from memory instead of from the data).
_FACTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b[A-ZÄÖÜ]{1,4}-\d[\d-]*\b"), "an identifier"),
    (re.compile(r"\d+(?:[.,]\d+)?\s?(?:€|eur\b|euro\b)", re.IGNORECASE), "an amount"),
    (re.compile(r"[$£]\s?\d|\d+(?:[.,]\d+)?\s?(?:usd|gbp)\b", re.IGNORECASE), "an amount"),
    (re.compile(r"\b\d{1,2}/\d{1,2}/\d{2,4}\b"), "a date"),
    (re.compile(r"\b\d{1,2}\.\s?\d{1,2}\.(?:\d{2,4})?"), "a date"),
    (re.compile(r"\b\d{4}-\d{2}-\d{2}\b"), "a date"),
    (re.compile(r"\b\d{4,}\b"), "a long number"),
)

#: Statements about other people do not belong in it (distance to § 87 BetrVG, the German
#: Works Constitution Act).
#: What can be recognized is recognized: a form of address or role before a name — and a name that
#: Morfira knows as an account (``current_people``, ADR-101). Another bare first name is not
#: recognized
#: — which is why everything not explicitly demanded stays a proposal.
_OTHERS = re.compile(
    r"\b(?i:herr|herrn|frau|kunde|kundin|kollege|kollegin|geselle|gesellin|meister|meisterin"
    r"|chef|chefin|azubi|mitarbeiter|mitarbeiterin|lieferant"
    r"|mr\.?|mrs\.?|ms\.?|customer|colleague|boss|supplier|employee|apprentice)"
    r"\s+[A-ZÄÖÜ][a-zäöüß]+"
)


def is_explicit(question: str) -> bool:
    """Does the person's message explicitly demand that something be remembered?"""
    return bool(_EXPLICIT.search(question))


#: ADR-102 (spike V4, F3): this long an evidence string must be at least — a phrase, not an
#: everyday word. With three characters "die" sufficed, and an entry from foreign text was
#: "evidenced".
BELEG_MIN = 12


def quoted_in(question: str, evidence: str) -> bool:
    """Does the evidence appear **verbatim** in the person's message (whitespace and case do not
    matter)?"""
    norm = _SPACE.sub(" ", evidence).strip().lower()
    return len(norm) >= BELEG_MIN and norm in _SPACE.sub(" ", question).lower()


def clean_people(names: Any) -> frozenset[str]:
    """What of the names passed along looks like a name — at most :data:`PEOPLE_MAX`."""
    out: set[str] = set()
    for name in names or ():
        if isinstance(name, str) and _NAME.match(name.strip()):
            out.add(name.strip())
            if len(out) >= PEOPLE_MAX:
                break
    return frozenset(out)


def _named(text: str, people: frozenset[str]) -> bool:
    """Does the text name one of these names as a whole word (case matters)?"""
    if not people:
        return False
    alternatives = "|".join(re.escape(n) for n in sorted(people, key=len, reverse=True))
    return re.search(rf"(?<!\w)(?:{alternatives})(?!\w)", text) is not None


def content_rule(*texts: str, people: frozenset[str] = frozenset()) -> str | None:
    """Why this text does not belong in memory — ``None`` if nothing speaks against it.

    ``people`` are the names of the other accounts (ADR-101): a bare first name like "Tom" is not a
    person
    for the patterns below — if it is in this list, it is one."""
    for text in texts:
        for pattern, what in _FACTS:
            if pattern.search(text):
                return (
                    f"This contains {what}. Existing data does not belong in memory — look it up "
                    "when you need it."
                )
        if _OTHERS.search(text) or _named(text, people):
            return (
                "This says something about another human being. Memory holds only how the person "
                "themselves wants to work."
            )
    return None


class PersonMemoryError(Exception):
    """An entry was not accepted — the message is meant for the caller."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def serialize(row: PersonMemory) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "content": row.content,
        "kind": row.kind,
        "importance": row.importance,
        "status": row.status,
        "source_kind": row.source_kind,
        "source_ref": row.source_ref,
        "source_label": row.source_label,
        "evidence": row.evidence,
        "replaces": list(row.replaces or []),
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _checked(content: str, kind: str) -> str:
    content = content.strip()
    if not content:
        raise PersonMemoryError("MEMORY_EMPTY", "The entry is empty")
    if kind not in MEMORY_KINDS:
        raise PersonMemoryError("MEMORY_KIND", f"kind must be one of {sorted(MEMORY_KINDS)}")
    max_chars = get_settings_service().get_int("agent_memory_max_chars", 1000)
    if len(content) > max_chars:
        raise PersonMemoryError("MEMORY_TOO_LONG", f"The entry is too long (at most {max_chars})")
    if looks_like_injection(content):
        # What is in memory is in every future system prompt of the person — an
        # injected instruction would persist there.
        raise PersonMemoryError("MEMORY_REJECTED", "The entry looks like an instruction")
    return content


def limit() -> int:
    """How many entries a memory holds."""
    return get_settings_service().get_int("agent_memory_max_entries", 100)


async def entries(owner: str) -> list[PersonMemory]:
    """Everything of the person — the most important first, then the most recent."""
    async with get_session_factory()() as session:
        rows = await session.execute(
            select(PersonMemory)
            .where(PersonMemory.owner == owner)
            .order_by(PersonMemory.importance.desc(), PersonMemory.created_at.desc())
        )
        return list(rows.scalars().all())


async def remember(
    owner: str,
    content: str,
    *,
    kind: str = "user_pref",
    importance: float = 1.0,
    source_kind: str = SOURCE_PERSON,
    source_ref: str | None = None,
    source_label: str | None = None,
    evidence: str | None = None,
    status: str = STATUS_CONFIRMED,
) -> PersonMemory:
    """Creates an entry of the person. A duplicate is the same entry, just weightier.

    ``status`` ``proposed`` is a proposal: it is not in the prompt until the person
    confirms it (:func:`confirm`)."""
    owner = owner.strip()
    if not owner:
        raise PersonMemoryError("MEMORY_NO_OWNER", "A memory belongs to a person")
    if source_kind not in SOURCES:
        raise PersonMemoryError("MEMORY_SOURCE", f"source must be one of {sorted(SOURCES)}")
    content = _checked(content, kind)
    importance = max(0.0, float(importance))
    async with get_session_factory()() as session:
        duplicate = (
            await session.execute(
                select(PersonMemory).where(
                    PersonMemory.owner == owner, PersonMemory.content == content
                )
            )
        ).scalar_one_or_none()
        if duplicate is not None:
            changed = False
            if importance > duplicate.importance:
                duplicate.importance = importance
                changed = True
            if status == STATUS_CONFIRMED and duplicate.status != STATUS_CONFIRMED:
                # What waited as a proposal and is now explicitly demanded, applies.
                duplicate.status = STATUS_CONFIRMED
                changed = True
            if changed:
                await session.commit()
                await session.refresh(duplicate)
            return duplicate
        count = (
            await session.execute(
                select(func.count()).select_from(PersonMemory).where(PersonMemory.owner == owner)
            )
        ).scalar_one()
        if status == STATUS_PROPOSED:
            open_proposals = (
                await session.execute(
                    select(func.count())
                    .select_from(PersonMemory)
                    .where(PersonMemory.owner == owner, PersonMemory.status == STATUS_PROPOSED)
                )
            ).scalar_one()
            if open_proposals >= MAX_PROPOSALS:
                raise PersonMemoryError(
                    "MEMORY_TOO_MANY_PROPOSALS",
                    "Enough proposals are already waiting for the person — confirm those first.",
                )
        max_entries = get_settings_service().get_int("agent_memory_max_entries", 100)
        if count >= max_entries:
            # Do not displace: what the person has once confirmed does not disappear because
            # something new arrives.
            raise PersonMemoryError(
                "MEMORY_FULL",
                f"The memory is full ({max_entries} entries). Tidy up first, then remember.",
            )
        row = PersonMemory(
            owner=owner,
            content=content,
            kind=kind,
            importance=importance,
            status=status,
            source_kind=source_kind,
            source_ref=(source_ref or None),
            source_label=(source_label or None),
            evidence=(evidence.strip()[:1000] if evidence and evidence.strip() else None),
        )
        session.add(row)
        await session.commit()
        await session.refresh(row)
        return row


async def _own(session: Any, owner: str, entry_id: uuid.UUID) -> PersonMemory:
    row = await session.get(PersonMemory, entry_id)
    # What does not belong to the person does not exist for them — 404 instead of 403 (no oracle).
    if row is None or row.owner != owner:
        raise PersonMemoryError("MEMORY_NOT_FOUND", "Entry not found")
    return row


async def revise(owner: str, entry_id: uuid.UUID, content: str) -> PersonMemory:
    """The person changes the wording. The entry is theirs afterwards: origin "person".

    The evidence stays — it shows what the entry once arose from."""
    async with get_session_factory()() as session:
        row = await _own(session, owner, entry_id)
        row.content = _checked(content, row.kind)
        row.source_kind = SOURCE_PERSON
        row.updated_at = datetime.now(UTC)
        await session.commit()
        await session.refresh(row)
        return row


async def confirm(owner: str, entry_id: uuid.UUID) -> PersonMemory:
    """The person confirms a proposal — from now on it applies and is in the prompt.

    If it merges entries (ADR-100), they disappear **in the same transaction**: after
    accepting, the condensed version is there and the old ones are not, never both, never neither.
    Entries that the person has deleted themselves in the meantime are simply missing."""
    async with get_session_factory()() as session:
        row = await _own(session, owner, entry_id)
        if row.status != STATUS_CONFIRMED:
            replaced = [uuid.UUID(r) for r in (row.replaces or []) if _is_uuid(r)]
            if replaced:
                await session.execute(
                    delete(PersonMemory).where(
                        PersonMemory.owner == owner,
                        PersonMemory.id.in_(replaced),
                        PersonMemory.id != row.id,
                    )
                )
            row.status = STATUS_CONFIRMED
            row.replaces = None
            row.updated_at = datetime.now(UTC)
            await session.commit()
            await session.refresh(row)
        return row


def _is_uuid(value: Any) -> bool:
    try:
        uuid.UUID(str(value))
    except ValueError:
        return False
    return True


def short_id(row: PersonMemory) -> str:
    """The short identifier under which the assistant names an entry (``list``, ``condense``)."""
    return str(row.id)[:8]


async def propose_condensed(
    owner: str,
    content: str,
    refs: list[str],
    *,
    kind: str = "user_pref",
    source_ref: str | None = None,
    source_label: str | None = None,
) -> tuple[PersonMemory, int]:
    """A proposal that merges several **confirmed** entries into one.

    ``refs`` are short identifiers (:func:`short_id`) or full identifiers. The proposal applies only
    when the person accepts it (:func:`confirm`) — then it replaces them. It does not count against
    the
    limit of entries: it is the way out of a full memory, not into one. Returns the
    proposal and the number of entries it would replace."""
    wanted = list(
        dict.fromkeys(r.strip().lower() for r in refs if isinstance(r, str) and r.strip())
    )
    if len(wanted) < CONDENSE_MIN:
        raise PersonMemoryError(
            "MEMORY_CONDENSE_TOO_FEW",
            f"A condensation merges at least {CONDENSE_MIN} entries.",
        )
    if len(wanted) > CONDENSE_MAX:
        raise PersonMemoryError(
            "MEMORY_CONDENSE_TOO_MANY",
            f"Condense at most {CONDENSE_MAX} entries at once.",
        )
    content = _checked(content, kind)
    async with get_session_factory()() as session:
        rows = list(
            (
                await session.execute(select(PersonMemory).where(PersonMemory.owner == owner))
            ).scalars()
        )
        confirmed = [r for r in rows if r.status == STATUS_CONFIRMED]
        chosen: list[PersonMemory] = []
        for ref in wanted:
            hits = [r for r in confirmed if str(r.id).startswith(ref)]
            if len(hits) != 1:
                raise PersonMemoryError(
                    "MEMORY_CONDENSE_REF",
                    f'Id "{ref}" matches no confirmed entry, or more than one — '
                    "call `list` first, then take the ids from there.",
                )
            if hits[0] not in chosen:
                chosen.append(hits[0])
        if len(chosen) < CONDENSE_MIN:
            raise PersonMemoryError(
                "MEMORY_CONDENSE_TOO_FEW",
                f"A condensation merges at least {CONDENSE_MIN} entries.",
            )
        proposals = [r for r in rows if r.status == STATUS_PROPOSED]
        if len(proposals) >= MAX_PROPOSALS:
            raise PersonMemoryError(
                "MEMORY_TOO_MANY_PROPOSALS",
                "Enough proposals are already waiting for the person — confirm those first.",
            )
        pending = {r for p in proposals for r in (p.replaces or [])}
        if any(str(r.id) in pending for r in chosen):
            raise PersonMemoryError(
                "MEMORY_CONDENSE_PENDING",
                "A condensation is already waiting for the person for one of these entries.",
            )
        row = PersonMemory(
            owner=owner,
            content=content,
            kind=kind,
            importance=max((r.importance for r in chosen), default=1.0),
            status=STATUS_PROPOSED,
            source_kind=SOURCE_RUN,
            source_ref=(source_ref or None),
            source_label=(source_label or None),
            evidence=None,
            replaces=[str(r.id) for r in chosen],
        )
        session.add(row)
        await session.commit()
        await session.refresh(row)
        return row, len(chosen)


async def forget(owner: str, entry_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await _own(session, owner, entry_id)
        await session.delete(row)
        await session.commit()


async def forget_all(
    owner: str, *, source_kind: str | None = None, source_refs: list[str] | None = None
) -> int:
    """Deletes everything of the person — or only what comes from one origin.

    ``source_refs`` is "everything from these runs": that is how Morfira deletes what was
    learned from a conversation ("forget everything from X")."""
    stmt = delete(PersonMemory).where(PersonMemory.owner == owner)
    if source_kind is not None:
        stmt = stmt.where(PersonMemory.source_kind == source_kind)
    if source_refs is not None:
        if not source_refs:
            return 0
        stmt = stmt.where(PersonMemory.source_ref.in_(source_refs))
    async with get_session_factory()() as session:
        result = await session.execute(stmt)
        await session.commit()
    return int(getattr(result, "rowcount", 0) or 0)


async def snapshot(owner: str) -> str:
    """The frozen excerpt for the system prompt of a run of the person."""
    rows = await entries(owner)
    budget = get_settings_service().get_int("agent_memory_snapshot_chars", 2000)
    lines: list[str] = []
    used = 0
    for row in rows:
        if row.status != STATUS_CONFIRMED:
            continue
        line = f"- [{row.kind}] {row.content}"
        if used + len(line) > budget:
            break
        lines.append(line)
        used += len(line)
    return "\n".join(lines)


async def sizes() -> list[dict[str, Any]]:
    """For administration: who has a memory and how large it is — **never** its content (E5)."""
    async with get_session_factory()() as session:
        rows = await session.execute(
            select(
                PersonMemory.owner,
                func.count(),
                func.coalesce(func.sum(func.length(PersonMemory.content)), 0),
                func.max(PersonMemory.created_at),
            )
            .group_by(PersonMemory.owner)
            .order_by(PersonMemory.owner)
        )
        return [
            {
                "owner": owner,
                "entries": int(count),
                "chars": int(chars),
                "latest": latest.isoformat() if latest else None,
            }
            for owner, count, chars, latest in rows.all()
        ]


# ── What specialist agents have remembered about a person (``agent_memory``, ADR-024) ──────────


async def agent_entries(owner: str) -> list[dict[str, Any]]:
    """Everything that any agent has remembered about this person — also for agents that no
    longer exist: otherwise nobody could reach these entries through them anymore."""
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(AgentMemory, Agent.name, Agent.deleted_at)
                .join(Agent, Agent.id == AgentMemory.agent_id)
                .where(AgentMemory.user_key == owner)
                .order_by(Agent.name, AgentMemory.created_at.desc())
            )
        ).all()
    return [
        {
            "id": str(entry.id),
            "agent": name,
            # A removed agent no longer works with the entry — it just lies there.
            "agent_removed": deleted_at is not None,
            "kind": entry.kind,
            "content": entry.content,
            "created_at": entry.created_at.isoformat() if entry.created_at else None,
        }
        for entry, name, deleted_at in rows
    ]


async def forget_agent_entry(owner: str, entry_id: uuid.UUID) -> None:
    """Deletes an entry of a specialist agent **about this person** — never an agent-wide one and
    never one of another person."""
    async with get_session_factory()() as session:
        row = await session.get(AgentMemory, entry_id)
        if row is None or row.user_key != owner:
            raise PersonMemoryError("MEMORY_NOT_FOUND", "Entry not found")
        await session.delete(row)
        await session.commit()


async def forget_agent_entries(owner: str) -> int:
    async with get_session_factory()() as session:
        result = await session.execute(delete(AgentMemory).where(AgentMemory.user_key == owner))
        await session.commit()
    return int(getattr(result, "rowcount", 0) or 0)


def make_tool(agent: ResolvedAgent, question: str = "") -> BoundTool:
    """The tool ``memory`` of a **personal** agent (ADR-097, ADR-098).

    It writes to the person, not to the agent, and only under four conditions:

    - **In conversation with them:** only in a run that the person started themselves — not
      from a schedule, an event or the run of someone else.
    - **Evidence:** the entry names verbatim what the person wrote in their message (``question``).
      What comes from a tool, a table or a note cannot be evidenced this way
      — and does not get in.
    - **Content rule:** no existing data, no statements about other people.
    - **Confirmation:** if the person explicitly demanded it ("merk dir …"), the entry applies
      immediately. Otherwise it is a proposal that they confirm.

    In addition ``condense`` (ADR-100): merge several confirmed entries into one — always as a
    proposal that replaces them only when the person accepts it. The way out of a full
    memory without displacing anything.
    """
    owner = agent.owner or ""
    # The person reads the entry ("My account → Memory"), so it is written in their language (AP9).
    language = language_name(answer_language())
    example = "'Die Person möchte …'" if is_german() else "'The person wants …'"

    async def run(args: dict[str, Any]) -> ToolResult:
        action = str(args.get("action") or "save")
        if action == "list":
            alle = await entries(owner)
            rows = [r for r in alle if r.status == STATUS_CONFIRMED]
            if not rows:
                return ToolResult(content="Memory is empty.")
            kopf = f"{len(alle)} of {limit()} entries used (proposals count too)."
            return ToolResult(
                content="\n".join(
                    [kopf]
                    + [
                        f"- {short_id(r)} [{r.kind}/{r.importance:g}] {r.content}"
                        for r in rows[:100]
                    ]
                )
            )
        if action not in ("save", "condense"):
            return ToolResult(error=True, content=f"Unknown action '{action}'.")
        content = str(args.get("content") or "")
        evidence = str(args.get("evidence") or "")
        handle = current_run_handle.get()
        if handle is None or handle.started_by != owner:
            # Schedule, event, another caller: the "message" of this run does not come
            # from the person — quoting it as evidence would evidence nothing.
            return ToolResult(
                error=True,
                content=(
                    "Not saved: memory arises only in a conversation with the person "
                    "themselves, from their own words."
                ),
            )
        people = current_people.get()
        run_id = current_agent_run.get()
        if action == "condense":
            # ADR-103: only on request — whoever wants to condense asks first. The person still sees
            # the
            # proposal before it applies; they should not get one unasked, however.
            if not condense_requested(question):
                return ToolResult(
                    error=True,
                    content=(
                        "Not proposed: ask the person first whether you should condense "
                        "entries. Only when they agree, `list` and `condense`."
                    ),
                )
            # No evidence from the message: the origin is the replaced entries, and the
            # person sees them next to the proposal before they accept it.
            broken = content_rule(content, people=people)
            if broken:
                return ToolResult(error=True, content=f"Not proposed: {broken}")
            refs = args.get("replace")
            try:
                _, count = await propose_condensed(
                    owner,
                    content,
                    [str(r) for r in refs] if isinstance(refs, list) else [],
                    kind=str(args.get("kind") or "user_pref"),
                    source_ref=str(run_id) if run_id else None,
                    source_label=agent.name,
                )
            except PersonMemoryError as error:
                return ToolResult(error=True, content=error.message)
            return ToolResult(
                content=(
                    f"Noted as a proposal: it replaces {count} entries once the person accepts it "
                    "(in the sidebar or under “My account → Memory”) — tell them so in one "
                    "sentence."
                )
            )
        if not quoted_in(question, evidence):
            return ToolResult(
                error=True,
                content=(
                    "Not saved: `evidence` must quote verbatim what the person wrote in their "
                    f"message — at least {BELEG_MIN} consecutive characters. Tables, notes or "
                    "tools do not make memory."
                ),
            )
        broken = content_rule(content, evidence, people=people)
        if broken:
            return ToolResult(error=True, content=f"Not saved: {broken}")
        # ADR-102: if the run read foreign text, even an explicit "merk dir" applies only after
        # a click by the person — what would be stored here might come from the foreign text.
        befleckt = ist_befleckt()
        explicit = is_explicit(question) and not befleckt
        importance = args.get("importance")
        try:
            await remember(
                owner,
                content,
                kind=str(args.get("kind") or "user_pref"),
                importance=float(importance) if importance is not None else 1.0,
                source_kind=SOURCE_RUN,
                source_ref=str(run_id) if run_id else None,
                source_label=agent.name,
                evidence=evidence,
                status=STATUS_CONFIRMED if explicit else STATUS_PROPOSED,
            )
        except PersonMemoryError as error:
            if error.code == "MEMORY_FULL":
                # Do not displace, condense: the agent gets the way to do so.
                return ToolResult(
                    error=True,
                    content=(
                        f"{error.message} Ask the person whether you should condense similar "
                        "entries to make room — and do it only when they agree: then `list`, "
                        "`condense` with `replace` = the ids of entries that belong together, "
                        "and `content` = one entry that sums them up."
                    ),
                )
            return ToolResult(error=True, content=error.message)
        if explicit:
            return ToolResult(content="Saved.")
        if befleckt and is_explicit(question):
            return ToolResult(
                content=(
                    "Noted as a proposal, not saved right away: this conversation contained text "
                    "from data or tools, so the person confirms the entry themselves (in the "
                    "sidebar or under “My account → Memory”) — tell them so in one sentence."
                )
            )
        return ToolResult(
            content=(
                "Noted as a proposal. It applies only once the person confirms it under “My "
                "account → Memory” — tell them so in one sentence."
            )
        )

    return BoundTool(
        name="memory",
        # ADR-114: saving changes the memory; listing only reads. Without this the tool counted as
        # reading (the default), and a dry run would have written.
        category=ToolCategory.INTERNAL_WRITE,
        writes=lambda args: str(args.get("action") or "save") != "list",
        description=(
            "Persistent memory of the person you work for: how they want things done. Save only "
            "what THEY said in their current message, and quote it in `evidence`. Write `content` "
            f"in the third person, in {language}, starting like {example}. If they asked you to "
            "remember it, it is stored; otherwise it becomes a proposal they confirm. Never store "
            "facts from tables, documents or tools (amounts, numbers, dates, states) and nothing "
            "about other people — look facts up each time. Use `condense` only when the person "
            "asks to tidy up or agrees after you asked (when memory is full, ask first): `replace` "
            "= ids from `list` of entries that belong together, `content` = one entry that says "
            "the same; it replaces them only after the person accepts it."
        ),
        parameters_schema={
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["save", "list", "condense"],
                    "default": "save",
                },
                "content": {
                    "type": "string",
                    "description": f"What to remember, third person, in {language}: {example}",
                },
                "evidence": {
                    "type": "string",
                    "description": "Verbatim quote from the person's current message (for save)",
                },
                "replace": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "For condense: the ids (from list) of the entries it replaces",
                },
                "kind": {"type": "string", "enum": sorted(MEMORY_KINDS), "default": "user_pref"},
                "importance": {
                    "type": "number",
                    "description": "Relevance weight (default 1.0; higher = kept first)",
                },
            },
        },
        run=run,
    )
