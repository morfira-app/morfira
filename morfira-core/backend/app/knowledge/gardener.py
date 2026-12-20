"""The knowledge gardener (K9, §8 point 3): finds maintenance needs — and never changes anything.

A store shared by human and machine neglects differently from a database: Nothing is
broken, it just becomes quietly wrong. Notes get outdated without anyone contradicting; two people
write the same thing twice; a link points to a note that nobody created; a text
hangs in space without any connection. None of these states produces an error — so
someone has to look for them.

**Two decisions carry this module:**

1. **All four findings are deterministic** — no language model. A gardener that reports
   something different on every run is ignored after two weeks; and whoever is to tidy up the data
   must
   be able to follow *why* something was reported. Contradictions between notes and
   merge proposals, on the other hand, need a model — those are left to the agent
   that consumes these findings and turns them into a **draft**.
2. **The gardener does not write.** It delivers findings; every change goes through the existing
   draft-and-approval path. “Results are always proposals, never silent changes.”

Visibility applies here too: A maintenance report must not reveal a foreign personal note,
so every finding goes through the same ACL check as any other query (ADR-018).
"""

import re
import uuid
from contextvars import ContextVar
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document, DocumentLink, Feedback, NoteFindingDismissal
from app.db.settings_service import get_settings_service
from app.knowledge.acl import current_end_user, current_principal, scope_allows
from app.knowledge.contradiction_filter import expired_deadlines
from app.knowledge.contradictions import (
    VerdictFinding,
    checks_by_key,
    deadline_key,
    scan,
    today,
    verdict_findings,
)
from app.knowledge.retriever import as_utc, get_collection_by_name
from app.knowledge.signals import citation_counts, dismiss_gap, display_question, open_gaps
from app.knowledge.stewardship import Stewardship, folder_policies, resolve, steward_label
from app.prompts.language import is_german

#: A duplicate is a **pair of like things**: two titles that read almost the same, or two
#: texts that are almost the same. Until 2026-10 the gardener instead asked the note search with the
#: title of a note — and that searches the title also **in the text** of the others
#: (`word_similarity`).
#: Every note that merely **mentioned** another counted as a duplicate: On the instance that was 46
#: of 96 findings across 31 notes (“Tool-Bewertung” ≈ “README”, because the README names the file).
#: A gardener that reports mentions produces work instead of saving it (ADR-042).
#:
#: - **Title ↔ title**: trigram similarity (like `pg_trgm`) of the normalized titles — umlauts to
#:   ae/oe/ue, ß to ss, punctuation removed. “Rechnungsprüfung”/“Rechnungspruefung” are the same
#: afterwards.
#: - **Text ↔ text**: share of common word sequences (groups of three), only from a minimum length —
#:   two almost empty notes are not duplicates, they are empty.
#: - **Series are no duplicates**: If both titles carry numbers and differ in them
#:   (“2026-10-01”/“2026-10-02”, “Protokoll 3”/“Protokoll 4”), they belong side by side on purpose.
#:
#: The vector signal stays out — with a weak embedder every note lies close to every
#: other.
DUPLICATE_TITLE = 0.5
DUPLICATE_BODY = 0.6
#: Below this word count (without the first heading) a text is not compared.
DUPLICATE_BODY_MIN_WORDS = 40

#: How many notes a run checks for duplicates at most. The comparison is pairwise — the cap
#: keeps a run fast and is stated in the report instead of silently striking.
DUPLICATE_SCAN_LIMIT = 200

#: Finding kinds a person may dismiss. An overdue confirmation is not dismissed, it is
#: confirmed — that is what `review` is for.
DISMISSABLE_KINDS = (
    "duplicate",
    "orphan",
    "gap",
    "asked_unanswered",
    # The content gardener (M7, ADR-062): **this version** is dismissed — the key is
    # the content; if the text changes, it is asked anew.
    "contradiction",
    "outdated",
    "expired",
)

#: How many comments of a false report the finding shows — the most recent.
DISPUTE_COMMENTS = 3

