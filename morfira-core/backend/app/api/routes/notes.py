"""End-user notes API.

The note endpoints used to live under `/api/v1/admin` behind the admin key, which meant only the
operator could ever write knowledge — the opposite of "people and AI bring their knowledge
together". This router exposes authoring to normal API callers, with two consequences baked in:

- **Identity decides.** Ownership and visibility come from the request principal (ADR-018), never
  from a request body. Retrieval and every note route enforce the same ACL.
- **Notes are addressed by id.** The admin API keys notes by title, so renaming forked a second
  note. Here the id is the stable handle and the title is a display name.

The admin router keeps its endpoints for operator tooling; both share one service layer.
"""

import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field, field_validator

from app.api.auth import require_api_key
from app.api.body_limit import read_body_limited
from app.api.rate_limit import rate_limit
from app.knowledge.answer_feedback import submit_answer_feedback
from app.knowledge.attachment_store import MAX_ATTACHMENT_BYTES
from app.knowledge.attachments import (
    add_attachment,
    delete_attachment,
    get_attachment,
    list_attachments,
    read_attachment,
)
from app.knowledge.collection_move import move_to_collection
from app.knowledge.comments import (
    MAX_COMMENT_CHARS,
    MAX_QUOTE_CHARS,
    create_comment,
    delete_comment,
    list_comments,
    update_comment,
)
from app.knowledge.contradictions import MAX_CANDIDATES, open_candidates, store_checks
from app.knowledge.gardener import DISMISSABLE_KINDS, dismiss_finding, tend
from app.knowledge.harvest import harvest_from_session
from app.knowledge.linking import insert_link, unlinked_mentions
from app.knowledge.mail_import import file_mail
from app.knowledge.note_import import (
    PART_MAX_BYTES,
    add_part,
    cancel,
    create_import,
    get_import,
    list_imports,
    prepare,
    start,
    undo,
)
from app.knowledge.note_search import search_notes
from app.knowledge.note_structure import (
    BLOCK_MAX,
    MAX_INDENT,
    create_folder,
    delete_folder,
    list_folders,
    move_block,
    order_folders,
    order_notes,
    rename_folder,
    set_folder_style,
)
from app.knowledge.note_tasks import open_tasks, toggle_task
from app.knowledge.notes import (
    approve_note,
    create_note,
    delete_note,
    get_note_revision,
    graph,
    list_note_revisions,
    list_notes,
    list_trash,
    note_properties,
    parse_property_filters,
    read_note,
    restore_note,
    restore_note_revision,
    review_note,
    suggest_links,
    update_note,
)
from app.knowledge.proposals import (
    accept_proposal,
    create_proposal,
    edit_proposal,
    get_proposal,
    list_proposals,
    reject_proposal,
)
from app.knowledge.restructure import extract_note, merge_notes
from app.knowledge.stewardship_actions import (
    DEFAULT_LOOKAHEAD_DAYS,
    claim_stewardship,
    handover,
    list_folder_policies,
    review_tasks,
    set_folder_policy,
    set_stewardship,
)
from app.knowledge.structure import (
    create_structure_proposal,
    decide_item,
    get_structure_proposal,
    list_structure_proposals,
    structure_material,
)
from app.knowledge.tag_admin import BULK_MAX, bulk, remove_tag, rename_tag, tag_overview
from app.knowledge.templates import capture, create_from_template, daily_note, list_templates

#: Repeatable scope (`?collection=wissen&collection=projekte`) — K13: knowledge does not end at
#: the collection boundary. A single value behaves as before.
COLLECTION_QUERY = Query(min_length=1)

#: Repeatable property filter (`?property=status=offen&property=bereich=personal`).
#: As a module singleton, because a call in a default argument would be evaluated anew on every
#: import.
PROPERTY_QUERY = Query(default=None)

router = APIRouter(
    prefix="/api/v1/notes",
    tags=["notes"],
    dependencies=[
        Depends(require_api_key),
        Depends(rate_limit("notes", "rate_limit_notes_per_minute", 120)),
    ],
)


class NoteIn(BaseModel):
    collection: str = Field(min_length=1)
    title: str = Field(min_length=1, max_length=255)
    body_md: str = ""
    # "shared" (default) = collection-wide knowledge; "private" = only the author.
    visibility: str = "shared"
    # Folder path like "Projekte/2026"; omitted or empty = collection root.
    folder: str | None = Field(default=None, max_length=512)
    # Text from the writing aid went into this note (ADR-124). Only `true` has an effect.
    ai_assisted: bool | None = None


class HarvestIn(BaseModel):
    collection: str = Field(min_length=1)
    # The conversation that is harvested. The text comes from the history, not from this request.
    session_id: str = Field(min_length=1)
    # Without a title, one is derived from the question.
    title: str | None = Field(default=None, max_length=255)
    # Evidence as document URIs, as they were shown in the answer. They are checked against the
    # existing data; unknown or invisible entries are dropped.
    sources: list[str] = Field(default_factory=list)


class FromTemplateIn(BaseModel):
    collection: str = Field(min_length=1)
    # Title of the template (a note in the templates folder) — not its identifier, so that a bundle
    # can
    # name a template without knowing the identifier on the target instance.
    template: str = Field(min_length=1, max_length=255)
    title: str = Field(min_length=1, max_length=255)
    folder: str | None = Field(default=None, max_length=512)
    visibility: str = "shared"


class DailyIn(BaseModel):
    collection: str = Field(min_length=1)
    # Overrides the setting `notes_daily_template` for this call.
    template: str | None = Field(default=None, max_length=255)


