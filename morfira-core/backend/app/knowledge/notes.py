"""Authored notes as first-class documents + [[wikilink]] graph (W1 — Wissensgraph).

A note is a ``Document`` with editable markdown in ``body_md``, chunked + embedded like any document
(so it is retrievable through the normal pipeline). ``[[Title]]`` / ``[[Title|alias]]`` links are
parsed on save into ``document_links`` (resolved within the collection by title; unresolved =
dangling, resolved automatically when the target note appears). Backlinks = reverse edges.

A note is keyed by title within its collection (``uri = note://<slug>``): saving the same title
updates it; a new title creates a new note."""

import hashlib
import logging
import re
import uuid
from collections.abc import Callable, Mapping
from datetime import UTC, date, datetime, timedelta
from typing import Any, cast

import yaml
from sqlalchemy import delete, func, or_, select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import (
    Collection,
    ConfigVersion,
    Document,
    DocumentLink,
    NoteAlias,
    NoteAttachment,
    NoteProposal,
)
from app.db.settings_service import get_settings_service
from app.db.versioning import get_snapshot, list_versions, purge_snapshots, write_snapshot
from app.knowledge.acl import (
    AclScope,
    current_end_user,
    current_principal,
    enforces,
    has_token,
    scope_allows,
    user_token,
)
from app.knowledge.chunker import chunk_markdown, heading_label, heading_titles
from app.knowledge.embedder_identity import collection_fingerprint, reusable_positions
from app.knowledge.embeddings import get_embedding_service
from app.knowledge.retriever import as_utc, get_collection_by_name, property_matches, retrieve
from app.knowledge.rules import ChunkDraft, RuleContext, apply_rules, load_active_rules
from app.knowledge.stewardship import (
    default_review_days,
    due_at,
    folder_policies,
    resolve,
    stewardship_fields,
)
from app.knowledge.vector_store import get_vector_store, plan_chunk_sync

logger = logging.getLogger(__name__)

#: `[[Titel]]` — a link to a note. The leading `!` is excluded:
#: `![[bild.png]]`
#: embeds an **attachment** and is no link (K8). Without this distinction every image became
#: a link to a note named “bild.png” — the graph got a ghost node and
#: the gardener reported a “named gap” for every illustrated note.
#: `[[Ziel]]` / `[[Ziel|Anzeigetext]]` — group 1 is the target, group 2 the display part including
#: the pipe. The display part is **captured** because `rewrite_wikilinks_map` has to pass it on
#: unchanged: The text someone wrote belongs to them, not to the renamer.
_WIKILINK = re.compile(r"(?<!!)\[\[([^\]|]+)(\|[^\]]*)?\]\]")

#: `![[dateiname]]` — the embedding of an attachment (K8), with optional display text after `|`.
_EMBED = re.compile(r"!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]")

#: Fenced blocks and inline code spans. A `[[Titel]]` in there is an *example* of the syntax, not a
#: link — the same distinction the section splitter makes for `#` inside a code block.
_CODE = re.compile(r"(?s)(```.*?```|~~~.*?~~~|`[^`\n]*`)")

#: `document_links.to_title` is varchar(255). A longer "title" is never a real one — it is the
#: parser having run past a stray `[[` and swallowed prose. Dropping it keeps a malformed document
#: from failing the whole save.
_MAX_LINK_TITLE = 255

#: A tag in the text, as Obsidian reads it (Core ADR-076): ``#`` at the start of a line or after
#: whitespace, followed by letters, digits, ``_``, ``-`` and ``/`` (``#projekt/kunde`` is
#: nested). What comes before is the actual rule: After ``/`` (``https://…/#anker``), ``(``
#: (``[Text](#anker)``), ``[`` (``[[#Kapitel]]``), ``&`` (``&#38;``) or ``\`` (``\#kein``) it is
#: none, and a heading (``# Titel``) has a space after the ``#``.
_INLINE_TAG = re.compile(r"(?<!\S)#([\w/-]+)")

#: A color value (``#fff``, ``#1C2541``, ``#e5e7ebcc``) is no tag, although Obsidian reads it as
#: one.
#: Spike V4: In 899 Markdown files 9 of 21 hits were
#: color values — the largest group of false alarms. A tag of exactly 3, 6 or 8
#: hex characters, on the other hand, is hardly ever meant.
_HEX_COLOR = re.compile(r"(?i)(?:[0-9a-f]{3}){1,2}|[0-9a-f]{8}")


def split_code_segments(text: str) -> list[tuple[bool, str]]:
    """Split text into ``(is_code, segment)`` parts, order preserved and lossless.

    Wikilink parsing *and* rewriting both go through this, so a rename can never touch a syntax
    example and a syntax example can never become a link."""
    return [
        (bool(index % 2), part) for index, part in enumerate(_CODE.split(text or "")) if part != ""
    ]


#: What a note is visible to when an end user creates it.
VISIBILITIES = ("shared", "private")


def acl_for_visibility(visibility: str, owner: str | None) -> list[str] | None:
    """ACL for a newly authored note. ``shared`` = no ACL (everyone in the collection); ``private``
    = the owner's own token, which the normal ACL check already enforces (ADR-018). A private note
    without a known owner is refused rather than silently made public."""
    if visibility not in VISIBILITIES:
        raise ApiError(400, "INVALID_VISIBILITY", f"visibility must be one of {list(VISIBILITIES)}")
    if visibility == "shared":
        return None
    if not owner:
        raise ApiError(400, "IDENTITY_REQUIRED", "A private note requires an identified end user")
    return [user_token(owner)]


def may_write(acl: list[str] | None, owner: str | None, scope: AclScope, actor: str | None) -> bool:
    """Write permission for one note.

    Readable-means-writable for *shared* knowledge (the wiki model this system is built around);
    a note restricted to a person stays theirs. Admin/system context passes either way. Finer
    per-role rules are a later stage — deliberately not invented here."""
    if not scope_allows(scope, acl):
        return False  # cannot even see it
    if not enforces(scope):
        return True  # admin / system
    if owner and acl:  # personal note → only its owner
        return actor == owner
    return True


def visibility_of(acl: list[str] | None) -> str:
    """The visibility as the API names it — the same derivation as in the list."""
    return "private" if acl else "shared"


def may_change_visibility(owner: str | None, scope: AclScope, actor: str | None) -> bool:
    """Who may decide who sees a note?

    Only its author. With shared knowledge everyone who may read may write (wiki model) — but
    whoever
    could change the visibility could pull the team's knowledge into their private storage,
    and it would be gone for everyone else. A note without an author (import, agent) has nobody
    who could decide that. Administration and system pass — they are the gatekeeper, not its
    subject (as with ``may_approve``)."""
    if not enforces(scope):
        return True
    return owner is not None and actor == owner


def may_approve() -> bool:
    """May the caller approve a draft? (ADR-025)

    Approving is the place where a model text becomes knowledge — that is a role, not a
    write permission. The group from `notes_approve_group` is checked against the groups of the
    end user (`X-End-User-Groups`, ADR-018). An empty setting explicitly means: no
    gatekeeper, everyone with write permission approves. Admin and system context (unrestricted
    principal) always pass — administration is the gatekeeper, not its subject."""
    gruppe = get_settings_service().get_str("notes_approve_group", "admin").strip()
    if not gruppe:
        return True
    return has_token(current_principal.get(), gruppe)


def slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.strip().lower()).strip("-")
    return slug or "note"


#: Entity type under which note snapshots live in the shared version store. Notes reuse the
#: existing config-versioning seam (setups/agents/skills) instead of growing their own table —
#: same restore semantics, no schema change.
NOTE_ENTITY = "note"


def note_snapshot(document: Document) -> dict[str, Any]:
    """What a note version preserves. Everything a human authored — not the derived artefacts
    (chunks, links, embeddings), which are rebuilt from the text on restore."""
    return {
        "title": document.title,
        "body_md": document.body_md or "",
        "folder": document.folder,
        "tags": document.tags or [],
    }


async def _snapshot_note(session: Any, document: Document) -> int:
    """Record the state as it is *now*, before/after a save, attributed to the acting person."""
    return await write_snapshot(
        session,
        NOTE_ENTITY,
        document.id,
        note_snapshot(document),
        created_by=current_end_user.get(),
    )


async def current_version(document_id: uuid.UUID) -> int:
    """Highest recorded version of a note; 0 while it has no history yet."""
    async with get_session_factory()() as session:
        highest = (
            await session.execute(
                select(func.max(ConfigVersion.version)).where(
                    ConfigVersion.entity_type == NOTE_ENTITY,
                    ConfigVersion.entity_id == document_id,
                )
            )
        ).scalar()
    return int(highest or 0)