_UMLAUTE = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})
_WORD = re.compile(r"[a-z0-9]+")


@dataclass(frozen=True)
class Finding:
    """A finding. `kind` says what, `note` which note, `detail` why — the reasoning travels along,
    so that nobody has to take the gardener's word for it. `explanation` says the same as a sentence
    for humans."""

    kind: str
    note_id: str
    title: str
    detail: dict[str, Any] = field(default_factory=dict)
    explanation: str = ""


def normalize_title(title: str) -> str:
    """Normalize titles: lowercase, umlauts spelled out, only letters and digits (pure)."""
    return " ".join(_WORD.findall(title.lower().translate(_UMLAUTE)))


def trigrams(text: str) -> set[str]:
    """Trigrams like `pg_trgm`: per word with two spaces before and one after (pure)."""
    out: set[str] = set()
    for word in _WORD.findall(text):
        padded = f"  {word} "
        out.update(padded[i : i + 3] for i in range(len(padded) - 2))
    return out


def jaccard(a: set[Any], b: set[Any]) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def is_series(title_a: str, title_b: str) -> bool:
    """Two titles of a series: both carry numbers, and the numbers differ (pure)."""
    digits_a = re.findall(r"\d+", title_a)
    digits_b = re.findall(r"\d+", title_b)
    return bool(digits_a) and bool(digits_b) and digits_a != digits_b


def _body_shingles(body_md: str) -> set[tuple[str, ...]]:
    """Word sequences of three words — without the first heading (it only repeats the title)."""
    text = re.sub(r"\A\s*#[^\n]*\n", "", body_md or "")
    words = _WORD.findall(text.lower().translate(_UMLAUTE))
    if len(words) < DUPLICATE_BODY_MIN_WORDS:
        return set()
    return {tuple(words[i : i + 3]) for i in range(len(words) - 2)}


def duplicate_pairs(notes: list[Document]) -> list[tuple[Document, Document, str, float]]:
    """All duplicate pairs across the loaded notes (pure): (a, b, reason, similarity).

    The reason is `title` or `content` — the title first: If it is almost the same, that says more
    than
    any text comparison."""
    prepared = [
        (note, trigrams(normalize_title(note.title)), _body_shingles(note.body_md or ""))
        for note in notes[:DUPLICATE_SCAN_LIMIT]
    ]
    pairs: list[tuple[Document, Document, str, float]] = []
    for i, (a, tri_a, body_a) in enumerate(prepared):
        for b, tri_b, body_b in prepared[i + 1 :]:
            if is_series(a.title, b.title):
                continue
            title_sim = jaccard(tri_a, tri_b)
            if title_sim >= DUPLICATE_TITLE:
                pairs.append((a, b, "title", title_sim))
                continue
            if not body_a or not body_b:
                continue
            # Jaccard ≥ x requires that the smaller set makes up at least x of the larger —
            # that saves the intersection for texts of very different length.
            if min(len(body_a), len(body_b)) < DUPLICATE_BODY * max(len(body_a), len(body_b)):
                continue
            body_sim = jaccard(body_a, body_b)
            if body_sim >= DUPLICATE_BODY:
                pairs.append((a, b, "content", body_sim))
    return pairs


def is_stale(reviewed_at: datetime | None, now: datetime, days: int) -> bool:
    """Whether a note is overdue. Never confirmed counts as overdue — otherwise exactly the
    data nobody has ever cared for would stay invisible."""
    confirmed = as_utc(reviewed_at)
    if confirmed is None:
        return True
    # Without `as_utc` the comparison crashes on SQLite (naive vs. aware timestamp) — the
    # gardener would be broken exactly when someone confirms a note for the first time.
    return confirmed < now - timedelta(days=max(days, 0))


async def _visible_notes(collection_id: uuid.UUID) -> list[Document]:
    """All live notes of the collection that the caller may see."""
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection_id,
                        Document.body_md.isnot(None),
                        Document.deleted_at.is_(None),
                        Document.status != "draft",  # drafts are not yet existing data
                    )
                )
            )
            .scalars()
            .all()
        )
    scope = current_principal.get()
    return [row for row in rows if scope_allows(scope, row.acl)]