class CaptureIn(BaseModel):
    collection: str = Field(min_length=1)
    text: str = Field(min_length=1, max_length=4000)


class ProposalIn(BaseModel):
    # The complete proposed text of the note — not a fragment, so that the comparison shows
    # what will be there after adopting it.
    body_md: str
    reason: str | None = Field(default=None, max_length=4000)
    # Evidence as document URIs (e.g. the sources of the answer that was reported as wrong).
    sources: list[str] = Field(default_factory=list, max_length=50)
    # The version against which the proposal is made; without it, the current state.
    base_version: int | None = None


class AnswerFeedbackIn(BaseModel):
    """Thumbs on an answer from the knowledge (M2, ADR-058).

    Empty strings count as not given: an action in Apps fills its body from text parameters, and
    an unused parameter arrives as `""`, not as `null`."""

    rating: int
    session_id: str | None = Field(default=None, max_length=100)
    # Which answer of the conversation — together with the session, the answer's identifier.
    message_no: int | None = Field(default=None, ge=0)
    setup: str | None = Field(default=None, max_length=100)
    question: str | None = Field(default=None, max_length=4000)
    # „Was stimmt nicht?"
    comment: str | None = Field(default=None, max_length=4000)
    # “How would it be right?” — only with this does a proposal on the evidence note come out of it.
    correction: str | None = Field(default=None, max_length=20_000)
    document_id: uuid.UUID | None = None
    heading: str | None = Field(default=None, max_length=500)

    @field_validator("*", mode="before")
    @classmethod
    def _blank_is_none(cls, value: Any) -> Any:
        return None if isinstance(value, str) and not value.strip() else value


class ProposalEditIn(BaseModel):
    body_md: str
    reason: str | None = Field(default=None, max_length=4000)


class ProposalRejectIn(BaseModel):
    reason: str | None = Field(default=None, max_length=4000)


class _BlankIsNone(BaseModel):
    """Empty strings count as not given — an action in Apps fills its body from form
    fields, and an empty field arrives as `""`, not as `null`."""

    @field_validator("*", mode="before")
    @classmethod
    def _blank_is_none(cls, value: Any) -> Any:
        return None if isinstance(value, str) and not value.strip() else value


class StewardshipIn(_BlankIsNone):
    """Responsibility and review deadline on a note (M5, ADR-061). A person **or** a group;
    both empty and no deadline = the folder's default applies."""

    steward_user: str | None = Field(default=None, max_length=190)
    steward_group: str | None = Field(default=None, max_length=190)
    review_interval_days: int | None = None


class FolderPolicyIn(StewardshipIn):
    collection: str = Field(min_length=1)
    #: Path like `Projekte/2026`; empty = the whole scope.
    folder: str | None = Field(default=None, max_length=512)


class HandoverIn(_BlankIsNone):
    collection: str = Field(min_length=1)
    from_user: str | None = Field(default=None, max_length=190)
    from_group: str | None = Field(default=None, max_length=190)
    to_user: str | None = Field(default=None, max_length=190)
    to_group: str | None = Field(default=None, max_length=190)
    #: Without: only the list of what would be handed over.
    apply: bool = False


class NoteUpdateIn(BaseModel):
    # Omitted = the text stays as it is (rename, move, share without resending the body).
    body_md: str | None = None
    # Renaming keeps the note's identity and retargets incoming [[links]].
    title: str | None = Field(default=None, max_length=255)
    # Moving: "" puts the note back into the collection root; omitted = leave where it is.
    folder: str | None = Field(default=None, max_length=512)
    # Version this edit started from. Sent back → a concurrent save yields 409 instead of silently
    # winning. Omitted = last writer wins (agents and scripts that have no editing session).
    base_version: int | None = None
    # "shared" | "private" — who sees the note. Only its author may change it (ADR-041).
    visibility: str | None = None
    # Text from the writing aid went into this note (ADR-124). Only `true` has an effect, and it
    # stays: `false` or omitted never clears a mark that is set.
    ai_assisted: bool | None = None


@router.get("")
async def list_endpoint(
    collection: str,
    tag: str | None = None,
    folder: str | None = None,
    origin: str | None = None,
    stale_days: int | None = None,
    drafts: bool = False,
    visibility: str | None = None,
    property: list[str] | None = PROPERTY_QUERY,
    sort: str = "title",
    limit: int | None = Query(default=None, ge=0, le=500),
) -> list[dict[str, Any]]:
    """Notes the caller may see — other people's private notes and the trash are not listed.

    `origin=agent` and `stale_days=90` make the maintenance state actionable (K9): what did an
    agent write, and what has nobody confirmed in a long time.

    `?property=status=offen&property=bereich=personal` turns the listing into a **view** on typed
    frontmatter fields (K11) — repeatable, AND-joined, so it narrows down rather than widening.

    `visibility=private|shared` separates “my notes” from “shared”. It narrows down what the
    caller may see anyway: other people's private notes had already dropped out of the list
    before."""
    return await list_notes(
        collection,
        tag,
        folder,
        origin,
        stale_days,
        drafts,
        parse_property_filters(property),
        visibility,
        sort,
        limit,
    )


@router.post("", status_code=201)
async def create_endpoint(body: NoteIn) -> dict[str, Any]:
    return await create_note(
        body.collection,
        body.title,
        body.body_md,
        body.visibility,
        body.folder,
        ai_assisted=body.ai_assisted is True,
    )


@router.get("/trash")
async def trash_endpoint(collection: str) -> list[dict[str, Any]]:
    """The bin: deleted notes, restorable."""
    return await list_trash(collection)


