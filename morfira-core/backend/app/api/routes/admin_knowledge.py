"""Admin CRUD for collections, processing rules and data sources,
plus the retrieval tester (query a collection, inspect hits/scores)."""

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.crypto import get_crypto
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Collection, DataSource, ProcessingRule
from app.knowledge.embedder_identity import EmbedderTarget
from app.knowledge.migration import (
    assert_embedder_change_allowed,
    assert_embedder_loaded,
    assert_no_running_migration,
    cancel_migration,
    is_semantic,
    list_migrations,
    preview_migration,
    probe_embedder,
    start_migration,
)

_admin_deps = [
    Depends(require_admin_key),
    Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
]

collections_router = APIRouter(prefix="/collections", tags=["admin"], dependencies=_admin_deps)
rules_router = APIRouter(prefix="/rules", tags=["admin"], dependencies=_admin_deps)
sources_router = APIRouter(prefix="/sources", tags=["admin"], dependencies=_admin_deps)
retrieval_router = APIRouter(prefix="/retrieval-test", tags=["admin"], dependencies=_admin_deps)
notes_router = APIRouter(prefix="/notes", tags=["admin"], dependencies=_admin_deps)


# --- Collections ---


class CollectionIn(BaseModel):
    name: str
    embedder_plugin: str
    embedding_dim: int = Field(gt=0, le=16000)
    embedder_options: dict[str, Any] = Field(default_factory=dict)
    chunk_size: int = 512
    chunk_overlap: int = 50
    active: bool = True


class CollectionPatch(BaseModel):
    embedder_plugin: str | None = None
    embedding_dim: int | None = Field(default=None, gt=0, le=16000)
    embedder_options: dict[str, Any] | None = None
    chunk_size: int | None = None
    chunk_overlap: int | None = None
    active: bool | None = None


class MigrationTargetIn(BaseModel):
    """The embedder a collection should move to (ADR-022)."""

    embedder_plugin: str = Field(min_length=1)
    embedding_dim: int = Field(gt=0, le=16000)
    # None as well as {}: a form field left empty arrives as null.
    embedder_options: dict[str, Any] | None = None
    # Only compute the preview (dimension probe, chunks, tokens, cost) — the Console's form uses
    # this to show what a migration costs before the operator starts it.
    dry_run: bool = False

    def target(self) -> EmbedderTarget:
        return EmbedderTarget(
            self.embedder_plugin, dict(self.embedder_options or {}), self.embedding_dim
        )


class EmbedderProbeIn(BaseModel):
    embedder_plugin: str = Field(min_length=1)
    embedder_options: dict[str, Any] = Field(default_factory=dict)


def _collection_out(row: Collection) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "embedder_plugin": row.embedder_plugin,
        "embedder_options": row.embedder_options or {},
        "embedding_dim": row.embedding_dim,
        "chunk_size": row.chunk_size,
        "chunk_overlap": row.chunk_overlap,
        "active": row.active,
    }


@collections_router.get("")
async def list_collections() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(Collection).order_by(Collection.name))).scalars()
        return [_collection_out(row) for row in rows]


@collections_router.post("", status_code=201)
async def create_collection(body: CollectionIn) -> dict[str, Any]:
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(Collection).where(Collection.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "COLLECTION_EXISTS", f"Collection '{body.name}' already exists")
        # A collection points only to an embedder that the core has loaded (ADR-023).
        assert_embedder_loaded(body.embedder_plugin)
        row = Collection(**body.model_dump())
        session.add(row)
        await session.commit()
        return _collection_out(row)


@collections_router.put("/{collection_id}")
async def update_collection(collection_id: uuid.UUID, body: CollectionPatch) -> dict[str, Any]:
    async with get_session_factory()() as session:
        row = await session.get(Collection, collection_id)
        if row is None:
            raise ApiError(404, "COLLECTION_NOT_FOUND", f"Collection {collection_id} not found")
        changes = body.model_dump(exclude_unset=True)
        # First: does this embedder exist at all? (ADR-023) Then: may it be changed?
        # `.get` and not `in`: an explicit `null` in the body would otherwise end up in the check.
        if changes.get("embedder_plugin"):
            assert_embedder_loaded(changes["embedder_plugin"])
        # A filled collection changes its embedder only through a migration (ADR-022).
        await assert_embedder_change_allowed(row, changes)
        for attr, value in changes.items():
            setattr(row, attr, value)
        await session.commit()
        return _collection_out(row)


@collections_router.delete("/{collection_id}", status_code=204)
async def delete_collection(collection_id: uuid.UUID) -> None:
    await assert_no_running_migration(collection_id)
    async with get_session_factory()() as session:
        row = await session.get(Collection, collection_id)
        if row is None:
            raise ApiError(404, "COLLECTION_NOT_FOUND", f"Collection {collection_id} not found")
        await session.delete(row)
        await session.commit()


@collections_router.post("/embedder-probe")
async def embedder_probe(body: EmbedderProbeIn) -> dict[str, Any]:
    """Ask an embedder which dimension it really produces — nobody should have to know that."""
    dim = await probe_embedder(body.embedder_plugin, body.embedder_options)
    return {"embedding_dim": dim, "semantic": is_semantic(body.embedder_plugin)}