async def _visible_draft_count(collection_id: uuid.UUID) -> int:
    """How many drafts wait for approval — only those the caller sees."""
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection_id,
                        Document.deleted_at.is_(None),
                        Document.status == "draft",
                    )
                )
            )
            .scalars()
            .all()
        )
    scope = current_principal.get()
    return sum(1 for row in rows if scope_allows(scope, row.acl))


async def _link_findings(
    collection_id: uuid.UUID, notes: list[Document]
) -> tuple[list[Finding], list[Finding]]:
    """Open links (= named gaps) and orphaned notes.

    An unresolved `[[link]]` is the most valuable finding of all: There a person
    explicitly said that something is missing. An orphaned note is the opposite case — nobody
    links to it, it links to nothing; it is there, but not part of the knowledge."""
    visible = {note.id: note for note in notes}
    async with get_session_factory()() as session:
        links = (
            (
                await session.execute(
                    select(DocumentLink).where(DocumentLink.collection_id == collection_id)
                )
            )
            .scalars()
            .all()
        )

    dangling: list[Finding] = []
    connected: set[uuid.UUID] = set()
    for link in links:
        if link.from_document_id not in visible:
            continue  # link from a note the caller may not see
        if link.to_document_id is None:
            dangling.append(
                Finding(
                    kind="gap",
                    note_id=str(link.from_document_id),
                    title=visible[link.from_document_id].title,
                    detail={"missing_title": link.to_title},
                    explanation=_say(
                        f"Verweist auf „{link.to_title}“ — diese Notiz gibt es noch nicht.",
                        f"Links to “{link.to_title}” — that note does not exist yet.",
                    ),
                )
            )
        elif link.to_document_id in visible:
            connected.add(link.from_document_id)
            connected.add(link.to_document_id)

    orphans = [
        Finding(
            kind="orphan",
            note_id=str(note.id),
            title=note.title,
            explanation=_say(
                "Keine Notiz verweist hierher, und sie verweist auf keine.",
                "No note links here, and it links to none.",
            ),
        )
        for note in notes
        if note.id not in connected
    ]
    return dangling, orphans


def _duplicate_findings(notes: list[Document]) -> list[Finding]:
    """Possible duplicates as findings — one per pair, on the first note of the pair."""
    findings: list[Finding] = []
    for a, b, reason, similarity in duplicate_pairs(notes):
        pct = round(similarity * 100)
        explanation = (
            _say(
                f"Titel fast gleich wie „{b.title}“ ({pct} %).",
                f"Title almost the same as “{b.title}” ({pct} %).",
            )
            if reason == "title"
            else _say(
                f"Text zu {pct} % gleich wie in „{b.title}“.",
                f"Text {pct} % the same as in “{b.title}”.",
            )
        )
        findings.append(
            Finding(
                kind="duplicate",
                note_id=str(a.id),
                title=a.title,
                detail={
                    "other_id": str(b.id),
                    "other_title": b.title,
                    "reason": reason,
                    "similarity": round(similarity, 4),
                },
                explanation=explanation,
            )
        )
    return findings


def dismissal_key(kind: str, note_id: str, detail: dict[str, Any]) -> tuple[str, str, str]:
    """The key under which a finding is dismissed (pure). A duplicate is a pair — the
    order does not matter, so it is sorted."""
    if kind == "asked_unanswered":
        return kind, "", str(detail.get("gap_id") or "")
    if kind == "duplicate":
        first, second = sorted([note_id, str(detail.get("other_id") or "")])
        return kind, first, second
    if kind == "gap":
        return kind, note_id, str(detail.get("missing_title") or "")
    if kind in ("contradiction", "outdated"):
        return kind, note_id, str(detail.get("pair_key") or "")
    if kind == "expired":
        return kind, note_id, str(detail.get("sentence_key") or "")
    return kind, note_id, ""