# Registered **before** `/{document_id}`: otherwise the path segment "graph" is read as an id.
@router.get("/graph")
async def graph_endpoint(
    collection: str,
    center: uuid.UUID | None = None,
    depth: int = Query(default=1, ge=1, le=2),
    unresolved: bool = False,
) -> dict[str, Any]:
    """Notes and their `[[links]]` as a graph — only what the caller may see. With `center`: the
    neighbourhood of one note (Core ADR-092); with `unresolved`: dangling links as nodes."""
    return await graph(collection, center=center, depth=depth, unresolved=unresolved)


@router.post("/harvest", status_code=201)
async def harvest_endpoint(body: HarvestIn) -> dict[str, Any]:
    """“That was a good answer — remember it”: record the last answer of a conversation as a
    note **draft**, with the verified evidence as `[[links]]` (K9).

    Draft, not note: what a model said only becomes knowledge through human approval."""
    return await harvest_from_session(body.collection, body.session_id, body.title, body.sources)


# Like `/graph`: before the id route, otherwise “gardening” is read as an identifier.
@router.get("/gardening")
async def gardening_endpoint(
    collection: str, stale_days: int = 90, kind: str | None = None
) -> dict[str, Any]:
    """Maintenance report of the knowledge gardener (K9): overdue confirmations, named gaps,
    orphaned notes, possible duplicates.

    Read only — the gardener never changes anything. Every finding carries its reasoning along, as
    data
    (`detail`) and as a sentence (`explanation`). `kind` narrows the list, the counters stay
    complete. An empty `kind=` (a choice “All”) is not a filter."""
    return await tend(collection, stale_days, kind or None)


class DismissIn(BaseModel):
    collection: str
    kind: str = Field(description=f"One of {', '.join(DISMISSABLE_KINDS)}")
    #: Empty for an open question (`asked_unanswered`) — it hangs on no note.
    note_id: uuid.UUID | None = None
    #: Duplicate: identifier of the other note; gap: the missing title; orphaned: empty; open
    #: question: its identifier.
    other_key: str = ""

    @field_validator("note_id", mode="before")
    @classmethod
    def _blank_note(cls, value: Any) -> Any:
        return None if isinstance(value, str) and not value.strip() else value


@router.get("/properties")
async def properties_endpoint(collection: str, key: str | None = None) -> list[dict[str, Any]]:
    """The properties (frontmatter) of the visible stock with their values and frequencies —
    so that a view can offer them instead of presupposing the field name (ADR-044). With `key` only
    the values of this property (`[{value, count}]`); an empty `key=` is not a filter."""
    return await note_properties(collection, key or None)


@router.post("/gardening/dismiss", status_code=201)
async def dismiss_endpoint(body: DismissIn) -> dict[str, Any]:
    """Dismiss a finding — “no duplicate”, “may stand alone”, “gap is intended”
    (ADR-042). It disappears from the report and is counted there as dismissed."""
    return await dismiss_finding(body.collection, body.kind, body.note_id, body.other_key)


# The content gardener (M7, ADR-062) — like `/gardening` before the id route.
@router.get("/contradiction-candidates")
async def contradiction_candidates_endpoint(collection: str, limit: int = 10) -> dict[str, Any]:
    """The section pairs that no model has judged yet — per pair both sections, their
    surroundings and the values that might contradict each other. Only for the approval group: a
    review run costs money, and its result stands in everyone's report."""
    return await open_candidates(collection, limit)


class ContradictionVerdictIn(BaseModel):
    pair_key: str = Field(min_length=64, max_length=64)
    chunk_a: uuid.UUID
    chunk_b: uuid.UUID
    verdict: Literal["none", "contradiction", "outdated"]
    #: For `outdated`: which side is probably out of date.
    outdated: Literal["a", "b"] | None = None
    subject: str = Field(default="", max_length=400)
    reason: str = Field(default="", max_length=4000)
    confidence: Literal["hoch", "mittel", "niedrig", ""] = ""
    model: str = Field(default="", max_length=200)


class ContradictionChecksIn(BaseModel):
    collection: str
    results: list[ContradictionVerdictIn] = Field(max_length=MAX_CANDIDATES)


@router.post("/contradiction-checks")
async def contradiction_checks_endpoint(body: ContradictionChecksIn) -> dict[str, Any]:
    """Record judgments — per pair on the content of both sections. If a side has changed
    since the question, the judgment is discarded and counted (`stale`)."""
    return await store_checks(body.collection, [item.model_dump() for item in body.results])


# Same reason as `/graph`: this must not be swallowed by the id route.
@router.get("/search")
async def search_endpoint(
    q: str,
    collection: list[str] = COLLECTION_QUERY,
    folder: str | None = None,
    tag: str | None = None,
    limit: int = 20,
    property: list[str] | None = PROPERTY_QUERY,
) -> list[dict[str, Any]]:
    """Find notes (K4): full text, trigram and vector fused into one ranking.

    Each result carries the per-signal scores that produced it — a search whose ranking cannot be
    explained is one nobody trusts, and it makes the weights tunable against real content.

    `?collection=` may occur several times (K13): then the search runs over all named scopes and is
    merged over the common value; every hit names its scope.

    `?property=data_ref=app:dach` narrows down to properties as in the list (K11) — the way
    the user assistant first finds the knowledge of its app (ADR-063)."""
    return await search_notes(
        collection,
        q,
        folder,
        tag,
        min(max(limit, 1), 100),
        parse_property_filters(property) or None,
    )