@collections_router.post("/{collection_id}/migrations/preview")
async def migration_preview(collection_id: uuid.UUID, body: MigrationTargetIn) -> dict[str, Any]:
    """Chunks, characters, estimated tokens and — when the model has a price — the cost of moving
    this collection to another embedder. Embeds one probe text, nothing else."""
    return await preview_migration(collection_id, body.target())


@collections_router.post("/{collection_id}/migrations", status_code=202, response_model=None)
async def migration_start(
    collection_id: uuid.UUID, body: MigrationTargetIn
) -> dict[str, Any] | JSONResponse:
    """Re-embed everything aside, then switch at once (ADR-022). Retrieval keeps working on the old
    vectors until the switch. ``dry_run`` answers with the preview only and starts nothing."""
    if body.dry_run:
        preview = await preview_migration(collection_id, body.target())
        return JSONResponse(status_code=200, content={"status": "preview", "preview": preview})
    return await start_migration(collection_id, body.target())


@collections_router.get("/{collection_id}/migrations")
async def migration_list(collection_id: uuid.UUID) -> list[dict[str, Any]]:
    return await list_migrations(collection_id)


@collections_router.post("/{collection_id}/migrations/{migration_id}/cancel", status_code=202)
async def migration_cancel(collection_id: uuid.UUID, migration_id: uuid.UUID) -> dict[str, Any]:
    return await cancel_migration(collection_id, migration_id)


# --- Processing rules ---


class RuleIn(BaseModel):
    name: str
    action: str  # filter|enrich|weight
    match: dict[str, Any] = Field(default_factory=dict)
    params: dict[str, Any] = Field(default_factory=dict)
    order_index: int = 0
    active: bool = True


def _rule_out(row: ProcessingRule) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "action": row.action,
        "match": row.match or {},
        "params": row.params or {},
        "order_index": row.order_index,
        "active": row.active,
    }


@rules_router.get("")
async def list_rules() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (
            await session.execute(select(ProcessingRule).order_by(ProcessingRule.order_index))
        ).scalars()
        return [_rule_out(row) for row in rows]


@rules_router.post("", status_code=201)
async def create_rule(body: RuleIn) -> dict[str, Any]:
    if body.action not in ("filter", "enrich", "weight"):
        raise ApiError(400, "INVALID_ACTION", "action must be filter, enrich or weight")
    async with get_session_factory()() as session:
        row = ProcessingRule(**body.model_dump())
        session.add(row)
        await session.commit()
        return _rule_out(row)


@rules_router.delete("/{rule_id}", status_code=204)
async def delete_rule(rule_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(ProcessingRule, rule_id)
        if row is None:
            raise ApiError(404, "RULE_NOT_FOUND", f"Rule {rule_id} not found")
        await session.delete(row)
        await session.commit()


# --- Data sources ---


class SourceIn(BaseModel):
    name: str
    collection: str  # collection name
    plugin: str
    config: dict[str, Any] = Field(default_factory=dict)
    secret: dict[str, Any] | None = None  # write-only; stored Fernet-encrypted, never echoed
    sync_interval_minutes: int | None = None
    active: bool = True


def _source_out(row: DataSource) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "collection_id": str(row.collection_id),
        "plugin": row.plugin,
        "config": row.config or {},
        "has_secret": row.secret_encrypted is not None,
        "sync_interval_minutes": row.sync_interval_minutes,
        "last_sync": row.last_sync.isoformat() if row.last_sync else None,
        "active": row.active,
    }


@sources_router.get("")
async def list_sources() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(DataSource).order_by(DataSource.name))).scalars()
        return [_source_out(row) for row in rows]