#: The language of the ``explanation`` sentences during one :func:`tend` (AP9) — a person reads
#: them in the report (Wissen bundle), an agent reads them through :func:`format_report`.
_language: ContextVar[str] = ContextVar("gardener_language", default="en")


def _say(german: str, english: str) -> str:
    """The sentence in the language of the running report."""
    return german if _language.get() == "de" else english


def _date(value: Any) -> str:
    """A date as the reader of the running report writes it."""
    return f"{value:%d.%m.%Y}" if _language.get() == "de" else f"{value:%Y-%m-%d}"


def _asked_explanation(gap: Any) -> str:
    """Why an open question is a finding — searched without a hit, or asked with a weak one."""
    searched = gap.kind == "search"
    last = as_utc(gap.last_seen)
    text = (
        _say(
            f"{gap.count}-mal gesucht, nichts gefunden",
            f"Searched {gap.count} times, nothing found",
        )
        if searched
        else _say(f"{gap.count}-mal gefragt", f"Asked {gap.count} times")
    )
    if last:
        text += _say(", zuletzt am ", ", last on ") + _date(last)
    return text + (
        _say(" — keine Notiz passte.", " — no note matched.")
        if searched
        else _say(
            " — der beste Abschnitt passte nur schwach. Fehlt hier eine Notiz?",
            " — the best section matched only weakly. Is a note missing here?",
        )
    )


def _stale_explanation(note: Document, now: datetime, rule: Stewardship | None = None) -> str:
    reviewed = as_utc(note.reviewed_at)
    if reviewed is None:
        text = _say("Noch nie bestätigt.", "Never confirmed.")
    else:
        days = (now - reviewed).days
        text = _say(
            f"Zuletzt bestätigt am {_date(reviewed)} — vor {days} Tagen.",
            f"Last confirmed on {_date(reviewed)} — {days} days ago.",
        )
    if rule is not None and rule.interval_source != "default":
        # An own deadline says why this note is due earlier (or later) than others.
        own = rule.interval_source == "note"
        where = _say("eigene", "own") if own else _say("vom Ordner", "from the folder")
        text += _say(
            f" Prüffrist {rule.interval_days} Tage ({where}).",
            f" Review period {rule.interval_days} days ({where}).",
        )
    if rule is not None and rule.steward:
        text += _say(" Zuständig: ", " Steward: ") + f"{steward_label(rule.steward)}."
    if note.origin == "agent":
        text += _say(" Von der KI geschrieben.", " Written by the AI.")
    return text


async def _dismissed(collection_id: uuid.UUID) -> set[tuple[str, str, str]]:
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(NoteFindingDismissal).where(
                        NoteFindingDismissal.collection_id == collection_id
                    )
                )
            )
            .scalars()
            .all()
        )
    return {(row.kind, str(row.note_id), row.other_key) for row in rows}


async def dismiss_finding(
    collection_name: str, kind: str, note_id: uuid.UUID | None, other_key: str = ""
) -> dict[str, Any]:
    """Dismiss a finding (ADR-042). Whoever may see the note may dismiss — like
    confirming, it is a statement about the finding, not a change to the content. An open question
    (`asked_unanswered`) hangs on no note; `other_key` is its ID (ADR-059)."""
    if kind not in DISMISSABLE_KINDS:
        raise ApiError(400, "FINDING_NOT_DISMISSABLE", f"Finding kind '{kind}' cannot be dismissed")
    collection = await get_collection_by_name(collection_name)
    if kind == "asked_unanswered":
        await dismiss_gap(collection.id, other_key)
        return {"kind": kind, "note_id": "", "other_key": other_key}
    if note_id is None:
        raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
    visible = {str(note.id) for note in await _visible_notes(collection.id)}
    if str(note_id) not in visible or (kind == "duplicate" and other_key not in visible):
        raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
    detail = {
        "duplicate": {"other_id": other_key},
        "contradiction": {"pair_key": other_key},
        "outdated": {"pair_key": other_key},
        "expired": {"sentence_key": other_key},
    }.get(kind, {"missing_title": other_key})
    _, first, second = dismissal_key(kind, str(note_id), detail)
    async with get_session_factory()() as session:
        session.add(
            NoteFindingDismissal(
                collection_id=collection.id,
                kind=kind,
                note_id=uuid.UUID(first),
                other_key=second,
                dismissed_by=current_end_user.get(),
            )
        )
        try:
            await session.commit()
        except IntegrityError:
            # Already dismissed — dismissing twice is no error, just a double click.
            await session.rollback()
    return {"kind": kind, "note_id": first, "other_key": second}