# Like `/graph` and `/search`: before the id route, otherwise “templates” is read as an identifier.
@router.get("/templates")
async def templates_endpoint(collection: str) -> list[dict[str, Any]]:
    """The available templates (K10) — notes from the templates folder.

    A template is a note: the same editor, the same permissions, it travels with the export."""
    return await list_templates(collection)


@router.post("/from-template", status_code=201)
async def from_template_endpoint(body: FromTemplateIn) -> dict[str, Any]:
    """New note from a template — placeholders like `{{date}}` are resolved on creation."""
    return await create_from_template(
        body.collection, body.template, body.title, body.folder, body.visibility
    )


@router.post("/daily")
async def daily_endpoint(body: DailyIn) -> dict[str, Any]:
    """The note of the day — return an existing one, create a missing one (K10).

    Deliberately idempotent and without 201: the call is the entry into the day and happens several
    times
    a day. The template only takes effect on creation, otherwise every opening would overwrite the
    day."""
    return await daily_note(body.collection, template=body.template)


@router.post("/capture", status_code=201)
async def capture_endpoint(body: CaptureIn) -> dict[str, Any]:
    """Quick capture: **append** a line with the time to the daily note (K10)."""
    return await capture(body.collection, body.text)


@router.post("/answer-feedback", status_code=201)
async def answer_feedback_endpoint(body: AnswerFeedbackIn) -> dict[str, Any]:
    """Rate an answer from the knowledge. 👎 with the correct statement becomes a proposal on
    the evidence note — inserted at the quoted section, decided like any proposal."""
    return await submit_answer_feedback(
        rating=body.rating,
        session_id=body.session_id,
        message_no=body.message_no,
        setup_slug=body.setup,
        question=body.question,
        comment=body.comment,
        correction=body.correction,
        document_id=body.document_id,
        heading=body.heading,
    )


@router.get("/review-tasks")
async def review_tasks_endpoint(
    collection: str, within_days: int = DEFAULT_LOOKAHEAD_DAYS
) -> list[dict[str, Any]]:
    """“Meine Prüfaufgaben” (my review tasks): notes for which the caller is responsible and that
    are due or
    become due within `within_days` (M5, ADR-061)."""
    return await review_tasks(collection, within_days)


@router.get("/folder-policies")
async def folder_policies_endpoint(collection: str) -> list[dict[str, Any]]:
    """Defaults for responsibility and review deadline per folder."""
    return await list_folder_policies(collection)


@router.put("/folder-policies")
async def set_folder_policy_endpoint(body: FolderPolicyIn) -> list[dict[str, Any]]:
    """Set a folder's default — or remove it with empty values. Approval group."""
    return await set_folder_policy(
        body.collection,
        body.folder,
        body.steward_user,
        body.steward_group,
        body.review_interval_days,
    )


@router.post("/stewardship/handover")
async def handover_endpoint(body: HandoverIn) -> dict[str, Any]:
    """Handover: what one person looks after goes to another. Without `apply`, only the list."""
    return await handover(
        body.collection, body.from_user, body.from_group, body.to_user, body.to_group, body.apply
    )


class FolderIn(BaseModel):
    collection: str = Field(min_length=1)
    path: str = Field(min_length=1, max_length=512)


class FolderRenameIn(BaseModel):
    collection: str = Field(min_length=1)
    old: str = Field(min_length=1, max_length=512)
    new: str = Field(min_length=1, max_length=512)


class FolderOrderIn(BaseModel):
    collection: str = Field(min_length=1)
    paths: list[str] = Field(max_length=500)


class FolderStyleIn(BaseModel):
    collection: str = Field(min_length=1)
    path: str = Field(max_length=512)
    #: Both fields are always set; `null` or `""` deletes (ADR-091). The shape is checked by
    #: `note_structure` — without a length limit here, so that even too long input
    #: yields 400 `INVALID_FOLDER_STYLE`.
    color: str | None = None
    icon: str | None = None


class NoteOrderItem(BaseModel):
    id: str
    indent: int | None = Field(default=None, ge=0, le=MAX_INDENT)


class NoteOrderIn(BaseModel):
    collection: str = Field(min_length=1)
    #: The section whose pages are ordered; empty = top level.
    folder: str = ""
    items: list[NoteOrderItem] = Field(max_length=500)


class BlockMoveIn(BaseModel):
    collection: str = Field(min_length=1)
    #: The moving pages — one page and its subpages.
    ids: list[str] = Field(min_length=1, max_length=BLOCK_MAX)
    #: The target section; empty = top level.
    folder: str = ""
    #: The whole order of the target together with the moving pages.
    items: list[NoteOrderItem] = Field(max_length=500)
    #: Scope of a notebook — target and pages lie within it (as with `/bulk`).
    scope: str | None = None


# Order in the notebook (ADR-067) — before the `/{document_id}` routes, otherwise “folders”
# would be an identifier.
@router.get("/folders")
async def folders_endpoint(collection: str) -> list[dict[str, Any]]:
    """The created sections together with their order — also those in which nothing is written
    yet."""
    return await list_folders(collection)


@router.post("/folders", status_code=201)
async def create_folder_endpoint(body: FolderIn) -> dict[str, Any]:
    return await create_folder(body.collection, body.path)


@router.delete("/folders", status_code=204)
async def delete_folder_endpoint(collection: str, path: str) -> Response:
    """Only an empty section — otherwise 409 `FOLDER_NOT_EMPTY`."""
    await delete_folder(collection, path)
    return Response(status_code=204)