@sources_router.post("", status_code=201)
async def create_source(body: SourceIn) -> dict[str, Any]:
    async with get_session_factory()() as session:
        collection = (
            await session.execute(select(Collection).where(Collection.name == body.collection))
        ).scalar_one_or_none()
        if collection is None:
            raise ApiError(404, "COLLECTION_NOT_FOUND", f"Unknown collection '{body.collection}'")
        existing = (
            await session.execute(select(DataSource).where(DataSource.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "SOURCE_EXISTS", f"Source '{body.name}' already exists")
        row = DataSource(
            name=body.name,
            collection_id=collection.id,
            plugin=body.plugin,
            config=body.config,
            secret_encrypted=(
                get_crypto().encrypt(json.dumps(body.secret)) if body.secret else None
            ),
            sync_interval_minutes=body.sync_interval_minutes,
            active=body.active,
        )
        session.add(row)
        await session.commit()
        return _source_out(row)


@sources_router.delete("/{source_id}", status_code=204)
async def delete_source(source_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(DataSource, source_id)
        if row is None:
            raise ApiError(404, "SOURCE_NOT_FOUND", f"Source {source_id} not found")
        await session.delete(row)
        await session.commit()


# --- Retrieval tester ---


class RetrievalTestIn(BaseModel):
    collection: str
    query: str
    top_k: int | None = None
    max_distance: float | None = None
    principal: list[str] | None = None  # simulate an end user's groups → ACL enforcement


@retrieval_router.post("")
async def retrieval_test(body: RetrievalTestIn) -> dict[str, Any]:
    """Run a retrieval against a collection and expose hits with scores.

    Pass `principal` (a list of group/principal tokens) to test mirrored-ACL document
    permissioning; omit it for an unrestricted retrieval."""
    from app.knowledge.retriever import retrieve

    principal_tokens = frozenset(body.principal) if body.principal is not None else None
    result = await retrieve(
        body.collection,
        body.query,
        body.top_k,
        body.max_distance,
        principal_tokens=principal_tokens,
        # A test by administration is no answer: neither evidence nor gap (M3, ADR-059).
        record_usage=False,
    )
    return {
        "context": result.context,
        "sources": result.sources,
        "hits": [
            {
                "title": hit.title,
                "uri": hit.uri,
                "distance": round(hit.distance, 4),
                "score": round(hit.score, 4),
                "weight": hit.weight,
                "content": hit.content[:500],
            }
            for hit in result.hits
        ],
    }


# --- Notes (Wissensgraph W1) ---


class NoteIn(BaseModel):
    collection: str
    title: str
    body_md: str = ""
    acl: list[str] | None = None


@notes_router.post("", status_code=201)
async def create_note(body: NoteIn) -> dict[str, Any]:
    from app.knowledge.notes import save_note

    return await save_note(body.collection, body.title, body.body_md, body.acl)


@notes_router.get("")
async def list_notes(
    collection: str, tag: str | None = None, drafts: bool = False
) -> list[dict[str, Any]]:
    """Notes of a collection. `drafts=true` lists the review queue instead — agent-authored
    proposals, which are deliberately absent from the normal listing (K9)."""
    from app.knowledge.notes import list_notes as _list

    return await _list(collection, tag, drafts=drafts)


@notes_router.get("/graph")
async def notes_graph(collection: str) -> dict[str, Any]:
    from app.knowledge.notes import graph

    return await graph(collection)


@notes_router.get("/{document_id}")
async def get_note(document_id: uuid.UUID) -> dict[str, Any]:
    from app.knowledge.notes import get_note as _get

    return await _get(document_id)


@notes_router.get("/{document_id}/link-suggestions")
async def link_suggestions(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """Auto-link suggestions: similar notes not yet linked (the human confirms by linking)."""
    from app.knowledge.notes import suggest_links

    return await suggest_links(document_id)


@notes_router.delete("/{document_id}", status_code=204)
async def delete_note(document_id: uuid.UUID) -> None:
    from app.knowledge.notes import delete_note as _delete

    await _delete(document_id)


@notes_router.post("/{document_id}/approve")
async def approve_note(document_id: uuid.UUID) -> dict[str, Any]:
    """Approve an agent-authored note draft → embed + link it (makes it live/retrievable)."""
    from app.knowledge.notes import approve_note as _approve

    return await _approve(document_id)


class VaultIn(BaseModel):
    collection: str
    directory: str  # a folder of .md files (Obsidian-compatible vault)


@notes_router.post("/export")
async def export_vault(body: VaultIn) -> dict[str, Any]:
    """Export the collection as an Obsidian-compatible vault (K12): `<Ordner>/<Titel>.md` plus
    the attachments under `_attachments/<notiz-slug>/`. Git-versionierbar, ohne Lock-in."""
    from app.knowledge.notes_vault import export_vault as _export

    return await _export(body.collection, body.directory)


@notes_router.post("/import/preview")
async def preview_import(body: VaultIn) -> dict[str, Any]:
    """What an import would do, **without** doing it (K12): new, changed (with line balance and
    excerpt) and unchanged files — plus the notes that exist only in the knowledge base
    (`only_in_knowledge`, they are **never** deleted) and the files that are not UTF-8
    (`unreadable`, they are skipped).

    The administration import overwrites notes of the same title; the preview shows beforehand which
    ones.
    Users import via `/api/v1/notes/imports` (ADR-077) — that only creates new ones."""
    from app.knowledge.notes_vault import preview_import as _preview

    return await _preview(body.collection, body.directory)


@notes_router.post("/import")
async def import_vault(body: VaultIn) -> dict[str, Any]:
    """Import a vault (K12): every `.md` becomes a note, the relative path the folder, every
    embed an attachment — `![[datei]]` **and** the Markdown form `![alt](datei)` that every
    export from another tool writes; it is normalized to `![[datei]]` in the process, because
    only this form is resolved in the editor.

    The title is determined by `title:` from the front matter, otherwise the file name — the file
    name is
    regularly the version mangled by the file system. `[[Links]]` to the old file name
    are carried along.

    The report counts and **names**: `skipped` (unresolvable or inadmissible attachments),
    `renamed` (title collision), `retitled` (title came from the front matter)."""
    from app.knowledge.notes_vault import import_vault as _import

    return await _import(body.collection, body.directory)