def rewrite_wikilinks_map(body: str, renames: Mapping[str, str]) -> str:
    """Several renames in **one** pass through the text.

    The reason for the map instead of one call per rename is the import of a foreign
    data set: There hundreds of titles can change at once. One pass per rename would be
    quadratic — with 5,000 notes and 5,000 renames 25 million regex runs over the
    whole text. Here it is one, independent of the size of the map.

    Pure and deliberately conservative: only whole link targets are replaced, never a substring of
    prose or of a longer title — ``[[Projekt]]`` must not be touched when ``[[Projektplan]]`` is
    renamed. Aliases survive: ``[[Alt|siehe hier]]`` becomes ``[[Neu|siehe hier]]``.

    Code is left alone, symmetrically to `parse_wikilinks`: what never became a link must not be
    rewritten when a note is renamed. Otherwise a rename would silently edit a syntax example.

    Obsidian's path form is carried along and **resolved** in the process: ``[[Alt/Titel]]`` becomes
    ``[[Neu]]``. The prefix was a hint at a folder, and after a rename it may
    no longer be right — the unique title is the more reliable statement.

    The **anchor stays** (``[[Alt#Kapitel]]`` → ``[[Neu#Kapitel]]``): It points into the note,
    and a rename does not move a heading. Before, such a link was not captured at all
    — the note moved, the jump to the chapter stayed on the old title.

    Matching mirrors link *resolution* (`_update_links`), which compares titles exactly."""
    if not body or not renames:
        return body

    def replace(base: str, anchor: str, alias: str) -> str | None:
        new_title = renames.get(link_title(base))
        return None if new_title is None else f"[[{new_title}{anchor}{alias}]]"

    return rewrite_wikilink_targets(body, replace)


def rewrite_wikilink_targets(body: str, rewrite: Callable[[str, str, str], str | None]) -> str:
    """Present every ``[[link]]`` outside code to a function that may replace it.

    ``rewrite(ziel, anker, anzeige)`` receives the target without anchor (``Ordner/Titel``), the
    anchor
    with ``#`` (or empty) and the display part with ``|`` (or empty) and returns the
    **complete** replacement — or ``None``, in which case the link stays character for character
    as it was.

    The one place where links are rewritten: A rename
    (`rewrite_wikilinks_map`) decides via a table, the vault import per source (the same
    line ``[[Notizen]]`` means two notes in two folders). Embeddings ``![[…]]`` are no
    links and stay untouched."""
    if not body:
        return body

    def replace(match: re.Match[str]) -> str:
        base, anchor = split_anchor(match.group(1))
        result = rewrite(base, anchor, match.group(2) or "")
        return match.group(0) if result is None else result

    return "".join(
        segment if is_code else _WIKILINK.sub(replace, segment)
        for is_code, segment in split_code_segments(body)
    )


def rewrite_wikilinks(body: str, old_title: str, new_title: str) -> str:
    """Point every ``[[old_title]]`` in this text at ``new_title``, keeping any display alias.

    The single case of renaming — rules and reasoning are in `rewrite_wikilinks_map`."""
    if not body or old_title == new_title:
        return body
    return rewrite_wikilinks_map(body, {old_title: new_title})


def split_anchor(target: str) -> tuple[str, str]:
    """Split a link target into note and anchor: ``Titel#Kapitel`` → ``("Titel", "#Kapitel")``.

    Obsidian knows two anchors: ``#Überschrift`` and ``#^block-id``. Both point **into** a note,
    so they do not name its title. That it is allowed to cut at the first ``#`` is no
    assumption: Obsidian forbids ``#`` (like ``^``, ``[``, ``]``, ``|``) in the file name, precisely
    because
    the character is reserved in the link syntax. A title cannot contain it at all."""
    head, hash_sign, rest = (target or "").partition("#")
    return head, (hash_sign + rest)


def link_title(target: str) -> str:
    """The title a link means — without Obsidian's path prefix and without anchor (K12).

    Obsidian writes ``[[Ordner/Titel]]`` as soon as a title is ambiguous in the vault. Here the
    title is **unique** per collection (``note://<slug>``), so the prefix is a hint and no
    identity: A link from a foreign vault should arrive, and it should still
    arrive when the note later moves to another folder.

    The ending is dropped too (``[[Ordner/Titel.md]]``) — in the vault the file name is the title.

    And the anchor is dropped (``[[Titel#Kapitel]]``): Without that, a link to a note
    named ``Titel#Kapitel`` arose, which exists nowhere — every jump to a heading was after the
    import a dead link. ``[[#Kapitel]]`` (jump within the same note) yields the
    empty title here and is discarded by `parse_wikilinks`, which is exactly right: That is no
    edge between two notes."""
    tail = split_anchor(target or "")[0].rsplit("/", 1)[-1].strip()
    return tail[:-3].strip() if tail.lower().endswith(".md") else tail


def parse_wikilinks(body: str | None) -> list[str]:
    """Distinct target titles referenced via [[Title]] / [[Title|alias]], order preserved.

    Obsidian's path form ``[[Ordner/Titel]]`` is reduced to the title (`link_title`) — the
    edge hangs on the title, so that a link does not lose a moved note.

    Code is skipped: a note *about* the syntax must not become a note *using* it. Found the hard
    way — a document explaining `` `[[Titel]]` `` produced links whose "title" was the prose between
    a stray opening bracket and the next closing one, 1.500 characters long, and the save died on
    the column limit."""
    seen: set[str] = set()
    targets: list[str] = []
    for is_code, segment in split_code_segments(body or ""):
        if is_code:
            continue
        for match in _WIKILINK.finditer(segment):
            title = link_title(match.group(1))
            if title and len(title) <= _MAX_LINK_TITLE and title.lower() not in seen:
                seen.add(title.lower())
                targets.append(title)
    return targets


def parse_embeds(body: str | None) -> list[str]:
    """Embedded attachments (``![[dateiname]]``) in order, without duplicates.

    Counterpart to `parse_wikilinks` — the same brackets, a different meaning: The link points to a
    note, the embedding to a file on **this** note. Code is skipped for the same reason:
    A note *about* the syntax embeds nothing."""
    seen: set[str] = set()
    names: list[str] = []
    for is_code, segment in split_code_segments(body or ""):
        if is_code:
            continue
        for match in _EMBED.finditer(segment):
            name = match.group(1).strip()
            if name and name.lower() not in seen:
                seen.add(name.lower())
                names.append(name)
    return names


def parse_frontmatter(body: str | None) -> tuple[dict[str, Any], str]:
    """Split a leading YAML frontmatter block (--- ... ---) from the body. Returns (meta, content);
    on malformed/no frontmatter, meta is empty and content is the original body."""
    text = body or ""
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", text, re.DOTALL)
    if not match:
        return {}, text
    try:
        meta = yaml.safe_load(match.group(1))
    except yaml.YAMLError:
        return {}, text
    return (meta if isinstance(meta, dict) else {}), match.group(2)


#: Frontmatter keys that do **not** become properties. `tags` has had a column of its own since W5
#: — two truths about the same statement are worse than an incomplete one.
#:
#: `title` is deliberately **not** here, although the vault import now takes it over as the note
#: title. The contradiction one would fear does not arise from that: After the
#: import, title and property are equal. What remains is the one case in which they diverge —
#: a title collision that leads to ``Notizen (Privat)`` —, and there the property is the
#: only place that still says what the note was called in the origin vault.
#:
#: The decisive factor was the other path: In the editor `title:` is simply a statement like any
#: other
#: (see `test_frontmatter_title_is_data_not_a_rename`). Discarding it to avoid a duplication
#: in the import path would mean deleting data so that the display looks tidier.
RESERVED_FRONTMATTER = frozenset({"tags"})


def properties_from(meta: dict[str, Any]) -> dict[str, Any]:
    """Typed properties from the frontmatter (K11) — everything except the reserved keys.

    The values keep their YAML type: `frist: 2027-03-01` stays a date, `offen: true` a
    boolean. Date and time values are, however, normalized to ISO strings, because
    JSON knows no dates — otherwise only saving would fail, and at a place
    that has nothing to do with frontmatter.

    Title and folder are **data, not control** here: Whoever writes `title:` into the frontmatter
    does not rename a note with it — the API exists for that. A frontmatter field that secretly
    changes the
    identity of a note would be the most unpleasant kind of surprise."""
    out: dict[str, Any] = {}
    for key, value in (meta or {}).items():
        name = str(key).strip()
        if not name or name in RESERVED_FRONTMATTER:
            continue
        out[name] = _jsonable(value)
    return out