@router.post("/folders/rename")
async def rename_folder_endpoint(body: FolderRenameIn) -> dict[str, Any]:
    """Move a section together with subsections, notes and defaults — only if the caller may change
    every
    note in it (otherwise 403 `FOLDER_HAS_FOREIGN_NOTES`)."""
    return await rename_folder(body.collection, body.old, body.new)


@router.put("/folders/order")
async def order_folders_endpoint(body: FolderOrderIn) -> dict[str, Any]:
    await order_folders(body.collection, body.paths)
    return {"ordered": len(body.paths)}


@router.put("/folders/style")
async def folder_style_endpoint(body: FolderStyleIn) -> dict[str, Any]:
    """Color (palette key) and icon of a section — for everyone who uses the collection;
    if the row is missing, it is created (ADR-091). Invalid ⇒ 400 `INVALID_FOLDER_STYLE`."""
    return await set_folder_style(body.collection, body.path, body.color, body.icon)


@router.put("/order")
async def order_notes_endpoint(body: NoteOrderIn) -> dict[str, Any]:
    """Order and indentation of a section's pages — presentation, no new version."""
    return await order_notes(
        body.collection, body.folder, [item.model_dump() for item in body.items]
    )


@router.post("/move-block")
async def move_block_endpoint(body: BlockMoveIn) -> dict[str, Any]:
    """Move a page together with subpages into a section and place it there — one transaction
    (ADR-089). The caller must be allowed to change every moving page, otherwise none moves."""
    return await move_block(
        body.collection,
        body.ids,
        body.folder,
        [item.model_dump() for item in body.items],
        body.scope,
    )


class TaskToggleIn(BaseModel):
    line: int = Field(ge=0)
    text: str = Field(min_length=1, max_length=4000)
    done: bool = True


@router.get("/tasks")
async def tasks_endpoint(collection: str, folder: str | None = None) -> list[dict[str, Any]]:
    """Open `- [ ]` in all visible notes (ADR-068) — the notebook's task
    overview."""
    cleaned = (folder or "").strip("/ ") or None
    return await open_tasks(collection, cleaned)


@router.get("/proposals")
async def proposals_endpoint(
    collection: str,
    status: str | None = "open",
    document_id: uuid.UUID | None = None,
) -> list[dict[str, Any]]:
    """Change proposals (M1, ADR-057) — only on notes the caller sees.

    ``status=open`` (default) · ``accepted`` · ``rejected``; an empty ``status=`` returns all."""
    return await list_proposals(collection, status or None, document_id)


@router.get("/proposals/{proposal_id}")
async def proposal_endpoint(proposal_id: uuid.UUID) -> dict[str, Any]:
    """A proposal with current text, baseline and what accepting does."""
    return await get_proposal(proposal_id)


@router.put("/proposals/{proposal_id}")
async def proposal_edit_endpoint(proposal_id: uuid.UUID, body: ProposalEditIn) -> dict[str, Any]:
    """Edit the proposal — it is rebased onto the current state of the note in the process."""
    return await edit_proposal(proposal_id, body.body_md, body.reason)


@router.post("/proposals/{proposal_id}/accept")
async def proposal_accept_endpoint(proposal_id: uuid.UUID) -> dict[str, Any]:
    """Accept: writes through the normal save path into the note and confirms it."""
    return await accept_proposal(proposal_id)


@router.post("/proposals/{proposal_id}/reject")
async def proposal_reject_endpoint(
    proposal_id: uuid.UUID, body: ProposalRejectIn | None = None
) -> dict[str, Any]:
    return await reject_proposal(proposal_id, body.reason if body else None)


@router.post("/{document_id}/proposals", status_code=201)
async def propose_endpoint(document_id: uuid.UUID, body: ProposalIn) -> dict[str, Any]:
    """Propose a change to this note instead of creating a second note."""
    return await create_proposal(
        document_id,
        body.body_md,
        reason=body.reason,
        origin="human",
        sources=body.sources,
        base_version=body.base_version,
    )


class CommentIn(BaseModel):
    """A comment on a passage of text (ADR-088)."""

    body: str = Field(min_length=1, max_length=MAX_COMMENT_CHARS)
    # The commented passage verbatim; without it, the comment applies to the whole note.
    quote: str | None = Field(default=None, max_length=MAX_QUOTE_CHARS)
    # Reply to this comment — one level, there is no reply to a reply.
    parent_id: uuid.UUID | None = None


class CommentUpdateIn(BaseModel):
    """In each case only what comes along: change the text and/or resolve or reopen."""

    body: str | None = Field(default=None, min_length=1, max_length=MAX_COMMENT_CHARS)
    resolved: bool | None = None