async def _disputes(notes: list[Document]) -> dict[str, list[Feedback]]:
    """False reports per note since its last confirmation (👎 on the source note, ADR-058).

    Whoever confirms has seen the report — after that it no longer counts. That is why the finding
    is
    not dismissible: It disappears by confirming or by an accepted proposal."""
    if not notes:
        return {}
    by_id = {note.id: note for note in notes}
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Feedback)
                    .where(Feedback.document_id.in_(list(by_id)), Feedback.rating < 0)
                    .order_by(Feedback.created_at.desc())
                )
            )
            .scalars()
            .all()
        )
    found: dict[str, list[Feedback]] = {}
    for row in rows:
        note = by_id.get(row.document_id) if row.document_id else None
        if note is None:
            continue
        reviewed = as_utc(note.reviewed_at)
        if reviewed is not None and (as_utc(row.created_at) or reviewed) <= reviewed:
            continue
        found.setdefault(str(note.id), []).append(row)
    return found


async def _signal_findings(
    collection_id: uuid.UUID,
    notes: list[Document],
    now: datetime,
    rules: dict[uuid.UUID, Stewardship],
) -> tuple[list[Finding], list[Finding], list[Finding]]:
    """The three findings from usage (Knowledge expansion M3c, ADR-059)."""
    settings = get_settings_service()
    days = settings.get_int("knowledge_signal_days", 90)
    hot_min = max(1, settings.get_int("gardener_hot_citations", 10))
    counts = await citation_counts([note.id for note in notes])
    hot = [
        Finding(
            kind="hot_unreviewed",
            note_id=str(note.id),
            title=note.title,
            detail={
                "citations": counts[str(note.id)],
                "days": days,
                "reviewed_at": note.reviewed_at.isoformat() if note.reviewed_at else None,
            },
            explanation=(
                _say(
                    f"{counts[str(note.id)]}-mal Beleg einer Antwort in {days} Tagen — ",
                    f"Cited {counts[str(note.id)]} times as evidence in {days} days — ",
                )
                + _stale_explanation(note, now, rules[note.id])
            ),
        )
        for note in notes
        if counts.get(str(note.id), 0) >= hot_min
        and is_stale(note.reviewed_at, now, rules[note.id].interval_days)
    ]
    disputes = await _disputes(notes)
    titles = {str(note.id): note.title for note in notes}
    disputed = []
    for note_id, rows in disputes.items():
        comments = [row.comment for row in rows if row.comment][:DISPUTE_COMMENTS]
        last = as_utc(rows[0].created_at)
        text = _say(
            f"{len(rows)}-mal als falsch gemeldet", f"Reported as wrong {len(rows)} times"
        ) + (_say(", zuletzt am ", ", last on ") + _date(last) if last else "")
        if comments:
            text += ": " + " · ".join(_say(f"„{c}“", f"“{c}”") for c in comments)
        disputed.append(
            Finding(
                kind="disputed",
                note_id=note_id,
                title=titles[note_id],
                detail={"count": len(rows), "comments": comments},
                explanation=text
                + _say(
                    ". Prüfen und bestätigen, oder den Vorschlag übernehmen.",
                    ". Check and confirm, or accept the proposal.",
                ),
            )
        )
    asked = [
        Finding(
            kind="asked_unanswered",
            note_id="",
            title=display_question(gap.question),
            detail={
                "gap_id": str(gap.id),
                "count": gap.count,
                "source": gap.kind,
                "best_score": round(gap.best_score, 3) if gap.best_score is not None else None,
            },
            explanation=_asked_explanation(gap),
        )
        for gap in await open_gaps(collection_id)
    ]
    return hot, disputed, asked