def _jsonable(value: Any) -> Any:
    """Turn YAML values into something JSONB holds — without collapsing types."""
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, list):
        return [_jsonable(item) for item in value]
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def parse_property_filters(raw: list[str] | None) -> dict[str, str]:
    """`["status=offen", "bereich=personal"]` → filter dict.

    Separate from the caller, because an incomplete statement (`status=`) would otherwise silently
    become a filter
    on the empty value — instead of no filter."""
    out: dict[str, str] = {}
    for item in raw or []:
        key, _, value = str(item).partition("=")
        key, value = key.strip(), value.strip()
        if key and value:
            out[key] = value
    return out


def _tags_from(meta: dict[str, Any]) -> list[str]:
    raw = meta.get("tags")
    if isinstance(raw, list):
        return [str(tag).strip() for tag in raw if str(tag).strip()]
    if isinstance(raw, str):
        return [tag.strip() for tag in raw.split(",") if tag.strip()]
    return []


def _names_from(raw: Any) -> list[str]:
    """A frontmatter statement as a list of names: list, or text with commas."""
    items = raw if isinstance(raw, list) else str(raw).split(",") if raw is not None else []
    return [str(item).strip() for item in items if item is not None and str(item).strip()]


def inline_tags(content: str | None) -> list[str]:
    """The tags in the text (``#projekt``) in order, without duplicates — Core ADR-076.

    Code does not count, for the same reason as with `parse_wikilinks`: An example of the syntax is
    no use. Pure numbers (``#1``, ``#2026``) are no tags, as in Obsidian —
    otherwise every enumeration “item #3” would become one. Color values neither (`_HEX_COLOR`)."""
    seen: set[str] = set()
    out: list[str] = []
    for is_code, segment in split_code_segments(content or ""):
        if is_code:
            continue
        for match in _INLINE_TAG.finditer(segment):
            tag = match.group(1).strip("/")
            wordy = any(c.isalpha() or c == "_" for c in tag)
            if not wordy or len(tag) > _MAX_LINK_TITLE or _HEX_COLOR.fullmatch(tag):
                continue
            if tag.casefold() not in seen:
                seen.add(tag.casefold())
                out.append(tag)
    return out


def note_tags(body_md: str | None) -> list[str]:
    """All tags of a note: ``tags:`` from the frontmatter, then those from the text.

    **System-wide, not only on import** (Core ADR-076): Whoever writes
    ``#idee`` after the move expects the same as before in Obsidian. Upper and lower case are one
    tag; the spelling that comes first stays. The ``#`` in the text stays —
    the column is derived, the text is the truth."""
    meta, content = parse_frontmatter(body_md)
    seen: set[str] = set()
    out: list[str] = []
    for raw in [*_tags_from(meta), *inline_tags(content)]:
        tag = raw.lstrip("#").strip()
        if tag and tag.casefold() not in seen:
            seen.add(tag.casefold())
            out.append(tag)
    return out


def note_aliases(body_md: str | None, title: str) -> list[str]:
    """The aliases of a note from ``aliases:`` (or ``alias:``) in the frontmatter — Core ADR-076.

    An alias equal to the note's own title is dropped: It would only be a second row for
    the same hit. An overlong one is dropped for the same reason as an overlong link."""
    meta = parse_frontmatter(body_md)[0]
    raw = meta.get("aliases", meta.get("alias"))
    out: list[str] = []
    for alias in _names_from(raw):
        if alias != title and len(alias) <= _MAX_LINK_TITLE and alias not in out:
            out.append(alias)
    return out


async def _embed_and_store(
    collection: Collection, document_id: uuid.UUID, body_md: str, is_new: bool
) -> int:
    """Chunk a note and embed **only what actually changed** (K7a).

    A save used to drop every chunk and re-embed the whole note. Editing typically touches one or
    two chunks out of dozens, so that made continuous saving in an editor unaffordable (measured:
    2.294 vs. 28 embeddings over 25 saves). Unchanged text keeps its vector."""
    meta, content = parse_frontmatter(body_md)  # don't embed the YAML frontmatter itself
    # K7: cut along headings, not blindly by length. Each chunk carries where it came from, so a
    # citation can name the passage and a filter can work below note level.
    pieces = chunk_markdown(content, collection.chunk_size, collection.chunk_overlap)
    store = get_vector_store()

    if not pieces:
        await store.delete_document_chunks(document_id)
        return 0

    tags = note_tags(body_md)
    drafts = [
        ChunkDraft(
            content=piece,
            meta={
                # Empty list rather than absent: a retrieval filter can then treat "no heading"
                # uniformly instead of guessing what a missing key means.
                "heading_path": list(path),
                "heading": heading_label(path),
                **({"tags": tags} if tags else {}),
            },
        )
        for piece, path in pieces
    ]
    async with get_session_factory()() as session:
        rules = await load_active_rules(session)
    drafts = apply_rules(
        drafts, rules, RuleContext(filename=f"note://{document_id}", collection=collection.name)
    )

    existing = [] if is_new else await store.document_chunks_ordered(document_id)
    # Only a vector from the current embedder may be kept (ADR-022) — an unchanged text whose
    # vector came from another embedder is embedded again, or it would stay in the old space.
    # Nor may a chunk that has **no** vector: a failed save before ADR-046 left such rows behind,
    # and taking them for unchanged text would keep them out of retrieval for good.
    missing = await store.chunk_ids_without_vector(collection, document_id) if existing else set()
    reusable = reusable_positions(
        [space for _, _, space in existing], collection_fingerprint(collection)
    )
    plan = plan_chunk_sync(
        [content for _, content, _ in existing],
        [d.content for d in drafts],
        [ok and cid not in missing for ok, (cid, _, _) in zip(reusable, existing, strict=True)],
    )
    vectors = (
        await get_embedding_service().embed_texts(
            collection, [drafts[position].content for position in plan.embed]
        )
        if plan.embed
        else []
    )
    return await store.apply_chunk_sync(
        collection, document_id, drafts, plan, [cid for cid, _, _ in existing], vectors
    )


async def _link_target(session: Any, collection_id: uuid.UUID, name: str) -> uuid.UUID | None:
    """Which note ``[[name]]`` hits: the one with this title, otherwise the one with this alias.

    The title always wins (Core ADR-076): An alias is no identity, and a note that
    later comes into being under exactly this title attracts the links. Among several holders
    of the same alias a fixed order decides — live before deleted, then the title —
    so that the same data always yields the same graph."""
    by_title = (
        (
            await session.execute(
                select(Document.id).where(
                    Document.collection_id == collection_id, Document.title == name
                )
            )
        )
        .scalars()
        .first()
    )
    if by_title is not None:
        return cast(uuid.UUID, by_title)
    by_alias = (
        (
            await session.execute(
                select(NoteAlias.document_id)
                .join(Document, Document.id == NoteAlias.document_id)
                .where(NoteAlias.collection_id == collection_id, NoteAlias.alias == name)
                .order_by(Document.deleted_at.is_not(None), Document.title, Document.id)
            )
        )
        .scalars()
        .first()
    )
    return cast(uuid.UUID | None, by_alias)


async def _sync_aliases(
    session: Any, collection_id: uuid.UUID, document_id: uuid.UUID, title: str, body_md: str
) -> set[str]:
    """Bring the alias rows of a note up to the state of its text.

    All names whose resolution may have changed as a result come back — the new ones and
    the dropped ones. A dropped alias must **release** its links: Otherwise
    ``[[KS]]`` would keep pointing to a note that no longer goes by that name."""
    wanted = note_aliases(body_md, title)
    rows = (
        (await session.execute(select(NoteAlias).where(NoteAlias.document_id == document_id)))
        .scalars()
        .all()
    )
    have = {row.alias: row for row in rows}
    for alias, row in have.items():
        if alias not in wanted:
            await session.delete(row)
    for alias in wanted:
        if alias not in have:
            session.add(
                NoteAlias(collection_id=collection_id, document_id=document_id, alias=alias)
            )
    await session.flush()
    return set(wanted) | set(have)