@router.get("/{document_id}/comments")
async def comments_endpoint(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """The comments of a note, oldest first (ADR-088) — only if the note is visible.

    Every comment names what the caller may do with it (``can_edit``, ``can_resolve``)."""
    return await list_comments(document_id)


@router.post("/{document_id}/comments", status_code=201)
async def create_comment_endpoint(document_id: uuid.UUID, body: CommentIn) -> dict[str, Any]:
    """Comment on a passage of text or reply to a comment. Commenting is reading,
    not writing: it suffices to be allowed to read the note — its text stays untouched."""
    return await create_comment(document_id, body.body, quote=body.quote, parent_id=body.parent_id)


@router.put("/{document_id}/comments/{comment_id}")
async def update_comment_endpoint(
    document_id: uuid.UUID, comment_id: uuid.UUID, body: CommentUpdateIn
) -> dict[str, Any]:
    """Change the text (only the author) and/or resolve or reopen (author or whoever may write the
    note). ``PUT`` with a partial body as when saving a note."""
    return await update_comment(document_id, comment_id, body=body.body, resolved=body.resolved)


@router.delete("/{document_id}/comments/{comment_id}", status_code=204)
async def delete_comment_endpoint(document_id: uuid.UUID, comment_id: uuid.UUID) -> None:
    """Delete — the author or whoever may write the note; replies go with it."""
    await delete_comment(document_id, comment_id)


class StructureProposalIn(BaseModel):
    collection: str = Field(min_length=1)
    # The folder for which the proposal is made; empty = the whole scope.
    folder: str | None = Field(default=None, max_length=512)
    # Posten: {kind: move|tag|overview, note_ids, folder?, tag?, title?, intro?, reason}.
    items: list[dict[str, Any]] = Field(min_length=1, max_length=200)
    model: str | None = Field(default=None, max_length=200)


@router.get("/structure/material")
async def structure_material_endpoint(
    collection: str, folder: str | None = None, limit: int = Query(default=120, ge=1, le=120)
) -> dict[str, Any]:
    """The material for a structure proposal (Core ADR-081): per visible note in the folder title,
    folder, tags, headings and the beginning of the text."""
    return await structure_material(collection, folder, limit)


@router.post("/structure-proposals", status_code=201)
async def create_structure_proposal_endpoint(body: StructureProposalIn) -> dict[str, Any]:
    """File a structure proposal. Every item is checked; what does not fit is dropped and
    appears in `dropped`."""
    return await create_structure_proposal(body.collection, body.folder, body.items, body.model)


@router.get("/structure-proposals")
async def list_structure_proposals_endpoint(
    collection: str, folder: str | None = None, status: str | None = "open"
) -> list[dict[str, Any]]:
    return await list_structure_proposals(collection, folder, status or None)


@router.get("/structure-proposals/{proposal_id}")
async def get_structure_proposal_endpoint(proposal_id: uuid.UUID) -> dict[str, Any]:
    return await get_structure_proposal(proposal_id)


@router.post("/structure-proposals/{proposal_id}/items/{index}/accept")
async def accept_structure_item_endpoint(proposal_id: uuid.UUID, index: int) -> dict[str, Any]:
    """Adopt an item — via bulk action or creation; an overview only with the
    approval role."""
    return await decide_item(proposal_id, index, accept=True)


@router.post("/structure-proposals/{proposal_id}/items/{index}/reject")
async def reject_structure_item_endpoint(proposal_id: uuid.UUID, index: int) -> dict[str, Any]:
    return await decide_item(proposal_id, index, accept=False)


class TagRenameIn(BaseModel):
    collection: str = Field(min_length=1)
    old: str = Field(min_length=1, max_length=255)
    new: str = Field(min_length=1, max_length=255)
    # Only in this folder and below (scope of a notebook); empty = the whole scope.
    folder: str | None = Field(default=None, max_length=512)


class TagRemoveIn(BaseModel):
    collection: str = Field(min_length=1)
    tag: str = Field(min_length=1, max_length=255)
    folder: str | None = Field(default=None, max_length=512)


class BulkIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=BULK_MAX)
    action: Literal["move", "delete", "tag_add", "tag_remove", "steward"]
    folder: str | None = Field(default=None, max_length=512)
    tag: str | None = Field(default=None, max_length=255)
    steward_user: str | None = Field(default=None, max_length=190)
    steward_group: str | None = Field(default=None, max_length=190)
    # Scope of a notebook: notes outside stay untouched, things are only moved in.
    scope: str | None = Field(default=None, max_length=512)


@router.get("/tags")
async def tags_endpoint(collection: str, folder: str | None = None) -> list[dict[str, Any]]:
    """Every tag with the number of its visible notes (Core ADR-078)."""
    return await tag_overview(collection, folder)


@router.post("/tags/rename")
async def rename_tag_endpoint(body: TagRenameIn) -> dict[str, Any]:
    """Rename a tag — in the text of every note, nested ones too; if the new one already exists,
    both are merged. One portion per call: call again while `remaining` > 0."""
    return await rename_tag(body.collection, body.old, body.new, body.folder)


@router.post("/tags/remove")
async def remove_tag_endpoint(body: TagRemoveIn) -> dict[str, Any]:
    """Remove a tag — one portion per call, as with renaming."""
    return await remove_tag(body.collection, body.tag, body.folder)


@router.post("/bulk")
async def bulk_endpoint(body: BulkIn) -> dict[str, Any]:
    """The same change to up to 50 notes: move, trash, set or remove a tag, responsibility.
    Each note with its own permission check; `failed` names the rest."""
    return await bulk(
        body.ids,
        body.action,
        folder=body.folder,
        tag=body.tag,
        steward_user=body.steward_user,
        steward_group=body.steward_group,
        scope=body.scope,
    )


class ImportIn(BaseModel):
    collection: str = Field(min_length=1)
    # Name of the vault (usually the ZIP's file name) — yields the target folder `Import/<Name>`.
    name: str = Field(min_length=1, max_length=255)
    # Own target folder; empty = root of the scope.
    folder: str | None = Field(default=None, max_length=512)
    visibility: Literal["shared", "private"] = "shared"
    # Where the export comes from (ADR-082); “auto” detects it from the content.
    profile: Literal["auto", "obsidian", "notion", "logseq", "joplin", "evernote"] = "auto"


@router.post("/imports", status_code=201)
async def create_import_endpoint(body: ImportIn) -> dict[str, Any]:
    """Create an import (Core ADR-077). Then: upload parts (`/parts`), prepare
    (`/prepare`, in the background), read the preview, start (`/start`, in the background)."""
    return await create_import(
        body.collection, body.name, body.folder, body.visibility, body.profile
    )