def _section_label(title: str, heading: str) -> str:
    """The section without the title before it — “Stundensätze › Geselle” is, at the note
    “Stundensätze”,
    only “Geselle”, and a section that carries only the main heading needs
    no statement at all (otherwise “„Entsorgung“ (Entsorgung)” would stand there)."""
    if heading == title:
        return ""
    prefix = f"{title} › "
    return heading[len(prefix) :] if heading.startswith(prefix) else heading


def _verdict_finding(found: VerdictFinding) -> Finding:
    """A verdict of the model as a finding — with counterpart, sections and reasoning."""
    section = _section_label(found.other.title, found.other.heading)
    other = _say(f"„{found.other.title}“", f"“{found.other.title}”") + (
        f" ({section})" if section else ""
    )
    reason = found.check.reason.strip()
    checked = as_utc(found.check.checked_at)
    if found.kind == "outdated":
        text = _say(
            f"Vermutlich veraltet — {other} sagt es anders",
            f"Probably outdated — {other} says otherwise",
        )
    else:
        text = _say(f"Widerspricht {other}", f"Contradicts {other}")
    if reason:
        text += f": {reason}"
    return Finding(
        kind=found.kind,
        note_id=str(found.note.note_id),
        title=found.note.title,
        detail={
            "other_id": str(found.other.note_id),
            "other_title": found.other.title,
            "heading": found.note.heading,
            "other_heading": found.other.heading,
            "subject": found.check.subject,
            "reason": reason,
            "confidence": found.check.confidence,
            "model": found.check.model,
            "checked_at": checked.isoformat() if checked else None,
            "pair_key": found.check.pair_key,
            "values": [{"kind": c.kind, "a": c.a, "b": c.b} for c in found.conflicts],
        },
        explanation=text,
    )


def _expired_findings(notes: list[Document]) -> list[Finding]:
    """Expired deadlines in the text — deterministic, without a model (M7, ADR-062)."""
    found: list[Finding] = []
    now = today()
    for note in notes:
        for deadline in expired_deadlines(note.body_md or "", now):
            found.append(
                Finding(
                    kind="expired",
                    note_id=str(note.id),
                    title=note.title,
                    detail={
                        "sentence": deadline.sentence,
                        "match": deadline.match,
                        "ended": deadline.ended.isoformat(),
                        "sentence_key": deadline_key(deadline.sentence),
                    },
                    explanation=_say(
                        f"„{deadline.sentence}“ — die Frist endete am {_date(deadline.ended)}. "
                        "Noch gültig?",
                        f"“{deadline.sentence}” — the deadline ended on {_date(deadline.ended)}. "
                        "Still valid?",
                    ),
                )
            )
    return found


async def tend(
    collection_name: str,
    stale_days: int = 90,
    kind: str | None = None,
    language: str | None = None,
) -> dict[str, Any]:
    """Do a maintenance run: collect findings, change nothing.

    ``language`` is the language of the ``explanation`` sentences (AP9): by default the person's
    (German or English — the report is shown to a person), ``"en"`` for an agent (the gardening
    tool), whose input is English like every model-facing text."""
    chosen = language or ("de" if is_german() else "en")
    token = _language.set("de" if chosen == "de" else "en")
    try:
        return await _tend(collection_name, stale_days, kind)
    finally:
        _language.reset(token)