async def _update_links(
    session: Any,
    collection_id: uuid.UUID,
    from_id: uuid.UUID,
    from_title: str,
    targets: list[str],
    names: set[str] | None = None,
) -> None:
    """Rebuild the edges of a note and update the links of others to it.

    ``names`` are the aliases whose resolution may have changed (`_sync_aliases`). Only links
    to the **current** title and to these names are resolved anew — a link to
    the old title after a rename stays until `_retarget_incoming_links` rewrites
    it; that needs exactly this edge to find the source."""
    await session.execute(delete(DocumentLink).where(DocumentLink.from_document_id == from_id))
    for title in targets:
        session.add(
            DocumentLink(
                collection_id=collection_id,
                from_document_id=from_id,
                to_document_id=await _link_target(session, collection_id, title),
                to_title=title,
            )
        )
    # Links of other notes that name this title or one of the names: Previously open ones
    # close, an edge via an alias moves to the title, a released alias
    # leaves its link open or hands it to the next holder.
    for name in {from_title, *(names or ())}:
        incoming = (
            (
                await session.execute(
                    select(DocumentLink).where(
                        DocumentLink.collection_id == collection_id,
                        DocumentLink.to_title == name,
                        DocumentLink.from_document_id != from_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        if not incoming:
            continue
        target = await _link_target(session, collection_id, name)
        for link in incoming:
            if link.to_document_id != target:
                link.to_document_id = target


def _assert_may_take_title(existing: Document) -> None:
    """Creating under a taken title: only reviving one's own (writable) note from the bin passes.

    The answer is 409 for every other case — also for a note the caller cannot see. That reveals
    that the *title* is taken, which the unique ``note://<slug>`` cannot hide anyway (the insert
    would fail); it never reveals content, owner or visibility."""
    in_bin = existing.deleted_at is not None
    if in_bin and may_write(
        existing.acl, existing.owner, current_principal.get(), current_end_user.get()
    ):
        return
    raise ApiError(
        409,
        "NOTE_TITLE_TAKEN",
        "A note with this title already exists in this collection — open and edit it, or choose "
        "another title",
    )


async def save_note(
    collection_name: str,
    title: str,
    body_md: str = "",
    acl: list[str] | None = None,
    owner: str | None = None,
    folder: str | None = None,
    *,
    create_only: bool = False,
    import_id: uuid.UUID | None = None,
    ai_assisted: bool = False,
) -> dict[str, Any]:
    """Upsert a note by its title (``note://<slug>``).

    ``create_only`` is the **end-user** path (``create_note``): It never takes over a note that
    already stands under this title — neither a foreign private one nor a shared one that the caller
    could re-label as their own. Before this guard, "create" with an existing title overwrote body,
    ACL and owner without any write check, and the version history then handed out the previous,
    private text (Projektanalyse 2026-09, critical finding 4). A note in the **bin** may still be
    revived by creating it again — but only by someone who may write it. Admin and vault import keep
    the plain upsert: they are the administration of the collection, not a participant in it.

    ``import_id`` marks a note as written by an end-user import run (ADR-077) — only on a **new**
    note: the import never takes over an existing one, and "undo" must hit exactly what it wrote."""
    title = title.strip()
    if not title:
        raise ApiError(400, "NOTE_TITLE_REQUIRED", "Note title is required")
    collection = await get_collection_by_name(collection_name)
    uri = f"note://{slugify(title)}"
    content_hash = hashlib.sha256((body_md or "").encode()).hexdigest()
    meta = parse_frontmatter(body_md)[0]
    tags, properties = note_tags(body_md), properties_from(meta)

    async with get_session_factory()() as session:
        existing = (
            await session.execute(
                select(Document).where(Document.collection_id == collection.id, Document.uri == uri)
            )
        ).scalar_one_or_none()
        if existing is not None and create_only:
            _assert_may_take_title(existing)
        if existing is not None:
            existing.title = title
            existing.body_md = body_md
            existing.tags = tags
            existing.properties = properties
            existing.content_hash = content_hash
            mark_changed(existing)
            existing.acl = acl
            if ai_assisted:  # set and stays (ADR-124) — never cleared by a save without it
                existing.ai_assisted = True
            if owner is not None:  # never clear an existing owner on a plain re-save
                existing.owner = owner
            if folder is not None:
                existing.folder = folder.strip("/ ") or None
            # Reusing the title of a trashed note revives it rather than colliding with the corpse.
            existing.deleted_at = None
            document_id, is_new = existing.id, False
        else:
            document = Document(
                collection_id=collection.id,
                title=title,
                uri=uri,
                body_md=body_md,
                tags=tags,
                properties=properties,
                content_hash=content_hash,
                status="pending",
                acl=acl,
                owner=owner,
                folder=(folder or "").strip("/ ") or None,
                import_id=import_id,
                ai_assisted=ai_assisted,
            )
            session.add(document)
            await session.flush()
            document_id, is_new = document.id, True
        target = existing if existing is not None else document
        await session.flush()
        await _snapshot_note(session, target)
        await session.commit()

    await _process_note(collection, document_id, title, body_md or "", is_new)
    return await get_note(document_id)


def mark_changed(document: Document) -> None:
    """The text of a note changed: it goes back into processing — unless it is a draft.

    A draft stays a draft until someone with the right approves it (ADR-125). Every write path sets
    the status through here; setting ``pending`` directly turned an agent's draft into a live note
    with the first keystroke of anyone who could edit it."""
    if document.status != "draft":
        document.status = "pending"


async def _process_note(
    collection: Collection,
    document_id: uuid.UUID,
    title: str,
    body_md: str,
    is_new: bool,
    previous: dict[str, Any] | None = None,
    *,
    approving: bool = False,
) -> None:
    """Chunk + embed the note and (re)build its links; mark it processed (live/retrievable).

    At the same time the **one** point where the optional mirror is written (K12): Every path that
    makes a note live comes by here — so no route can forget it. ``previous`` is
    the state before the change; without it the old file would stay behind after a rename.

    **Links come before embedding, and an embedding error does not abort saving**
    (ADR-046). The text is long since locked in at this point; if embedding failed,
    the request used to end earlier with a 500 — links, status and mirror stayed on the old
    state, and the client thought a saved note was lost. Now the error stands on the
    document (`status='failed'`, `error`), the response is the saved note, and
    ``reprocess_failed_notes`` catches up on the embedding."""
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None:
            raise RuntimeError(f"note document {document_id} vanished during processing")
        if document.status == "draft" and not approving:
            # The one gate (ADR-125): no links, no embedding, no mirror for a draft — whichever
            # path came by here. Only ``approve_note`` makes it live.
            return
        # Tags and aliases here and not at the write paths: Appending, proposals and
        # anchor renaming change the text without deriving anything themselves — every path comes by
        # here.
        document.tags = note_tags(body_md)
        names = await _sync_aliases(session, collection.id, document_id, title, body_md)
        await _update_links(
            session, collection.id, document_id, title, parse_wikilinks(body_md), names
        )
        await session.commit()

    error: str | None = None
    count = 0
    try:
        count = await _embed_and_store(collection, document_id, body_md, is_new)
    except Exception as exc:  # noqa: BLE001 — any error here leaves the text valid
        logger.exception("note %s: embedding failed, kept as failed", document_id)
        error = str(exc)[:500] or exc.__class__.__name__
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None:
            raise RuntimeError(f"note document {document_id} vanished during processing")
        document.status = "processed" if error is None else "failed"
        document.error = error
        if error is None:
            document.chunk_count = count
        await session.commit()

    # Lazy, because the mirror needs this module (title slug, path rules) — an import at
    # module level would be a cycle.
    from app.knowledge.mirror import mirror_note

    await mirror_note(await get_note(document_id), previous)


#: From when a `pending` counts as stuck. A running save takes seconds; whoever
#: stays on `pending` longer did not survive the process (crash, restart in the middle).
PENDING_STALE_AFTER = timedelta(minutes=10)


async def reprocess_failed_notes(limit: int = 20) -> int:
    """Catch up embedding for notes whose saving did not manage it (ADR-046, ADR-048).

    A save no longer fails on embedding, it leaves `status='failed'`. Without this
    catch-up such a note would stay invisible to questions until someone happens to change it again.
    The
    sync loop calls this on every tick; what keeps failing stays `failed` and is picked up
    again on the next tick. That includes a `pending` older than
    ``PENDING_STALE_AFTER``: If the process breaks off in the middle of ``_process_note``, the note
    stays there — on the instance three notes were stuck that way from the old error path. Only
    notes
    (`body_md` set) — ingested files have their own path via the source. Returns
    how many are processed now."""
    stale_before = datetime.now(UTC) - PENDING_STALE_AFTER
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(Document.id, Document.collection_id, Document.title, Document.body_md)
                .where(
                    or_(
                        Document.status == "failed",
                        (Document.status == "pending") & (Document.updated_at < stale_before),
                    ),
                    Document.body_md.is_not(None),
                    Document.deleted_at.is_(None),
                )
                .order_by(Document.updated_at)
                .limit(limit)
            )
        ).all()
        collections = {
            row.collection_id: await session.get(Collection, row.collection_id) for row in rows
        }
    repaired = 0
    for row in rows:
        collection = collections.get(row.collection_id)
        if collection is None:
            continue
        await _process_note(collection, row.id, row.title, row.body_md or "", is_new=False)
        async with get_session_factory()() as session:
            document = await session.get(Document, row.id)
            if document is not None and document.status == "processed":
                repaired += 1
    return repaired


async def create_draft_note(collection_name: str, title: str, body_md: str = "") -> dict[str, Any]:
    """Agent-authored note draft: stored with status='draft', NOT embedded/linked, so it is not
    retrievable until a human approves it (safe-by-default, like ACE playbooks / skill drafts)."""
    title = title.strip()
    if not title:
        raise ApiError(400, "NOTE_TITLE_REQUIRED", "Note title is required")
    collection = await get_collection_by_name(collection_name)
    uri = f"note://{slugify(title)}"
    content_hash = hashlib.sha256((body_md or "").encode()).hexdigest()
    meta = parse_frontmatter(body_md)[0]
    tags, properties = note_tags(body_md), properties_from(meta)
    async with get_session_factory()() as session:
        existing = (
            await session.execute(
                select(Document).where(Document.collection_id == collection.id, Document.uri == uri)
            )
        ).scalar_one_or_none()
        if existing is not None and (
            existing.status != "draft"
            or existing.deleted_at is not None
            or not may_write(
                existing.acl, existing.owner, current_principal.get(), current_end_user.get()
            )
        ):
            # A draft replaces a draft — never published knowledge, never a note in the bin, never
            # a note the caller may not write. Before, an agent (or a harvest) with a colliding
            # title turned a released, possibly private note into an unretrievable draft, without
            # a version to go back to.
            raise ApiError(
                409,
                "NOTE_TITLE_TAKEN",
                "A note with this title already exists — choose another title for the draft",
            )
        if existing is not None:
            existing.title = title
            existing.body_md = body_md
            existing.tags = tags
            existing.properties = properties
            existing.content_hash = content_hash
            existing.status = "draft"
            existing.origin = "agent"
            # An agent rewriting a note invalidates an earlier human confirmation: what was
            # confirmed is no longer what stands there.
            existing.reviewed_at = None
            existing.reviewed_by = None
            document_id = existing.id
        else:
            document = Document(
                collection_id=collection.id,
                title=title,
                uri=uri,
                body_md=body_md,
                tags=tags,
                properties=properties,
                content_hash=content_hash,
                status="draft",
                origin="agent",
            )
            session.add(document)
            await session.flush()
            document_id = document.id
        await session.commit()
    return await get_note(document_id)


async def approve_note(document_id: uuid.UUID) -> dict[str, Any]:
    """Approve a draft note → embed + link it (idempotent for already-processed notes).

    Approving is also a confirmation: a person read it and let it in, which is exactly what
    `reviewed_at` records. The `origin` stays `agent` — approval says "may be read", not "a human
    wrote this" (K9)."""
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        await _assert_writable(document)  # approving means writing — readers may not do that
        if not may_approve():
            # Unlike with “not visible”, 403 is right here: The caller sees the note,
            # they lack the role. Concealing that would help nobody — they should know whom they
            # have to ask.
            raise ApiError(
                403,
                "APPROVAL_NOT_ALLOWED",
                "Approving is reserved for the group "
                f"'{get_settings_service().get_str('notes_approve_group', 'admin')}'",
            )
        was_draft = document.status == "draft"
        title, body_md = document.title, document.body_md or ""
        collection = await session.get(Collection, document.collection_id)
        collection_name = collection.name if collection else ""
        if was_draft:
            document.reviewed_at = datetime.now(UTC)
            document.reviewed_by = current_end_user.get()
            await session.commit()
    if was_draft:
        live = await get_collection_by_name(collection_name)
        await _process_note(live, document_id, title, body_md, is_new=True, approving=True)
    return await get_note(document_id)


async def review_note(document_id: uuid.UUID) -> dict[str, Any]:
    """Confirm a note as still valid — “zuletzt bestätigt” (last confirmed) (K9).

    Deliberately **not** an edit: the common case is reading a note, finding it still correct and
    saying so. If that required a change, nobody would ever do it, and the knowledge base could not
    tell cared-for knowledge from forgotten knowledge. No new version is written for the same
    reason — nothing about the content changed."""
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None or document.body_md is None or document.deleted_at is not None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        await _assert_writable(document)
        document.reviewed_at = datetime.now(UTC)
        document.reviewed_by = current_end_user.get()
        await session.commit()
    return await get_note(document_id)


async def create_note(
    collection_name: str,
    title: str,
    body_md: str = "",
    visibility: str = "shared",
    folder: str | None = None,
    *,
    ai_assisted: bool = False,
) -> dict[str, Any]:
    """Author a note **as the current end user** (ADR-018): ownership and visibility come from the
    request identity, not from caller-supplied fields, so a client cannot write a note into someone
    else's name or hand itself rights it does not have."""
    owner = current_end_user.get()
    acl = acl_for_visibility(visibility, owner)
    return await save_note(
        collection_name,
        title,
        body_md,
        acl=acl,
        owner=owner,
        folder=folder,
        create_only=True,
        ai_assisted=ai_assisted,
    )


def retitle_heading(body_md: str, old_title: str, new_title: str) -> str:
    """Set the first heading ``# <old title>`` to the new title (pure).

    Only exactly this line and only if it carries the old title verbatim: A note whose H1
    deliberately reads differently stays untouched. A YAML header before it is skipped."""
    lines = body_md.split("\n")
    start = 0
    if lines and lines[0].strip() == "---":
        for index in range(1, len(lines)):
            if lines[index].strip() == "---":
                start = index + 1
                break
    for index in range(start, len(lines)):
        line = lines[index]
        if not line.strip():
            continue
        if line.startswith("# ") and line[2:].strip() == old_title.strip():
            lines[index] = f"# {new_title}"
        break
    return "\n".join(lines)


async def update_note(
    document_id: uuid.UUID,
    body_md: str | None,
    title: str | None = None,
    folder: str | None = None,
    base_version: int | None = None,
    visibility: str | None = None,
    *,
    ai_assisted: bool = False,
) -> dict:
    """Change a note **by id** — the stable handle.

    Deliberately does not go through ``save_note``: that path upserts on a title-derived URI, so a
    rename created a *second* note and orphaned the original (the known identity defect). Here the
    row is edited in place, so id and URI survive a rename — and incoming ``[[links]]`` are
    retargeted afterwards (``_retarget_incoming_links``), so no reference breaks.

    ``body_md=None`` leaves the text as it is — renaming, moving and sharing do not need it,
    and whoever had to send it along might overwrite what someone else has just
    saved. ``visibility`` changes who sees the note; only its author may do that
    (``may_change_visibility``, Core ADR-041)."""
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None or document.body_md is None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        await _assert_writable(document)
        if visibility is not None and visibility not in VISIBILITIES:
            raise ApiError(
                400, "INVALID_VISIBILITY", f"visibility must be one of {list(VISIBILITIES)}"
            )
        if visibility is not None and visibility != visibility_of(document.acl):
            if not may_change_visibility(
                document.owner, current_principal.get(), current_end_user.get()
            ):
                raise ApiError(
                    403,
                    "NOTE_VISIBILITY_FORBIDDEN",
                    "Only the note's author can change who sees it",
                )
            # Private needs an author — a note without an author would belong to nobody afterwards.
            document.acl = acl_for_visibility(visibility, document.owner)
        rename_only = body_md is None
        if body_md is None:
            body_md = document.body_md or ""
        new_title = (title or document.title).strip()
        if not new_title:
            raise ApiError(400, "NOTE_TITLE_REQUIRED", "Note title is required")
        if rename_only and new_title != document.title:
            # The heading that carried the old title moves along (ADR-047) — otherwise after
            # renaming the new title stood above the editor and the old one as H1 in the text.
            body_md = retitle_heading(body_md, document.title, new_title)
        collection = await session.get(Collection, document.collection_id)
        if collection is None:
            raise ApiError(404, "COLLECTION_NOT_FOUND", "Collection not found")

        if base_version is not None:
            # Optimistic locking: the client edited a specific version. Someone else saving in the
            # meantime must not be overwritten silently (mirrors the Apps save strategy).
            latest = (
                await session.execute(
                    select(func.max(ConfigVersion.version)).where(
                        ConfigVersion.entity_type == NOTE_ENTITY,
                        ConfigVersion.entity_id == document_id,
                    )
                )
            ).scalar() or 0
            if int(latest) != base_version:
                raise ApiError(
                    409,
                    "NOTE_CONFLICT",
                    f"Note changed meanwhile (version {latest}, you edited {base_version})",
                )

        # State **before** the change — the mirror has to clean up a renamed or moved file,
        # otherwise the note would lie there twice.
        previous = {"title": document.title, "folder": document.folder}
        old_title = document.title
        document.title = new_title
        document.body_md = body_md
        meta = parse_frontmatter(body_md)[0]
        document.tags = note_tags(body_md)
        document.properties = properties_from(meta)
        document.content_hash = hashlib.sha256((body_md or "").encode()).hexdigest()
        mark_changed(document)
        # Text from the writing aid went in (ADR-124): the mark is set and stays — a later save
        # without it says nothing about the text that is already there.
        if ai_assisted:
            document.ai_assisted = True
        if folder is not None:  # "" moves the note to the collection root
            neu = folder.strip("/ ") or None
            if neu != document.folder:
                # Place and indentation belonged to the old section (ADR-067): In the new one it
                # stands
                # after the ordered pages, as a page of its own.
                document.position = None
                document.indent = 0
            document.folder = neu
        await _snapshot_note(session, document)
        await session.commit()

    await _process_note(collection, document_id, new_title, body_md or "", False, previous)
    if old_title != new_title:
        await _retarget_incoming_links(collection, document_id, old_title, new_title)
    return await get_note(document_id)


async def append_to_note(document_id: uuid.UUID, line: str) -> dict[str, Any]:
    """**Append** text instead of replacing it — the write path of quick capture (K10).

    Why not ``update_note`` with previously read text: Between reading and writing a
    second capture fits, and it would be lost. Here reading and appending lie in **one**
    transaction (`rewrite_note_locked`). That is also why there is no ``base_version``: Appending
    cannot have a
    conflict — it overwrites nothing."""

    def transform(body: str) -> str:
        separator = "" if not body or body.endswith("\n") else "\n"
        return f"{body}{separator}{line}"

    return await rewrite_note_locked(document_id, transform)


async def rewrite_note_locked(
    document_id: uuid.UUID, transform: Callable[[str], str]
) -> dict[str, Any]:
    """Reshape the text of a note under lock: read, change, write in **one**
    transaction (``with_for_update``; on SQLite an ineffective hint, on PostgreSQL a
    real lock). For changes that orient themselves to the currently valid state and therefore cannot
    have a
    conflict — appending (K10), setting a link (M6, ADR-060)."""
    async with get_session_factory()() as session:
        document = (
            await session.execute(
                select(Document).where(Document.id == document_id).with_for_update()
            )
        ).scalar_one_or_none()
        if document is None or document.body_md is None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        await _assert_writable(document)
        collection = await session.get(Collection, document.collection_id)
        if collection is None:
            raise ApiError(404, "COLLECTION_NOT_FOUND", "Collection not found")
        new_body = transform(document.body_md)
        document.body_md = new_body
        document.content_hash = hashlib.sha256(new_body.encode()).hexdigest()
        mark_changed(document)
        title = document.title
        await _snapshot_note(session, document)
        await session.commit()

    await _process_note(collection, document_id, title, new_body, is_new=False)
    return await get_note(document_id)


async def _retarget_incoming_links(
    collection: Collection, renamed_id: uuid.UUID, old_title: str, new_title: str
) -> None:
    """Rewrite ``[[old_title]]`` to ``[[new_title]]`` in every note that links here.

    Renaming used to strand incoming links: they still named the old title and went dangling. Since
    the link target lives in *other people's* note text, the rename has to edit those notes — which
    is why this is a separate, tested step rather than a side effect buried in the save path.

    Only notes with a resolved edge to this note are touched (from ``document_links``), so unrelated
    prose is never rewritten. Each affected note goes through the normal note pipeline, so its
    chunks, embeddings and links stay consistent."""
    async with get_session_factory()() as session:
        sources = (
            (
                await session.execute(
                    select(Document)
                    .join(DocumentLink, DocumentLink.from_document_id == Document.id)
                    .where(
                        DocumentLink.to_document_id == renamed_id,
                        Document.id != renamed_id,
                        Document.deleted_at.is_(None),
                        Document.body_md.isnot(None),
                    )
                )
            )
            .scalars()
            .unique()
            .all()
        )
        pending = [
            (row.id, row.title, rewrite_wikilinks(row.body_md or "", old_title, new_title))
            for row in sources
        ]

    for source_id, source_title, new_body in pending:
        async with get_session_factory()() as session:
            source = await session.get(Document, source_id)
            if source is None or source.body_md == new_body:
                continue  # nothing to rewrite (link only existed as a dangling title)
            source.body_md = new_body
            source.content_hash = hashlib.sha256(new_body.encode()).hexdigest()
            mark_changed(source)
            await session.commit()
        await _process_note(collection, source_id, source_title, new_body, is_new=False)


async def _assert_writable(document: Document) -> None:
    """Guard for every mutating note path — one place, so no route can forget it."""
    if not may_write(document.acl, document.owner, current_principal.get(), current_end_user.get()):
        # Same code for "invisible" and "read-only": revealing which one leaks the note's existence.
        raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")


async def read_note(document_id: uuid.UUID) -> dict[str, Any]:
    """``get_note`` plus the visibility check for end-user callers."""
    note = await get_note(document_id)
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        acl = document.acl if document else None
    if not scope_allows(current_principal.get(), acl):
        raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
    return note


async def get_note(document_id: uuid.UUID) -> dict[str, Any]:
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        outlinks = (
            (
                await session.execute(
                    select(DocumentLink).where(DocumentLink.from_document_id == document_id)
                )
            )
            .scalars()
            .all()
        )
        backlink_rows = (
            (
                await session.execute(
                    select(Document)
                    .join(DocumentLink, DocumentLink.from_document_id == Document.id)
                    .where(DocumentLink.to_document_id == document_id)
                )
            )
            .scalars()
            .all()
        )
        return {
            "id": str(document.id),
            "collection_id": str(document.collection_id),
            "title": document.title,
            "uri": document.uri,
            "body_md": document.body_md or "",
            "tags": document.tags or [],
            "aliases": note_aliases(document.body_md, document.title),
            "properties": document.properties or {},
            "status": document.status,
            # Saved, but not (yet) prepared for search and questions — ADR-046.
            "index_error": document.error if document.status == "failed" else None,
            "chunk_count": document.chunk_count,
            "owner": document.owner,
            "folder": document.folder,
            "deleted": document.deleted_at is not None,
            "visibility": "private" if document.acl else "shared",
            # Provenance travels with every read (K9): "woher kommt das, und gilt es noch?"
            "origin": document.origin,
            "ai_assisted": bool(document.ai_assisted),
            "reviewed_at": document.reviewed_at.isoformat() if document.reviewed_at else None,
            "reviewed_by": document.reviewed_by,
            # Who cares and until when (M5, ADR-061) — effective and own, including origin.
            **stewardship_fields(
                document,
                resolve(
                    document, await folder_policies(document.collection_id), default_review_days()
                ),
                datetime.now(UTC),
            ),
            # The version a client must send back as `base_version` to save without clobbering.
            "version": await current_version(document_id),
            "outlinks": [
                {
                    "title": link.to_title,
                    "to_id": str(link.to_document_id) if link.to_document_id else None,
                }
                for link in outlinks
            ],
            "backlinks": [{"id": str(row.id), "title": row.title} for row in backlink_rows],
            # Open change proposals (M1, ADR-057) — the note shows that someone wants to
            # improve it, instead of a second note arising next to it.
            "open_proposals": int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(NoteProposal)
                        .where(
                            NoteProposal.document_id == document_id,
                            NoteProposal.status == "open",
                        )
                    )
                ).scalar()
                or 0
            ),
            # Open conversations on text passages (ADR-088) — comments lie next to the text, the
            # note only says that they exist.
            "open_comments": await _open_comments(session, document_id),
            # How often the note was the evidence of an answer (M3, ADR-059): “31× as evidence since
            # …”.
            **await _citations(document_id),
        }