@router.get("/imports")
async def list_imports_endpoint(collection: str) -> list[dict[str, Any]]:
    """This scope's own import runs, newest first."""
    return await list_imports(collection)


@router.get("/imports/{import_id}")
async def get_import_endpoint(import_id: uuid.UUID) -> dict[str, Any]:
    """State of a run: `status`, progress (`done`/`total`), preview, report."""
    return await get_import(import_id)


@router.post("/imports/{import_id}/parts")
async def add_import_part_endpoint(
    import_id: uuid.UUID, request: Request, index: int = Query(ge=0)
) -> dict[str, Any]:
    """A part of the ZIP (raw bytes, ≤ 8 MB), in order starting at 0."""
    data = await read_body_limited(request, PART_MAX_BYTES, "IMPORT_PART_TOO_LARGE", "Part")
    return await add_part(import_id, index, data)


@router.post("/imports/{import_id}/prepare")
async def prepare_import_endpoint(import_id: uuid.UUID) -> dict[str, Any]:
    """Finish uploading: unpack and compute the preview (in the background)."""
    return await prepare(import_id)


@router.post("/imports/{import_id}/start")
async def start_import_endpoint(import_id: uuid.UUID) -> dict[str, Any]:
    return await start(import_id)


@router.post("/imports/{import_id}/cancel")
async def cancel_import_endpoint(import_id: uuid.UUID) -> dict[str, Any]:
    """Stop a running import or discard one that has not started yet."""
    return await cancel(import_id)


@router.post("/imports/{import_id}/undo")
async def undo_import_endpoint(import_id: uuid.UUID) -> dict[str, Any]:
    """Move every note of this run to the trash."""
    return await undo(import_id)


class MergeIn(BaseModel):
    # The note that is dissolved — the one in the address stays.
    source_id: uuid.UUID
    # Baseline versions as the person saw them; one changed in the meantime → 409.
    target_version: int | None = None
    source_version: int | None = None


class ExtractIn(BaseModel):
    heading: str = Field(min_length=1, max_length=255)
    # Which of several identically worded headings (0 = the first).
    occurrence: int = Field(default=0, ge=0)
    # Title of the new note; empty = the heading.
    title: str | None = Field(default=None, max_length=255)
    version: int | None = None


@router.post("/{document_id}/merge")
async def merge_endpoint(document_id: uuid.UUID, body: MergeIn) -> dict[str, Any]:
    """Merge `source_id` into this note (Core ADR-079): text under a heading,
    title and aliases as aliases, tags, attachments, incoming links; the dissolved note
    goes to the trash."""
    return await merge_notes(
        document_id,
        body.source_id,
        target_version=body.target_version,
        source_version=body.source_version,
    )


@router.post("/{document_id}/extract", status_code=201)
async def extract_endpoint(document_id: uuid.UUID, body: ExtractIn) -> dict[str, Any]:
    """Split a section out as its own note (Core ADR-079); in its place there is a
    link, jumps to its headings point to the new note."""
    return await extract_note(
        document_id,
        body.heading,
        occurrence=body.occurrence,
        title=body.title,
        version=body.version,
    )


class MoveCollectionIn(BaseModel):
    collection: str = Field(min_length=1)
    # Folder in the target scope; omitted = same path as before, "" = top level.
    folder: str | None = Field(default=None, max_length=512)
    version: int | None = None
    # Only say which links would point nowhere afterwards — change nothing.
    preview: bool = False


@router.post("/{document_id}/move-collection")
async def move_collection_endpoint(
    document_id: uuid.UUID, body: MoveCollectionIn
) -> dict[str, Any]:
    """Move the note to another scope (Core ADR-080): identifier, versions and
    attachments move along, embedding is redone. Links end at the scope boundary — what then points
    nowhere is named by `outgoing_unresolved` and `incoming_left`, with `preview` already
    beforehand."""
    return await move_to_collection(
        document_id, body.collection, folder=body.folder, version=body.version, preview=body.preview
    )


@router.get("/{document_id}")
async def get_endpoint(document_id: uuid.UUID) -> dict[str, Any]:
    return await read_note(document_id)


@router.put("/{document_id}")
async def update_endpoint(document_id: uuid.UUID, body: NoteUpdateIn) -> dict[str, Any]:
    return await update_note(
        document_id,
        body.body_md,
        body.title,
        body.folder,
        body.base_version,
        body.visibility,
        ai_assisted=body.ai_assisted is True,
    )