async def _tend(collection_name: str, stale_days: int, kind: str | None) -> dict[str, Any]:
    """The run itself (see :func:`tend`).

    The return value is a report, not an editing order — the numbers on top, the individual findings
    below, each with its reasoning. Whoever wants to make a proposal from it writes a
    draft via the normal path."""
    collection = await get_collection_by_name(collection_name)
    notes = await _visible_notes(collection.id)
    now = datetime.now(UTC)
    # `stale_days` is the deadline of notes without their own; whoever carries their own or inherits
    # from
    # the folder is overdue by theirs (M5, ADR-061).
    policies = await folder_policies(collection.id)
    rules = {note.id: resolve(note, policies, stale_days) for note in notes}

    stale = [
        Finding(
            kind="stale",
            note_id=str(note.id),
            title=note.title,
            detail={
                "reviewed_at": note.reviewed_at.isoformat() if note.reviewed_at else None,
                "origin": note.origin,
                "review_interval_days": rules[note.id].interval_days,
                "steward": rules[note.id].steward,
            },
            explanation=_stale_explanation(note, now, rules[note.id]),
        )
        for note in notes
        if is_stale(note.reviewed_at, now, rules[note.id].interval_days)
    ]
    gaps, orphans = await _link_findings(collection.id, notes)
    duplicates = _duplicate_findings(notes)
    drafts = await _visible_draft_count(collection.id)
    hot, disputed, asked = await _signal_findings(collection.id, notes, now, rules)
    # The content gardener (M7, ADR-062): candidates deterministic, verdicts on the content.
    contradiction_scan = await scan(collection, notes)
    judged, contradiction_open = verdict_findings(
        contradiction_scan, await checks_by_key(collection.id)
    )
    contradicting = [_verdict_finding(f) for f in judged if f.kind == "contradiction"]
    outdated = [_verdict_finding(f) for f in judged if f.kind == "outdated"]
    expired = _expired_findings(notes)
    # Often used and unconfirmed is the same note as “not confirmed”, only more urgent — it
    # appears once in the report, under the more urgent finding.
    hot_ids = {finding.note_id for finding in hot}
    stale = [finding for finding in stale if finding.note_id not in hot_ids]

    # What a person has dismissed no longer appears in the report — it is counted anyway, so that
    # nobody wonders why the number drops.
    dismissed = await _dismissed(collection.id)

    def keep(found: list[Finding]) -> list[Finding]:
        return [f for f in found if dismissal_key(f.kind, f.note_id, f.detail) not in dismissed]

    # The share of connected notes counts **before** dismissing:
    # “may stand alone” removes a finding from the report but does not connect the note.
    linked = len(notes) - len(orphans)
    linked_pct = round(100 * linked / len(notes)) if notes else 0
    dismissable = (gaps, orphans, duplicates, contradicting, outdated, expired)
    before = sum(len(found) for found in dismissable)
    gaps, orphans, duplicates, contradicting, outdated, expired = (keep(f) for f in dismissable)
    dismissed_count = before - sum(
        len(found) for found in (gaps, orphans, duplicates, contradicting, outdated, expired)
    )

    findings = [
        *disputed,
        *contradicting,
        *outdated,
        *hot,
        *asked,
        *expired,
        *stale,
        *gaps,
        *orphans,
        *duplicates,
    ]
    if kind:
        findings = [f for f in findings if f.kind == kind]
    return {
        "collection": collection_name,
        "checked_notes": len(notes),
        "stale_days": stale_days,
        # Stated, not concealed: If the duplicate check was capped, the report is
        # incomplete — and that must be visible.
        "duplicate_scan_truncated": len(notes) > DUPLICATE_SCAN_LIMIT,
        "contradiction_scan_truncated": contradiction_scan.truncated,
        "counts": {
            "stale": len(stale),
            "gap": len(gaps),
            "orphan": len(orphans),
            "duplicate": len(duplicates),
            # Signals from usage (M3, ADR-059).
            "hot_unreviewed": len(hot),
            "disputed": len(disputed),
            "asked_unanswered": len(asked),
            # The content gardener (M7, ADR-062). `contradiction_open` is no finding but
            # the number of pairs on which no model has judged yet.
            "contradiction": len(contradicting),
            "outdated": len(outdated),
            "expired": len(expired),
            "contradiction_open": contradiction_open,
            # No finding, but the same question “where does a person need to go?” — a start page
            # shows
            # it together with the findings, without a second query (ADR-044).
            "drafts": drafts,
            # No finding but the state: how many visible notes are connected to at least one
            # other, and what share that is.
            "linked": linked,
            "linked_pct": linked_pct,
        },
        "dismissed": dismissed_count,
        # `other_key` flat on the finding: the second half of its dismiss key — a UI
        # passes it on to `dismiss` that way, without having to reach into `detail`. Likewise
        # `other_id`,
        # the other note of a pair (duplicate, contradiction): Row tokens of a table resolve
        # only flat fields — `${row.detail.other_id}` would arrive literally in the address.
        "findings": [
            {
                **asdict(f),
                "other_key": (
                    str(f.detail.get("other_id") or "")
                    if f.kind == "duplicate"
                    else dismissal_key(f.kind, f.note_id, f.detail)[2]
                ),
                "other_id": str(f.detail.get("other_id") or ""),
            }
            for f in findings
        ],
    }