async def _open_comments(session: Any, document_id: uuid.UUID) -> int:
    # Late import: `comments` needs `may_write` from this module.
    from app.knowledge.comments import open_comment_count

    return await open_comment_count(session, document_id)


async def _citations(document_id: uuid.UUID) -> dict[str, Any]:
    from app.knowledge.signals import citation_summary

    return await citation_summary(document_id)


#: Sort orders of the note list: key of the request → column (descending); default `title`.
NOTE_SORTS = {"title": "title", "updated": "updated_at", "created": "created_at"}


async def list_notes(
    collection_name: str,
    tag: str | None = None,
    folder: str | None = None,
    origin: str | None = None,
    stale_days: int | None = None,
    drafts: bool = False,
    properties: dict[str, str] | None = None,
    visibility: str | None = None,
    sort: str = "title",
    limit: int | None = None,
) -> list[dict[str, Any]]:
    """Notes the caller may see.

    `sort=updated` (most recently changed first) and `limit` carry a start page “Zuletzt bearbeitet”
    (recently edited)
    (ADR-044); without them the list stays sorted by title and complete.

    `origin` and `stale_days` are what makes the maintenance state *actionable* (K9): “show me
    what an agent wrote” and “show me what nobody has confirmed for 90 days”. Never
    confirmed notes count as overdue here — otherwise exactly the data would stay invisible
    that nobody has ever cared for."""
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        query = select(Document).where(
            Document.collection_id == collection.id,
            Document.body_md.isnot(None),
            Document.deleted_at.is_(None),  # the trash is a separate listing
        )
        # A draft is a *proposal*, not knowledge — invisible to retrieval, so invisible in the
        # normal listing too. `drafts=True` is the review queue instead of a second endpoint.
        query = query.where(Document.status == "draft" if drafts else Document.status != "draft")
        if folder is not None:
            cleaned = folder.strip("/ ")
            query = query.where(Document.folder == (cleaned or None))
        if origin is not None:
            query = query.where(Document.origin == origin)
        rows = (await session.execute(query.order_by(Document.title))).scalars().all()
    policies = await folder_policies(collection.id)
    now = datetime.now(UTC)
    rules = {row.id: resolve(row, policies, default_review_days()) for row in rows}
    if stale_days is not None:
        # `stale_days` is the deadline for notes **without** their own — a note with its own or
        # a folder-given deadline is overdue by its own (M5, ADR-061), as in the gardener.
        def overdue(row: Document) -> bool:
            rule = resolve(row, policies, max(stale_days, 0))
            due = due_at(row.reviewed_at, rule.interval_days)
            return due is None or due < now

        rows = [row for row in rows if overdue(row)]
    if tag:
        rows = [row for row in rows if tag in (row.tags or [])]
    if properties:
        rows = [row for row in rows if property_matches(row.properties, properties)]
    # Titles are content too: a listing must not reveal that someone else's private note exists.
    scope = current_principal.get()
    rows = [row for row in rows if scope_allows(scope, row.acl)]
    # `visibility` separates “mine” from “shared” — AFTER the ACL check, never before: What counts
    # here as
    # private is what the caller may see anyway, that is, their own notes. Without
    # this filter an interface cannot show the two areas; it would get a list
    # in which both are mixed.
    # Empty means “no filter”: A selection “All” cannot omit the parameter, it sends
    # `visibility=` — treating that as an error would never let a list with a filter selection show
    # “everything”.
    if visibility:
        if visibility not in VISIBILITIES:
            raise ApiError(
                400, "INVALID_VISIBILITY", f"visibility must be one of {list(VISIBILITIES)}"
            )
        privat = visibility == "private"
        rows = [row for row in rows if bool(row.acl) is privat]
    if sort not in NOTE_SORTS:
        raise ApiError(400, "INVALID_SORT", f"sort must be one of {list(NOTE_SORTS)}")
    if sort != "title":
        field_name = NOTE_SORTS[sort]
        epoch = datetime.min.replace(tzinfo=UTC)
        rows = sorted(rows, key=lambda r: as_utc(getattr(r, field_name)) or epoch, reverse=True)
    if limit is not None:
        rows = rows[: max(limit, 0)]
    return [
        {
            "id": str(r.id),
            "title": r.title,
            "uri": r.uri,
            "tags": r.tags or [],
            "aliases": note_aliases(r.body_md, r.title),
            "properties": r.properties or {},
            "owner": r.owner,
            "folder": r.folder,
            # Order within the section (ADR-067) — presentation, no content.
            "position": r.position,
            "indent": r.indent or 0,
            "visibility": "private" if r.acl else "shared",
            "status": r.status,
            "origin": r.origin,
            "ai_assisted": bool(r.ai_assisted),
            "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
            "reviewed_by": r.reviewed_by,
            # When created and last changed — the column “Vorgeschlagen” (proposed) in the inbox
            # stayed
            # empty without them, and “Zuletzt bearbeitet” (recently edited) was not possible at all
            # (ADR-044).
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            # The headings, so that an editor can complete `[[Titel#` without loading every
            # note individually (Knowledge expansion M12). The text is at hand here anyway.
            "headings": heading_titles(r.body_md or ""),
            **stewardship_fields(r, rules[r.id], now),
        }
        for r in rows
    ]