@router.get("/{document_id}/revisions")
async def revisions_endpoint(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """History of a note, newest first."""
    return await list_note_revisions(document_id)


@router.get("/{document_id}/revisions/{version}")
async def revision_endpoint(document_id: uuid.UUID, version: int) -> dict[str, Any]:
    """One past state — two of these are what a diff view compares."""
    return await get_note_revision(document_id, version)


@router.post("/{document_id}/revisions/{version}/restore")
async def restore_revision_endpoint(document_id: uuid.UUID, version: int) -> dict[str, Any]:
    """Bring a past state back as a new version (history is never rewritten)."""
    return await restore_note_revision(document_id, version)


@router.delete("/{document_id}", status_code=204)
async def delete_endpoint(document_id: uuid.UUID, permanent: bool = False) -> None:
    """Move to the trash; `?permanent=true` erases the note and its history for good."""
    await delete_note(document_id, permanent)


@router.post("/{document_id}/review")
async def review_endpoint(document_id: uuid.UUID) -> dict[str, Any]:
    """Confirm a note as still valid — without changing it (K9)."""
    return await review_note(document_id)


@router.post("/{document_id}/approve")
async def approve_endpoint(document_id: uuid.UUID) -> dict[str, Any]:
    """Release an agent-authored draft: it becomes retrievable and counts as confirmed.

    Until now this existed only behind the admin key — which meant the human half of the
    human-AI cycle was reserved for the operator."""
    return await approve_note(document_id)


@router.get("/{document_id}/attachments")
async def list_attachments_endpoint(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """A note's attachments (K8) — only if the note is visible."""
    return await list_attachments(document_id)


@router.post("/mail", status_code=201)
async def file_mail_endpoint(
    request: Request,
    collection: str,
    folder: str = "",
    visibility: str = "private",
    filename: str = "",
    scope: str | None = None,
) -> dict[str, Any]:
    """File a mail (`.eml` or Outlook `.msg`, raw bytes in the body) as a note (ADR-090):
    subject as title, header as properties, attachments as attachments, the original alongside. If
    the same mail is already filed visibly, no second note is created (`duplicate: true`).
    Default “only for me” — a mail carries third-party data."""
    data = await read_body_limited(request, MAX_ATTACHMENT_BYTES, "MAIL_TOO_LARGE", "Mail")
    return await file_mail(
        collection,
        data,
        filename=filename,
        folder=folder,
        visibility=visibility,
        scope=scope,
    )


@router.post("/{document_id}/attachments", status_code=201)
async def add_attachment_endpoint(
    document_id: uuid.UUID, request: Request, filename: str
) -> dict[str, Any]:
    """Attach a file to a note. Raw bytes in the body, MIME in the `Content-Type`.

    Raw instead of multipart, because the Core does not serve forms but an API: one call, one
    body, no parser detour."""
    mime = (request.headers.get("content-type") or "").split(";")[0].strip()
    # Abort instead of first reading everything and then measuring (ADR-038) — the limit is the same
    # one
    # that `add_attachment` checks once more afterwards.
    data = await read_body_limited(
        request, MAX_ATTACHMENT_BYTES, "ATTACHMENT_TOO_LARGE", "Attachment"
    )
    return await add_attachment(document_id, filename, mime, data)


@router.get("/attachments/{attachment_id}")
async def attachment_meta_endpoint(attachment_id: uuid.UUID) -> dict[str, Any]:
    """Metadata of an attachment without the bytes — for a list or a preview decision."""
    return await get_attachment(attachment_id)


@router.get("/attachments/{attachment_id}/content")
async def attachment_content_endpoint(attachment_id: uuid.UUID) -> Response:
    """The bytes of an attachment — via the permission on its **note**, not via the identifier.

    `Cache-Control: private`: the response depends on the requester, a shared cache must not
    keep it for the next one (lesson from audit finding S-03)."""
    data, mime, filename = await read_attachment(attachment_id)
    return Response(
        content=data,
        media_type=mime,
        headers={
            "Cache-Control": "private, max-age=3600",
            # `inline` with file name: display where possible, and the right name when saving.
            "Content-Disposition": f'inline; filename="{filename}"',
        },
    )


@router.delete("/attachments/{attachment_id}", status_code=204)
async def delete_attachment_endpoint(attachment_id: uuid.UUID) -> None:
    await delete_attachment(attachment_id)


@router.post("/{document_id}/restore")
async def restore_endpoint(document_id: uuid.UUID) -> dict[str, Any]:
    return await restore_note(document_id)


class LinkIn(BaseModel):
    #: Title of the note being referenced — it must exist and be visible.
    title: str = Field(min_length=1, max_length=500)
    #: `mention`: the first mention becomes a link; `see_also`: append under “Siehe auch” (see
    #: also).
    mode: str = "see_also"


@router.get("/{document_id}/unlinked-mentions")
async def unlinked_mentions_endpoint(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """Other notes whose title appears freely in the text, without a link (M6, ADR-060)."""
    return await unlinked_mentions(document_id)


@router.post("/{document_id}/tasks/toggle")
async def toggle_task_endpoint(document_id: uuid.UUID, body: TaskToggleIn) -> dict[str, Any]:
    """Check off or open a task — only if the line still reads that way (otherwise 409
    `TASK_CHANGED`); saved like any change, with version and write permission."""
    return await toggle_task(document_id, body.line, body.text, body.done)


@router.post("/{document_id}/links")
async def insert_link_endpoint(document_id: uuid.UUID, body: LinkIn) -> dict[str, Any]:
    """Set a link with one click — written under a lock like the quick capture."""
    return await insert_link(document_id, body.title, body.mode)


@router.put("/{document_id}/stewardship")
async def set_stewardship_endpoint(document_id: uuid.UUID, body: StewardshipIn) -> dict[str, Any]:
    """Responsibility and review deadline on the note (M5, ADR-061) — no new version, the text
    stays untouched."""
    return await set_stewardship(
        document_id, body.steward_user, body.steward_group, body.review_interval_days
    )


@router.post("/{document_id}/stewardship/claim")
async def claim_stewardship_endpoint(document_id: uuid.UUID) -> dict[str, Any]:
    """“Ich kümmere mich darum” (I'll take care of it) — the caller becomes responsible."""
    return await claim_stewardship(document_id)


@router.get("/{document_id}/link-suggestions")
async def link_suggestions_endpoint(document_id: uuid.UUID) -> list[dict[str, Any]]:
    await read_note(document_id)  # visibility check before suggesting neighbours
    return await suggest_links(document_id)