def format_report(report: dict[str, Any]) -> str:
    """The report as readable text — the input of an agent, so English like every model-facing
    text (AP9); the agent writes for its person in their language. Empty explicitly means
    “nothing to do”, not “did not run”."""
    counts = report["counts"]
    lines = [
        f"Maintenance report for '{report['collection']}' — {report['checked_notes']} notes "
        "checked.",
        "",
        f"- {counts['stale']} not confirmed for more than {report['stale_days']} days",
        f"- {counts['gap']} named gaps (link without target)",
        f"- {counts['orphan']} orphaned notes (without any connection)",
        f"- {counts['duplicate']} possible duplicates",
        f"- {counts.get('disputed', 0)} reported as wrong",
        f"- {counts.get('hot_unreviewed', 0)} often cited as evidence, but not confirmed",
        f"- {counts.get('asked_unanswered', 0)} questions without a matching note",
        f"- {counts.get('contradiction', 0)} contradictions between notes",
        f"- {counts.get('outdated', 0)} probably outdated statements",
        f"- {counts.get('expired', 0)} expired deadlines in the text",
    ]
    if counts.get("contradiction_open"):
        lines.append(
            f"- Note: {counts['contradiction_open']} section pairs have not been checked for "
            "contradictions yet."
        )
    if report["duplicate_scan_truncated"]:
        lines.append(f"- Note: duplicates checked only for the first {DUPLICATE_SCAN_LIMIT} notes.")
    if not report["findings"]:
        lines += ["", "Nothing to do."]
        return "\n".join(lines)

    by_kind: dict[str, list[dict[str, Any]]] = {}
    for finding in report["findings"]:
        by_kind.setdefault(finding["kind"], []).append(finding)
    labels = {
        "disputed": "Reported as wrong",
        "contradiction": "Contradictions",
        "outdated": "Probably outdated",
        "expired": "Expired deadlines",
        "hot_unreviewed": "Often used, not confirmed",
        "asked_unanswered": "Asked, without a matching note",
        "stale": "Not confirmed",
        "gap": "Gaps",
        "orphan": "Orphaned",
        "duplicate": "Possible duplicates",
    }
    for kind, label in labels.items():
        items = by_kind.get(kind) or []
        if not items:
            continue
        lines += ["", f"## {label}"]
        for finding in items:
            detail = finding["detail"]
            if kind == "gap":
                lines.append(f"- {finding['title']} → [[{detail['missing_title']}]] missing")
            elif kind == "duplicate":
                lines.append(f"- {finding['title']} ≈ {detail['other_title']} ({detail['reason']})")
            elif kind == "stale":
                since = detail["reviewed_at"] or "never"
                lines.append(f"- {finding['title']} (last confirmed: {since})")
            elif kind in (
                "disputed",
                "hot_unreviewed",
                "asked_unanswered",
                "contradiction",
                "outdated",
                "expired",
            ):
                lines.append(f"- {finding['title']} — {finding['explanation']}")
            else:
                lines.append(f"- {finding['title']}")
    return "\n".join(lines)