async def note_properties(collection_name: str, key: str | None = None) -> list[dict[str, Any]]:
    """Which properties (frontmatter, K11) exist in the visible data — with their values.

    A view required knowing the field name; whoever did not know that `status` stands
    somewhere could narrow nothing (ADR-044). Counting is over what the caller sees —
    a property that only appears in foreign private notes does not reveal itself."""
    rows = await list_notes(collection_name)
    by_key: dict[str, dict[str, int]] = {}
    # With `key` only the values of this one property — for a dependent selection.
    for row in rows:
        for name, value in (row["properties"] or {}).items():
            values = value if isinstance(value, list) else [value]
            bucket = by_key.setdefault(name, {})
            for item in values:
                text_value = "" if item is None else str(item)
                bucket[text_value] = bucket.get(text_value, 0) + 1
    if key:
        return [
            {"value": value, "count": count}
            for value, count in sorted(by_key.get(key, {}).items(), key=lambda kv: (-kv[1], kv[0]))
        ]
    return [
        {
            "key": name,
            "count": sum(values.values()),
            "values": [
                {"value": value, "count": count}
                for value, count in sorted(values.items(), key=lambda kv: (-kv[1], kv[0]))
            ],
        }
        for name, values in sorted(by_key.items())
    ]


#: Prefix of the node ID of an open link (target not yet created) — a note ID
#: is a UUID and can never be equal to it that way.
MISSING_PREFIX = "missing:"
#: Deeper than two steps the surroundings of a note become half the data (Core ADR-092).
MAX_GRAPH_DEPTH = 2


def neighbourhood(edges: list[tuple[str, str]], center: str, depth: int) -> set[str]:
    """Nodes at a distance of at most `depth` from `center`, direction irrelevant (pure).

    Open links (`missing:…`) are leaves: No path leads on through them — two notes that
    name the same missing title are therefore not related."""
    nachbarn: dict[str, set[str]] = {}
    for a, b in edges:
        if a == b:
            continue
        nachbarn.setdefault(a, set()).add(b)
        nachbarn.setdefault(b, set()).add(a)
    gefunden = {center}
    rand = {center}
    for _ in range(depth):
        weiter = {
            n
            for k in rand
            if not k.startswith(MISSING_PREFIX)
            for n in nachbarn.get(k, ())
            if n not in gefunden
        }
        if not weiter:
            break
        gefunden |= weiter
        rand = weiter
    return gefunden


async def graph(
    collection_name: str,
    center: uuid.UUID | None = None,
    depth: int = 1,
    unresolved: bool = False,
) -> dict[str, Any]:
    """Note graph for a collection: nodes = notes, edges = resolved links (both ends are notes).

    With `center` only the surroundings of this note up to `depth` steps (Core ADR-092) — the
    notebook
    shows them next to the open page without loading all the data. With `unresolved` open
    links come along as nodes `missing:<Titel>`; with `center` only those of the note itself,
    otherwise
    the second level would show the construction sites of foreign pages."""
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        notes = (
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
        link_filter = [DocumentLink.collection_id == collection.id]
        if not unresolved:
            link_filter.append(DocumentLink.to_document_id.isnot(None))
        links = (await session.execute(select(DocumentLink).where(*link_filter))).scalars().all()
    # Visibility applies in the graph too: A node would otherwise reveal title and existence of a
    # foreign personal note, and an edge to it likewise.
    scope = current_principal.get()
    visible = [note for note in notes if scope_allows(scope, note.acl)]
    note_ids = {note.id for note in visible}
    if center is not None and center not in note_ids:
        raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")

    edges: list[tuple[str, str]] = []
    missing: dict[str, str] = {}
    for link in links:
        if link.from_document_id not in note_ids:
            continue
        if link.to_document_id is None:
            if center is not None and link.from_document_id != center:
                continue
            title = link.to_title.strip()
            if not title:
                continue
            key = MISSING_PREFIX + title.casefold()
            missing.setdefault(key, title)
            edges.append((str(link.from_document_id), key))
        elif link.to_document_id in note_ids:
            edges.append((str(link.from_document_id), str(link.to_document_id)))
    # A link to an invisible note is neither edge nor open link: It exists —
    # showing it as “missing” would invite a duplicate.

    # Tags and visibility for filtering and coloring (ADR-092, addendum) — the caller sees both
    # on every note they see here anyway.
    nodes: list[dict[str, Any]] = [
        {
            "id": str(note.id),
            "title": note.title,
            "folder": note.folder,
            "tags": [t for t in (note.tags or []) if isinstance(t, str)],
            "visibility": visibility_of(note.acl),
        }
        for note in visible
    ]
    nodes += [{"id": key, "title": title, "missing": True} for key, title in missing.items()]
    if center is not None:
        keep = neighbourhood(edges, str(center), max(1, min(MAX_GRAPH_DEPTH, depth)))
        nodes = [n for n in nodes if n["id"] in keep]
        edges = [(a, b) for a, b in edges if a in keep and b in keep]
    return {
        "nodes": nodes,
        "edges": [{"from": a, "to": b} for a, b in dict.fromkeys(edges)],
    }


#: Length of the query with which a note searches for its relatives. The embedder does not read more
#: anyway
#: (`multilingual-e5-small`: 512 tokens), and every character beyond only cost the
#: lexical channel and the reranking.
SIMILARITY_QUERY_CHARS = 2000


def similarity_query(title: str, body_md: str | None) -> str:
    """What a note searches for its relatives with (pure): title, headings, then the start of the
    text, without YAML header, shortened to `SIMILARITY_QUERY_CHARS`.

    Before, the **whole** text went into `retrieve()` as the question. For long notes that took 14
    to
    over 20 seconds — the call ran into the connector's time limit, and “Verwandt” (related)
    silently showed
    “keine ähnliche Notiz” (no similar note). Title and headings come first,
    because they say what it is about; the start of a long text is often just preamble."""
    _meta, content = parse_frontmatter(body_md)
    parts = [title, *heading_titles(content), content]
    return "\n".join(part.strip() for part in parts if part and part.strip())[
        :SIMILARITY_QUERY_CHARS
    ]


async def suggest_links(document_id: uuid.UUID, max_suggestions: int = 5) -> list[dict[str, Any]]:
    """Auto-link suggestions (W7): notes most similar to this one (by embedding) that are not yet
    linked — the human confirms by adding the [[link]]. Uses the existing retrieval pipeline."""
    async with get_session_factory()() as session:
        note = await session.get(Document, document_id)
        if note is None or note.body_md is None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        collection_id, note_uri = note.collection_id, note.uri
        query_text = similarity_query(note.title, note.body_md)
        collection = await session.get(Collection, collection_id)
        collection_name = collection.name if collection else ""
        links = (
            (
                await session.execute(
                    select(DocumentLink).where(
                        DocumentLink.collection_id == collection_id,
                        or_(
                            DocumentLink.from_document_id == document_id,
                            DocumentLink.to_document_id == document_id,
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
    linked_ids = {document_id}
    for link in links:
        linked_ids.add(link.from_document_id)
        if link.to_document_id is not None:
            linked_ids.add(link.to_document_id)

    # A link proposal supports no answer — it counts neither as evidence nor as a gap (M3).
    result = await retrieve(
        collection_name, query_text, top_k=max_suggestions + 5, record_usage=False
    )
    suggestions: list[dict[str, Any]] = []
    seen: set[uuid.UUID] = set()
    async with get_session_factory()() as session:
        for hit in result.hits:
            if hit.uri == note_uri:
                continue
            doc = (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection_id,
                        Document.uri == hit.uri,
                        Document.body_md.isnot(None),
                        Document.deleted_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
            if doc is None or doc.id in linked_ids or doc.id in seen:
                continue
            seen.add(doc.id)
            suggestions.append({"id": str(doc.id), "title": doc.title})
            if len(suggestions) >= max_suggestions:
                break
    return suggestions


async def delete_note(document_id: uuid.UUID, permanent: bool = False) -> None:
    """Move a note to the trash, or erase it for good.

    The trash keeps the row (and the links pointing at it) but **drops the chunks** — otherwise a
    "deleted" note would still surface in retrieval answers, which is exactly what a user deleting
    something does not expect. Restoring re-embeds it.

    Erasing for good also drops the version history **and the attachment bytes**. Both hang without
    a
    foreign key on the document: The snapshots carry the full text of every earlier version, the
    bytes
    lie in the storage. A `session.delete` removes the metadata and would leave both behind — in
    the database and in every backup —, while the API reports the note as gone.
    The same kind of error as with the version history, found during the backup test (phase 8).

    **And the comments** (ADR-088): They quote and discuss the text of the note. They go in
    the same transaction as the versions — explicitly, not only via the cascade of the
    foreign key, so that the guarantee does not hang on the database. The trash keeps them."""
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        await _assert_writable(document)
        gone = {"id": str(document.id), "title": document.title, "folder": document.folder}
        stored: list[str] = []
        collection_name = ""
        if permanent:
            collection = await session.get(Collection, document.collection_id)
            collection_name = collection.name if collection else ""
            stored = list(
                (
                    await session.execute(
                        select(NoteAttachment.stored_name).where(
                            NoteAttachment.document_id == document_id
                        )
                    )
                )
                .scalars()
                .all()
            )
            await purge_snapshots(session, NOTE_ENTITY, document_id)
            from app.knowledge.comments import purge_comments

            await purge_comments(session, document_id)
            await session.delete(document)  # cascades chunks + links + attachment rows
        else:
            document.deleted_at = datetime.now(UTC)
            document.chunk_count = 0
        await session.commit()
    await get_vector_store().delete_document_chunks(document_id)
    if stored:
        # Only after the commit: Bytes without a metadata record are an orphan that nobody finds —
        # a metadata record without bytes would only be a clean 404.
        from app.knowledge.attachment_store import get_attachment_store

        for stored_name in stored:
            get_attachment_store().delete(collection_name, stored_name)

    # The trash too removes the note from the mirror: The **visible** data lies there,
    # and what was deleted should not keep showing up in Obsidian. Restoring
    # writes it back.
    from app.knowledge.mirror import mirror_remove

    await mirror_remove(gone)


async def restore_note(document_id: uuid.UUID) -> dict[str, Any]:
    """Take a note back out of the trash and make it retrievable again."""
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None or document.body_md is None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        await _assert_writable(document)
        if document.deleted_at is None:
            return await get_note(document_id)
        collection = await session.get(Collection, document.collection_id)
        if collection is None:
            raise ApiError(404, "COLLECTION_NOT_FOUND", "Collection not found")
        document.deleted_at = None
        mark_changed(document)
        title, body_md = document.title, document.body_md or ""
        await session.commit()

    await _process_note(collection, document_id, title, body_md, is_new=True)
    return await get_note(document_id)


async def list_note_revisions(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """Every recorded state of a note, newest first — who wrote what, when."""
    await read_note(document_id)  # visibility check
    return await list_versions(NOTE_ENTITY, document_id)


async def get_note_revision(document_id: uuid.UUID, version: int) -> dict[str, Any]:
    """One past state, for reading or comparing it with the current one.

    Alongside the state travels the **current** text (flat: ``body_md`` of the state,
    ``current_body_md``, ``current_version``) — a comparison view needs both sides from
    one response, otherwise the interface would have to assemble two requests (ADR-047)."""
    current = await read_note(document_id)
    snapshot = await get_snapshot(NOTE_ENTITY, document_id, version)
    if snapshot is None:
        raise ApiError(404, "REVISION_NOT_FOUND", f"Note has no version {version}")
    return {
        "version": version,
        "snapshot": snapshot,
        "title": snapshot.get("title"),
        "body_md": snapshot.get("body_md") or "",
        "current_version": current["version"],
        "current_body_md": current["body_md"],
    }


async def restore_note_revision(document_id: uuid.UUID, version: int) -> dict[str, Any]:
    """Put a past state back — as a **new** version, never by rewriting history.

    Restoring is an edit like any other: it runs through ``update_note``, so links are retargeted
    if the title changes and the restore itself is recorded and attributable."""
    snapshot = await get_snapshot(NOTE_ENTITY, document_id, version)
    if snapshot is None:
        raise ApiError(404, "REVISION_NOT_FOUND", f"Note has no version {version}")
    return await update_note(
        document_id,
        body_md=str(snapshot.get("body_md") or ""),
        title=str(snapshot.get("title") or "") or None,
        folder=snapshot.get("folder") or "",
    )


async def list_trash(collection_name: str) -> list[dict[str, Any]]:
    """Deleted notes the caller may see — the bin, so they can be restored."""
    collection = await get_collection_by_name(collection_name)
    scope = current_principal.get()
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document)
                    .where(
                        Document.collection_id == collection.id,
                        Document.body_md.isnot(None),
                        Document.deleted_at.isnot(None),
                    )
                    .order_by(Document.deleted_at.desc())
                )
            )
            .scalars()
            .all()
        )
    return [
        {
            "id": str(r.id),
            "title": r.title,
            "folder": r.folder,
            "deleted_at": r.deleted_at.isoformat() if r.deleted_at else None,
        }
        for r in rows
        if scope_allows(scope, r.acl)
    ]
