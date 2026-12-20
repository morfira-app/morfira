"""ORM models (Phase 1: settings + api_log).

Tables live in the `core` schema via the connection search_path —
models stay schema-agnostic so tests can run against SQLite.
"""

import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    event,
    false,
    func,
    inspect,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

JsonDict = JSON().with_variant(JSONB(), "postgresql")


class Base(DeclarativeBase):
    pass


class Setting(Base):
    """Runtime configuration (ADR-003). Seeded at startup, edited via admin API."""

    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[str] = mapped_column(Text)
    value_type: Mapped[str] = mapped_column(String(10), default="str")  # str|int|float|bool|json
    description: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(String(50), default="general", index=True)
    # The value the seed provides — the way back if someone has tampered with it. It belongs
    # to the code and is caught up on every seed run; `value` belongs to the operator and stays.
    default_value: Mapped[str] = mapped_column(Text, default="")
    # What the number counts in (days, seconds, characters …). Empty where there is no unit.
    unit: Mapped[str] = mapped_column(String(30), default="")
    # Provision (K7): a setting can mark itself as secret — then the API only
    # delivers THAT it is set. Today none carries a secret; only the mechanism was missing.
    is_secret: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Plugin(Base):
    """Plugin registry (ADR-001). The DB is the leading source;
    plugin.json files are documentation."""

    __tablename__ = "plugins"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    version: Mapped[str] = mapped_column(String(20), default="0.1.0")
    type: Mapped[str] = mapped_column(String(30))  # contract type, see pluginkernel.contracts
    module_path: Mapped[str] = mapped_column(String(255))
    entrypoint: Mapped[str] = mapped_column(String(100))
    config: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    # Credentials that a plugin needs (K7) — separate from the settings that an
    # operator must be able to see and change.
    secret_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Static AST security-scan report (N7, ADR-016); refreshed at registration/reload.
    security_findings: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ApiLog(Base):
    """Request log written by the logging middleware (failure-tolerant)."""

    __tablename__ = "api_log"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    route: Mapped[str] = mapped_column(String(255))
    method: Mapped[str] = mapped_column(String(10))
    status_code: Mapped[int] = mapped_column(Integer)
    duration_ms: Mapped[int] = mapped_column(Integer)
    principal: Mapped[str | None] = mapped_column(String(50), nullable=True)
    tokens_in: Mapped[int | None] = mapped_column(Integer, nullable=True)
    tokens_out: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class AuditLog(Base):
    """Who changed what when (migration 0033, audit S-14).

    Separate from `api_log`: that is a request log with a retention period and without reference to
    intent. Here only the **modifying** admin request appears — but completely, because the
    middleware writes it and no route can forget it. A trigger blocks changes."""

    __tablename__ = "audit_log"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    actor: Mapped[str | None] = mapped_column(String(100), nullable=True)
    method: Mapped[str] = mapped_column(String(10))
    route: Mapped[str] = mapped_column(String(255))
    status_code: Mapped[int] = mapped_column(Integer)
    detail: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class LlmModel(Base):
    """Model registry: LLMs available through the gateway. API keys are
    stored Fernet-encrypted (write-only via admin API)."""

    __tablename__ = "llm_models"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    provider: Mapped[str] = mapped_column(String(50), default="litellm")  # llm_provider plugin
    litellm_model: Mapped[str] = mapped_column(String(200))
    api_base: Mapped[str | None] = mapped_column(String(255), nullable=True)
    api_key_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    capabilities: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    temperature_default: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Price per 1k tokens in euros (`usage.COST_CURRENCY`, ADR-071); NULL = no price maintained.
    cost_per_1k_in: Mapped[float | None] = mapped_column(Float, nullable=True)
    cost_per_1k_out: Mapped[float | None] = mapped_column(Float, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    # PII protection (ADR-050): the admin's setting, `NULL` = default from
    # `api_base`/`litellm_model`
    # or from the classification (external ⇒ `pseudonymize`). Migration 0046.
    data_location: Mapped[str | None] = mapped_column(String(20), nullable=True)
    pii_action: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # Bilder/PDFs an ein externes Modell (ADR-051): `NULL` = Vorgabe `block`. Mig. 0047.
    file_action: Mapped[str | None] = mapped_column(String(20), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Collection(Base):
    """Knowledge collection: own embedder, dimension and chunking params
    (ADR-006). Vector storage is handled by the VectorStore (per-dimension
    partition tables on PostgreSQL)."""

    __tablename__ = "collections"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    embedder_plugin: Mapped[str] = mapped_column(String(100))
    embedder_options: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    embedding_dim: Mapped[int] = mapped_column(Integer)
    chunk_size: Mapped[int] = mapped_column(Integer, default=512)
    chunk_overlap: Mapped[int] = mapped_column(Integer, default=50)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class DataSource(Base):
    """External data source attached to a collection (data_source plugin)."""

    __tablename__ = "data_sources"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100), unique=True)
    plugin: Mapped[str] = mapped_column(String(100))  # data_source plugin name
    config: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    # Fernet-encrypted JSON of secret config (e.g. {"password": ...}); merged into config at sync
    # time so authenticated connectors (IMAP, …) never keep credentials in plaintext config.
    secret_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    sync_interval_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_sync: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Last failure of the scheduled sync (K4). Display **and** debouncing: `sync.failed` is
    # only reported when the error changes — like `plugins.last_error`/`mcp_servers.last_error`.
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Document(Base):
    """Ingested document; duplicate detection via content_hash."""

    __tablename__ = "documents"
    __table_args__ = (UniqueConstraint("collection_id", "uri", name="ux_documents_collection_uri"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    source_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("data_sources.id", ondelete="SET NULL"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(255))
    uri: Mapped[str] = mapped_column(String(512))
    # Authored note source (markdown); NULL for ingested documents (W1 — Wissensgraph).
    body_md: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Note tags from YAML frontmatter (W5); NULL for ingested documents.
    tags: Mapped[list[str] | None] = mapped_column(JsonDict, nullable=True)
    # Typed frontmatter fields beyond tags (K11): `frist: 2027-03-01`, `status: offen`.
    # Values keep their YAML type — all-strings would make every later comparison
    # and sort guesswork. Carries the filtered views ("alle offenen Entscheidungen").
    properties: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict, server_default="{}")
    content_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending|processed|failed
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)
    # Mirrored source ACL: list of allowed principal/group tokens. NULL/empty = public (everyone);
    # retrieval drops documents whose ACL excludes the requesting principal's tokens.
    acl: Mapped[list[str] | None] = mapped_column(JsonDict, nullable=True)
    # Authoring end user of a note (ADR-018); NULL for ingested documents. A personal note pairs
    # this with acl=["user:<owner>"], so the existing ACL check already keeps it private.
    owner: Mapped[str | None] = mapped_column(String(200), nullable=True, index=True)
    # Folder path of a note ("Projekte/2026"); NULL = collection root. Derived hierarchy — folders
    # are not their own rows, exactly like a file system (K3).
    folder: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # Trash (K3): set = in the bin. The row and its incoming links survive, the chunks do not, so
    # a deleted note stops being retrievable but can be restored.
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    # Who wrote this — "human" or "agent" (K9). Survives approval on purpose: approving says "may
    # be read", not "a person wrote it". Without that distinction, agent output that once passed a
    # review becomes indistinguishable from human knowledge, and the next agent reads it as fact.
    origin: Mapped[str] = mapped_column(String(20), default="human", server_default="human")
    # Text a model wrote went into this note — taken over from the writing aid, or an accepted
    # proposal of an agent (ADR-124). Next to `origin`, not a third value of it: `origin` says who
    # wrote the note, this says a model wrote along. Once set it stays; the API cannot clear it.
    ai_assisted: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # "Last confirmed as still valid" (K9) — the maintenance state, not the modification date:
    # reviewing a note that needs no change must still count as care.
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # Who looks after the note (M5, ADR-061) — an ACL attribute: `user:<name>` or a
    # group. NULL = no own statement, the folder's default applies (`NoteFolderPolicy`).
    steward: Mapped[str | None] = mapped_column(String(200), nullable=True, index=True)
    # Own review deadline in days; NULL = the folder's default, otherwise the general deadline.
    review_interval_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Order in the folder, set by hand (notebook, ADR-067); NULL = after the ordered ones, by
    # title. Presentation, not content: changing it creates no version.
    position: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Indentation as a subpage (0–2, as in OneNote) — likewise only presentation.
    indent: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # The import run the note stems from (Core ADR-077) — so that “Import rückgängig” (undo import)
    # hits exactly these notes. NULL = created by hand, by agent or through the administration
    # import.
    import_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("note_imports.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class NoteFolder(Base):
    """A section that exists even **without** a note (notebook, ADR-067).

    Folders stay derived (K3): a note with `folder = "Kunden/Meier"` needs no row.
    This table holds only what the path alone cannot — an empty section and the
    order of the sections — and color and icon (ADR-091). Renaming moves notes, rows and
    folder defaults together."""

    __tablename__ = "note_folders"
    __table_args__ = (UniqueConstraint("collection_id", "path", name="ux_note_folders"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    path: Mapped[str] = mapped_column(String(512))
    position: Mapped[float | None] = mapped_column(Float, nullable=True)
    #: Palette key (`blau`) and icon (`<set>:<name>` or emoji) — presentation for everyone who uses
    #: the collection (ADR-091). Checked in `note_structure.clean_color`/`clean_icon`.
    color: Mapped[str | None] = mapped_column(String(32), nullable=True)
    icon: Mapped[str | None] = mapped_column(String(100), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class NoteFolderPolicy(Base):
    """Default for responsibility and review deadline of a folder (M5, ADR-061).

    Folders are not rows of their own (K3) — the default hangs on the path, `""` stands for the
    whole
    scope. Applies to every note below it that carries no own statement; the nearest
    folder wins. Read, not copied into the notes: a changed default takes effect immediately,
    and a moved note gets that of its new folder."""

    __tablename__ = "note_folder_policies"
    __table_args__ = (UniqueConstraint("collection_id", "folder", name="ux_note_folder_policies"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    folder: Mapped[str] = mapped_column(String(512), default="")
    steward: Mapped[str | None] = mapped_column(String(200), nullable=True)
    review_interval_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Chunk(Base):
    """Chunk content + metadata. The `embedding` JSON column is the SQLite
    test fallback; on PostgreSQL vectors live in per-dimension partition
    tables managed by the VectorStore (ADR-006)."""

    __tablename__ = "chunks"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    content: Mapped[str] = mapped_column(Text)
    meta: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    weight: Mapped[float] = mapped_column(Float, default=1.0)
    # 0-based position in the source text. Explicit because incremental re-embedding (K7a) keeps
    # unchanged rows, so creation time no longer reflects the order.
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    embedding: Mapped[list[float] | None] = mapped_column(JSON, nullable=True)
    # Fingerprint of the embedder that produced this chunk's vector (ADR-022). A vector is only
    # comparable with vectors of the same embedder; the incremental re-embedding reuses a vector
    # only when this matches the collection's current fingerprint. NULL = stored before
    # fingerprints existed, treated as current.
    embedding_space: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CollectionMigration(Base):
    """An embedder migration of one collection (ADR-022): build the new vectors aside, then switch.

    The target lives here and not on the collection until the switch — retrieval keeps using the
    old embedder while the new vectors are built. ``status``: running | done | failed | cancelled |
    interrupted (the process ended while it ran; nothing was switched)."""

    __tablename__ = "collection_migrations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    target_embedder_plugin: Mapped[str] = mapped_column(String(100))
    target_embedder_options: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    target_embedding_dim: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="running")
    total: Mapped[int] = mapped_column(Integer, default=0)
    done: Mapped[int] = mapped_column(Integer, default=0)
    # Chunks that arrived while the new vectors were built and got theirs after the switch.
    caught_up: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class NoteImport(Base):
    """An import run of a user (Core ADR-077): an uploaded vault as ZIP.

    ``status``: uploading → preparing → ready → running → done | failed | cancelled | interrupted;
    ``undone`` after “Import rückgängig” (undo import), ``discarded`` for a discarded upload. The
    run
    belongs to whoever created it (``owner``), like the notes it writes. ``preview`` is
    the preview from preparing, ``report`` the run's report — the same shape as with the
    administration import."""

    __tablename__ = "note_imports"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    owner: Mapped[str | None] = mapped_column(String(200), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(255))
    folder: Mapped[str] = mapped_column(String(512), default="")
    visibility: Mapped[str] = mapped_column(String(20), default="shared")
    # Import profile (ADR-082): auto | obsidian | notion | logseq — “auto” detects the source.
    profile: Mapped[str] = mapped_column(String(20), default="auto", server_default="auto")
    status: Mapped[str] = mapped_column(String(20), default="uploading")
    parts: Mapped[int] = mapped_column(Integer, default=0)
    bytes_received: Mapped[int] = mapped_column(BigInteger, default=0)
    total: Mapped[int] = mapped_column(Integer, default=0)
    done: Mapped[int] = mapped_column(Integer, default=0)
    preview: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    report: Mapped[dict[str, Any] | None] = mapped_column(JsonDict, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    undone_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class StructureProposal(Base):
    """A structure proposal for a folder (Core ADR-081): items that a human accepts
    or rejects one by one — move, set tag, create overview note.

    Unlike a change proposal (``note_proposals``, ADR-057), an item concerns many
    notes or creates a new one; it is therefore not a text against a baseline text but an
    instruction that on acceptance runs through the normal paths (bulk action, create). ``items``
    holds per item kind, notes, target, reasoning and decision. ``status``: open | closed (all
    items decided)."""

    __tablename__ = "structure_proposals"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    folder: Mapped[str] = mapped_column(String(512), default="")
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    origin: Mapped[str] = mapped_column(String(20), default="agent")
    author: Mapped[str | None] = mapped_column(String(200), nullable=True)
    model: Mapped[str | None] = mapped_column(String(200), nullable=True)
    items: Mapped[list[Any]] = mapped_column(JsonDict, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class NoteAlias(Base):
    """Another name under which a ``[[link]]`` hits a note (Core ADR-076).

    Derived from ``aliases:`` in the frontmatter and set anew on every save
    (``_process_note``) — the text is the truth, the table only the index, so that the
    resolution of a link remains a query instead of a run over all properties.

    **No unique over the collection:** an alias is not an identity. Two notes may carry
    the same one; a note's title always wins, among several carriers a
    fixed order decides (live before deleted, then by title)."""

    __tablename__ = "note_aliases"
    __table_args__ = (
        UniqueConstraint("document_id", "alias", name="ux_note_aliases_document_alias"),
        Index("ix_note_aliases_collection_alias", "collection_id", "alias"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE")
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    alias: Mapped[str] = mapped_column(String(255))


class DocumentLink(Base):
    """Wikilink edge between notes/documents (W1 — Wissensgraph). ``to_document_id`` NULL = dangling
    link (target not yet created); resolved when the target note appears. Backlinks = reverse."""

    __tablename__ = "document_links"
    __table_args__ = (
        UniqueConstraint("from_document_id", "to_title", name="ux_document_links_from_title"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    from_document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    to_document_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), nullable=True, index=True
    )
    to_title: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class NoteFindingDismissal(Base):
    """A gardener finding that a human has dismissed (ADR-042) — “no duplicate”, “may
    stand alone”, “gap is intended”.

    The gardener itself writes nothing else. Without this row, a checked false alarm would
    be in the report again on every run, and a report that repeats the same twenty rows every day
    is no longer read. ``other_key`` is the second half of the finding: for a
    duplicate the identifier of the other note (the pair ordered so that it stays one row), for
    a gap the missing title, otherwise empty."""

    __tablename__ = "note_finding_dismissals"
    __table_args__ = (
        UniqueConstraint(
            "collection_id", "kind", "note_id", "other_key", name="ux_note_finding_dismissals"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(20))
    note_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    other_key: Mapped[str] = mapped_column(String(255), default="")
    dismissed_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class NoteContradictionCheck(Base):
    """The judgment on a section pair that the content gardener's prefilter found
    (knowledge expansion M7, ADR-062).

    The key is the **content** of both sections (`pair_key`), not their identifier: the judgment
    applies to exactly these two versions. If someone changes a page, the key no longer matches
    — the old judgment silently drops out of the report and the pair is asked anew. That way the
    gardener does not report the same on every run although a model has judged.
    ``verdict`` is `none` (no contradiction), `contradiction` or `outdated`; for `outdated`
    ``outdated_note_id`` names the page that is presumably out of date."""

    __tablename__ = "note_contradiction_checks"
    __table_args__ = (
        UniqueConstraint("collection_id", "pair_key", name="ux_note_contradiction_checks"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    pair_key: Mapped[str] = mapped_column(String(64))
    note_a_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    note_b_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    heading_a: Mapped[str] = mapped_column(String(512), default="")
    heading_b: Mapped[str] = mapped_column(String(512), default="")
    verdict: Mapped[str] = mapped_column(String(20))
    outdated_note_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    subject: Mapped[str] = mapped_column(String(200), default="")
    reason: Mapped[str] = mapped_column(Text, default="")
    confidence: Mapped[str] = mapped_column(String(10), default="")
    model: Mapped[str] = mapped_column(String(200), default="")
    checked_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ProcessingRule(Base):
    """Post-chunking rule: filter, enrich or weight chunks."""

    __tablename__ = "processing_rules"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100))
    match: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    action: Mapped[str] = mapped_column(String(20))  # filter|enrich|weight
    params: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Setup(Base):
    """Composition unit (ADR-002): mode + model + prompts + collections
    (+ tools/skills/MCP in Phase 6, root agent in Phase 7 — additive).
    Exposed as its own endpoint /api/v1/x/{slug}."""

    __tablename__ = "setups"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    slug: Mapped[str] = mapped_column(String(100), unique=True)
    name: Mapped[str] = mapped_column(String(100))
    mode: Mapped[str] = mapped_column(String(20), default="rag")
    model_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("llm_models.id", ondelete="SET NULL"), nullable=True
    )
    root_agent_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="SET NULL"), nullable=True
    )
    config: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    variables: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)  # template vars
    auth_mode: Mapped[str] = mapped_column(String(20), default="api_key")  # api_key|public
    rate_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class SetupPrompt(Base):
    """Prompt block of a setup (type-sorted: system→context→example→constraint)."""

    __tablename__ = "setup_prompts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    setup_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("setups.id", ondelete="CASCADE"), index=True
    )
    type: Mapped[str] = mapped_column(String(20))
    content: Mapped[str] = mapped_column(Text)
    order_index: Mapped[int] = mapped_column(Integer, default=0)


class SetupCollection(Base):
    """Knowledge collection assignment of a setup (RAG access scope)."""

    __tablename__ = "setup_collections"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    setup_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("setups.id", ondelete="CASCADE"), index=True
    )
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE")
    )
    top_k: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_distance: Mapped[float | None] = mapped_column(Float, nullable=True)


class Agent(Base):
    """Multi-level agent (ADR-008): self-referential hierarchy, fully
    DB-parameterized. Soft-deleted (audit relevance)."""

    __tablename__ = "agents"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    parent_agent_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="SET NULL"), nullable=True, index=True
    )
    model_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("llm_models.id", ondelete="SET NULL"), nullable=True
    )
    profile_md: Mapped[str] = mapped_column(Text, default="")  # role/responsibility
    playbook_md: Mapped[str | None] = mapped_column(Text, nullable=True)  # working instructions
    # ACE: inactive playbook draft from the Reflector→Curator loop, awaiting human approval.
    playbook_suggestion: Mapped[str | None] = mapped_column(Text, nullable=True)
    variables: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)  # template vars
    temperature: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_iterations: Mapped[int] = mapped_column(Integer, default=5)
    max_tokens_per_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # N3: optional JSON schema the final answer must match (structured output; empty = free text).
    output_schema: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    routing_keywords: Mapped[list[Any]] = mapped_column(JsonDict, default=list)
    pre_search: Mapped[bool] = mapped_column(Boolean, default=False)
    heartbeat_cron: Mapped[str | None] = mapped_column(String(100), nullable=True)  # Phase 8
    heartbeat_enabled: Mapped[bool] = mapped_column(Boolean, default=False)  # Phase 8
    reflection_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    last_heartbeat_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    #: When the schedule was last armed (switched on, resumed, reactivated, cron changed). The
    #: first run comes at the next slot after it, not at once (ADR-115). Set only by
    #: :func:`_arm_schedules` — runtime state, like ``last_heartbeat_at``.
    heartbeat_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    #: ADR-085: paused = accepts no new run, heartbeat rests, configuration and place in
    #: the hierarchy remain (unlike ``active=false``, which takes the agent out of the registry).
    paused: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    #: ADR-085: who is responsible for this agent (username of a person in Morfira) — required
    #: as soon as it runs without humans (heartbeat), and in the record of every run and every
    #: approval.
    responsible: Mapped[str | None] = mapped_column(String(200), nullable=True)
    #: ADR-086: belongs to an app (slug in Morfira) — its managers maintain it. Empty = instance.
    app_slug: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    #: ADR-086: release per variable for callers (step, element, person):
    #: ``{"<var>": {"mode": "fixed"|"choice"|"free", "choices": [...]}}`` — without an entry fixed.
    param_policy: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    #: ADR-086: template from which people may derive their personal agent.
    is_template: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    template_of: Mapped[str | None] = mapped_column(String(100), nullable=True)
    #: ADR-086: personal agent of this person (Morfira username), at most 90 days.
    owner: Mapped[str | None] = mapped_column(String(200), nullable=True, index=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    #: ADR-093: the owner's own instruction — the only thing in a personal agent's prompt
    #: that does not come from the template. Own column instead of a prompt block, so that “theirs”
    #: and “template” do not have to be told apart by a position in a list.
    personal_instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class AgentQuestion(Base):
    """ADR-117: an agent asks the person responsible for it and ends its run; the answer starts a
    follow-up run that knows the question. Asked by a root run, never by a personal agent."""

    __tablename__ = "agent_questions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="CASCADE"), index=True
    )
    #: The run that asked — and ended with the question.
    run_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    question: Mapped[str] = mapped_column(Text)
    #: Answers to choose from (two to five); empty = free text.
    choices: Mapped[list[Any]] = mapped_column(JsonDict, default=list)
    #: Who is asked: the agent's responsible person at the time of asking.
    asked_of: Mapped[str] = mapped_column(String(200))
    #: On whose behalf the asking run ran (``None`` = schedule, event, administration).
    started_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    #: The task of the asking run — the follow-up run continues it.
    task: Mapped[str] = mapped_column(Text, default="")
    #: ADR-102: the asking run had read foreign text — the follow-up is tainted as well.
    tainted: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    #: open | answered | expired | withdrawn
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    answered_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    #: The run the answer started.
    followup_run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ApprovalRule(Base):
    """Approval rule (ADR-087, ADR-009 stage 2): approves an action of **one** agent with
    **one** tool if the arguments meet the conditions — at most
    ``max_per_day`` per day. The approval remains a row in ``approvals``."""

    __tablename__ = "approval_rules"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    agent: Mapped[str] = mapped_column(String(100), index=True)
    tool: Mapped[str] = mapped_column(String(200))
    conditions: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    max_per_day: Mapped[int] = mapped_column(Integer, default=10)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AgentPrompt(Base):
    __tablename__ = "agent_prompts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="CASCADE"), index=True
    )
    type: Mapped[str] = mapped_column(String(20))
    content: Mapped[str] = mapped_column(Text)
    order_index: Mapped[int] = mapped_column(Integer, default=0)


class AgentTool(Base):
    __tablename__ = "agent_tools"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="CASCADE"), index=True
    )
    tool_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("tool_definitions.id", ondelete="CASCADE")
    )
    config_override: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    #: ADR-085: require approval also for a read-only/internally writing tool — only
    #: tightening; an ``external_write`` tool needs it anyway.
    require_approval: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class AgentMcpServer(Base):
    """MCP server assignment of an agent (ADR-085): all discovered tools of the server —
    also those that join after the assignment."""

    __tablename__ = "agent_mcp_servers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="CASCADE"), index=True
    )
    server_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("mcp_servers.id", ondelete="CASCADE")
    )


class AgentSkill(Base):
    __tablename__ = "agent_skills"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="CASCADE"), index=True
    )
    skill_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("skills.id", ondelete="CASCADE"))


class AgentCollection(Base):
    __tablename__ = "agent_collections"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="CASCADE"), index=True
    )
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE")
    )


class PersonMemory(Base):
    """A person's memory (ADR-097): hangs on them, not on an agent, and carries its origin per
    entry. The personal assistant reads and writes here; specialist agents stay
    with ``agent_memory``."""

    __tablename__ = "person_memory"
    # The hot path: the person's snapshot, once per run of their assistant.
    __table_args__ = (
        Index("ix_person_memory_owner", "owner"),
        Index("ix_person_memory_source_ref", "source_ref"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    # Login name — like ``agents.owner`` and ``agent_memory.user_key``.
    owner: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(20), default="user_pref")
    content: Mapped[str] = mapped_column(Text)
    importance: Mapped[float] = mapped_column(Float, default=1.0)
    # confirmed: applies and is in the prompt · proposed: a proposal that the person first confirms.
    status: Mapped[str] = mapped_column(String(20), default="confirmed")
    # Origin: run (assistant's run) | person (written/changed themselves) | migrated.
    source_kind: Mapped[str] = mapped_column(String(20), default="person")
    # For ``run`` the run's identifier — by which Morfira deletes “everything from this
    # conversation”.
    source_ref: Mapped[str | None] = mapped_column(String(200), nullable=True)
    source_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # The person's words from which the entry arose.
    evidence: Mapped[str | None] = mapped_column(Text, nullable=True)
    # For a condensation proposal the identifiers of the entries it replaces (ADR-100).
    replaces: Mapped[list[str] | None] = mapped_column(JsonDict, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AgentMemory(Base):
    """Persistent agent memory (frozen snapshot per run; embedding column
    follows with semantic memory search). Owned by one person or, with ``user_key`` NULL, by the
    agent itself (ADR-024)."""

    __tablename__ = "agent_memory"
    # Carries the one query in the hot path: the snapshot per agent and human, once per run.
    __table_args__ = (Index("ix_agent_memory_agent_user", "agent_id", "user_key"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="CASCADE"), index=True
    )
    # Whom the entry belongs to (login name of the end user, ADR-024). NULL means agent-wide: what
    # arises without identity — heartbeat, autonomy, administration — applies to everyone. A run
    # under
    # an identity, on the other hand, always writes personally, so that one person's preference
    # never lands in
    # the prompt of another.
    user_key: Mapped[str | None] = mapped_column(String(200), nullable=True, index=True)
    # Memory type: knowledge|user_pref|episodic|procedural|semantic.
    kind: Mapped[str] = mapped_column(String(20), default="knowledge")
    content: Mapped[str] = mapped_column(Text)
    # Relevance weight: higher = retrieved first into the prompt, kept longest (dynamic forgetting).
    importance: Mapped[float] = mapped_column(Float, default=1.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AgentRun(Base):
    """Execution log per agent invocation (root and sub-agent runs)."""

    __tablename__ = "agent_runs"
    #: ADR-113: "the runs of these agents in this period" is the question of every activity and
    #: metrics read. With the two single-column indexes PostgreSQL walked the whole period once
    #: per agent (spike V1, 100 000 runs).
    __table_args__ = (Index("ix_agent_runs_agent_id_created_at", "agent_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    agent_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("agents.id", ondelete="CASCADE"), index=True
    )
    #: Values: ``app.agents.run_values.RUN_TRIGGERS`` (ADR-113).
    trigger: Mapped[str] = mapped_column(String(20), default="chat")
    question: Mapped[str] = mapped_column(Text, default="")
    answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    agent_path: Mapped[list[Any]] = mapped_column(JsonDict, default=list)
    tokens_in: Mapped[int] = mapped_column(Integer, default=0)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    #: Values: ``app.agents.run_values.RUN_STATUSES`` (ADR-113).
    status: Mapped[str] = mapped_column(String(20), default="ok")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    #: ADR-113: why the loop ended (``stop``, ``max_iterations``, ``loop_detected``, …). NULL = the
    #: run failed or was cancelled, or was booked before migration 0078.
    finish_reason: Mapped[str | None] = mapped_column(String(40), nullable=True)
    #: ADR-113: did the answer match the agent's output schema. NULL = no schema (or no answer).
    output_valid: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    #: ADR-113: tool calls of this level including its sub-agents. NULL = before migration 0078.
    tool_calls: Mapped[int | None] = mapped_column(Integer, nullable=True)
    #: ADR-114: a dry run — real model, real reads, nothing changed. Its tokens are real (budget and
    #: cost count them); the figures of an agent leave it out.
    dry_run: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    #: ADR-116: the run this one follows — repeated with a changed task (trigger as usual) or
    #: continued after the answer to a question (trigger ``answer``). Only on a root run.
    previous_run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    #: ADR-119: was the result of use — +1 or -1 from the person who started the run; NULL = no
    #: feedback. Counted per agent, never per person (E5); ``rated_by`` is the record, not a figure.
    rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    rated_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    rated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    #: Origin and identifier of the call (ADR-071, migration 0055): ``apps`` = Morfira counts it
    #: itself,
    #: otherwise an own run of the Core (``heartbeat``, ``mcp:<access>``, ``internal:<origin>``,
    #: ``admin``, ``api``). NULL = booked before migration 0055, origin unknown.
    source: Mapped[str | None] = mapped_column(String(120), nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    #: ADR-085: responsible person of the root agent at the time of the run.
    responsible: Mapped[str | None] = mapped_column(String(200), nullable=True)
    #: ADR-086: who started the run (person from Morfira), if a person started it.
    started_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class CouncilRun(Base):
    """Transcript of a council run (ADR-020) — one run, one row.

    The same shape as ``agent_runs``, and for the same reason: a run must be provable even if
    the caller carries no session. ``chat_history`` alone does not support that — a setup run lands
    there
    only if a ``session_id`` came along, and the effectiveness of the council budget would otherwise
    hang on that.

    ``protocol`` holds the complete raw data (individual voices per round, consensus/dissent,
    failures). They are the reason this table exists: they answer “how did the
    answer come about”, and that question only ever arises afterwards.
    """

    __tablename__ = "council_runs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    setup_slug: Mapped[str] = mapped_column(String(100), index=True)
    question: Mapped[str] = mapped_column(Text, default="")
    answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    process_type: Mapped[str] = mapped_column(String(30), default="parallel")
    rounds_run: Mapped[int] = mapped_column(Integer, default=0)
    member_count: Mapped[int] = mapped_column(Integer, default=0)
    failed_count: Mapped[int] = mapped_column(Integer, default=0)
    consensus: Mapped[float | None] = mapped_column(Float, nullable=True)
    tokens_in: Mapped[int] = mapped_column(Integer, default=0)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0)
    cost: Mapped[float] = mapped_column(Float, default=0.0)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="ok")  # ok|partial|error
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    protocol: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    #: Origin and identifier of the call (ADR-071, migration 0055): ``apps`` = Morfira counts it
    #: itself,
    #: otherwise an own run of the Core (``heartbeat``, ``mcp:<access>``, ``internal:<origin>``,
    #: ``admin``, ``api``). NULL = booked before migration 0055, origin unknown.
    source: Mapped[str | None] = mapped_column(String(120), nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class McpServer(Base):
    """Configured MCP server; `transport` maps to the connector plugin
    `mcp_<transport>` (ADR-007). Auth headers are stored encrypted."""

    __tablename__ = "mcp_servers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    transport: Mapped[str] = mapped_column(String(20))  # stdio|http|<custom>
    endpoint: Mapped[str | None] = mapped_column(String(255), nullable=True)
    command: Mapped[str | None] = mapped_column(String(255), nullable=True)
    args: Mapped[list[Any]] = mapped_column(JsonDict, default=list)
    env: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    # The secret part of the environment (K7): for stdio servers the target system's API key
    # is there. Write-only like `data_sources.secret_encrypted`; merged in
    # `core/secret_config.effective_config`.
    env_secret_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    auth_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)  # headers JSON
    config: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    #: ADR-094: works **on behalf of** — the Core names on every call the person for whom the
    #: run runs (`X-End-User`), and does not call at all without a person. The server thereby
    #: carries no
    #: own access to a human's data.
    forward_end_user: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    #: ADR-118: an agent's toolbox that **Morfira** set up over the bridge
    #: (`/agents/{name}/toolbox`) — Morfira's own MCP endpoint with an access of the app. The Core
    #: believes its proposal mark (`morfira/vorlage`) like that of a server on behalf: a proposal
    #: waits for approval in the app, not a second time in the Core. Set only by that route,
    #: cleared as soon as anyone changes where the server points or how it signs in.
    morfira_toolbox: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class McpToolCache(Base):
    """Discovered MCP tools per server (refreshed by the discover endpoint)."""

    __tablename__ = "mcp_tools_cache"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    server_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("mcp_servers.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text, default="")
    input_schema: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    discovered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class ToolDefinition(Base):
    """Tool catalog (ADR-007): plugin tools are synced from loaded plugins,
    MCP tools created by discovery. Setups/agents assign catalog entries."""

    __tablename__ = "tool_definitions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    kind: Mapped[str] = mapped_column(String(10), default="plugin")  # plugin|mcp
    plugin: Mapped[str | None] = mapped_column(String(100), nullable=True)
    mcp_server_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("mcp_servers.id", ondelete="CASCADE"), nullable=True, index=True
    )
    mcp_tool: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # Approval requirement on the catalog entry (migration 0032, audit S-07). Set only for MCP rows
    # —
    # plugin tools carry their category in the spec, and two truths would be worse than one.
    category: Mapped[str | None] = mapped_column(String(20), nullable=True)
    #: ADR-085: category tightened by the admin; the stricter of declaration and
    #: tightening is effective — nothing can loosen it.
    category_override: Mapped[str | None] = mapped_column(String(20), nullable=True)
    #: ADR-105: the result brings no third-party text into the run (catalog of a server on behalf
    #: of).
    clean_result: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    description: Mapped[str] = mapped_column(Text, default="")
    parameters_schema: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    default_config: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SetupTool(Base):
    """Tool assignment of a setup."""

    __tablename__ = "setup_tools"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    setup_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("setups.id", ondelete="CASCADE"), index=True
    )
    tool_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("tool_definitions.id", ondelete="CASCADE")
    )
    config_override: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Skill(Base):
    """Reusable capability building block (prompt items, examples, tool refs)."""

    __tablename__ = "skills"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    description: Mapped[str] = mapped_column(Text, default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class SkillItem(Base):
    __tablename__ = "skill_items"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    skill_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("skills.id", ondelete="CASCADE"), index=True
    )
    type: Mapped[str] = mapped_column(String(20))  # prompt|example|tool_ref
    content: Mapped[str] = mapped_column(Text)
    order_index: Mapped[int] = mapped_column(Integer, default=0)


class SetupSkill(Base):
    __tablename__ = "setup_skills"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    setup_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("setups.id", ondelete="CASCADE"), index=True
    )
    skill_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("skills.id", ondelete="CASCADE"))


class SetupMcpServer(Base):
    """MCP server assignment: all discovered tools of the server are
    available to the setup."""

    __tablename__ = "setup_mcp_servers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    setup_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("setups.id", ondelete="CASCADE"), index=True
    )
    server_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("mcp_servers.id", ondelete="CASCADE")
    )


class ToolExecution(Base):
    """Tool invocation log (redacted args; agent run reference in Phase 7)."""

    __tablename__ = "tool_executions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    setup_slug: Mapped[str | None] = mapped_column(String(100), nullable=True)
    run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    tool_name: Mapped[str] = mapped_column(String(100))
    args_redacted: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    status: Mapped[str] = mapped_column(String(10), default="ok")  # ok|error
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class Message(Base):
    """Async agent↔agent / human↔agent communication (ADR-009)."""

    __tablename__ = "messages"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    sender: Mapped[str] = mapped_column(String(100))
    recipient: Mapped[str] = mapped_column(String(100), index=True)
    subject: Mapped[str] = mapped_column(String(200), default="")
    body: Mapped[str] = mapped_column(Text)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class Task(Base):
    """Task pool with status transitions (ADR-009)."""

    __tablename__ = "tasks"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    created_by: Mapped[str] = mapped_column(String(100))
    assigned_to: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    result: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Contact(Base):
    """Known recipients (agents + humans)."""

    __tablename__ = "contacts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    kind: Mapped[str] = mapped_column(String(10), default="human")  # agent|human
    address: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Approval(Base):
    """Approval workflow for external writes (ADR-009): soft-deleted,
    every status change is audit-logged."""

    __tablename__ = "approvals"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    requester: Mapped[str] = mapped_column(String(100))
    action_type: Mapped[str] = mapped_column(String(50))
    payload: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    # pending|approved|dispatching|uncertain|rejected|executed|failed|expired
    # (dispatching: ADR-036; uncertain: ADR-106 — execution interrupted, a human checks)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    decided_by: Mapped[str | None] = mapped_column(String(100), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    executed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    #: ADR-106: since when the execution has been running — after the deadline its outcome is
    #: uncertain.
    dispatched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    result: Mapped[str | None] = mapped_column(Text, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class NotificationChannel(Base):
    """Notifier plugin instance subscribed to events ('*' = all)."""

    __tablename__ = "notification_channels"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    plugin: Mapped[str] = mapped_column(String(100))  # notifier plugin name
    config: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    # The webhook URL of a Slack/Teams channel is a bearer equivalent — it belongs here,
    # not in the visible `config` (K7).
    secret_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    events: Mapped[list[Any]] = mapped_column(JsonDict, default=list)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EventLog(Base):
    """Every core event that `emit_event` has sent (ADR-073, migration 0056).

    Until here an event vanished as soon as `emit_event` returned: if there was no channel and
    no rule — the normal case on the instance —, nobody had ever seen it, not even an
    approval request. Morfira fetches the rows via `GET /v1/morfira/events` and delivers them
    itself. The identifier is a running number:
    it is the pickup mark, and a number orders without a clock. Retention via
    `event_log_retention_days` (cleanup)."""

    __tablename__ = "event_log"

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True
    )
    event: Mapped[str] = mapped_column(String(100), index=True)
    payload: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class EventRule(Base):
    """Declarative event → action rule (v1 action: create_task)."""

    __tablename__ = "event_rules"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    event: Mapped[str] = mapped_column(String(100), index=True)
    action: Mapped[str] = mapped_column(String(20), default="create_task")
    params: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ConfigVersion(Base):
    """Generic save snapshots with uniform restore semantics (setups;
    agents/skills follow in Phase 7)."""

    __tablename__ = "config_versions"
    __table_args__ = (
        UniqueConstraint("entity_type", "entity_id", "version", name="ux_config_versions_entity"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    entity_type: Mapped[str] = mapped_column(String(30))
    entity_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    version: Mapped[int] = mapped_column(Integer)
    snapshot: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    created_by: Mapped[str | None] = mapped_column(String(100), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ChatHistory(Base):
    """Chat messages per session (gateway). Embedding column follows with
    the session_search tool (Phase 6) — additive migrations."""

    __tablename__ = "chat_history"
    # “Whom does this session belong to” is the question before every harvest (ADR-026).
    __table_args__ = (Index("ix_chat_history_session_user", "session_id", "end_user"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    session_id: Mapped[str] = mapped_column(String(100), index=True)
    #: Under whose identity the exchange arose (ADR-018). NULL = without identity: administration,
    #: system run, foreign access — only an unrestricted principal harvests from it.
    end_user: Mapped[str | None] = mapped_column(String(200), nullable=True)
    role: Mapped[str] = mapped_column(String(20))
    content: Mapped[str] = mapped_column(Text)
    model: Mapped[str | None] = mapped_column(String(100), nullable=True)
    tokens_in: Mapped[int | None] = mapped_column(Integer, nullable=True)
    tokens_out: Mapped[int | None] = mapped_column(Integer, nullable=True)
    #: Where this exchange's usage is **booked**, if not here (ADR-039, migration 0043):
    #: `agent_runs` or `council_runs`. An agent or council setup writes its run
    #: itself — with the real model and the real cost; the row here holds the conversation
    #: (and the tokens for the display and the MCP access's budget), but does not count again for
    #: the global budget. NULL = this row is the booking.
    usage_logged_in: Mapped[str | None] = mapped_column(String(20), nullable=True)
    #: Origin and identifier of the call (ADR-071, migration 0055): ``apps`` = Morfira counts it
    #: itself,
    #: otherwise an own run of the Core (``heartbeat``, ``mcp:<access>``, ``internal:<origin>``,
    #: ``admin``, ``api``). NULL = booked before migration 0055, origin unknown.
    source: Mapped[str | None] = mapped_column(String(120), nullable=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
        index=True,
    )


class Feedback(Base):
    """End-user feedback on a gateway/agent message (rating + optional comment).

    Used for the monitoring feedback evaluation; references a chat message by id
    without a hard FK so feedback survives history cleanup."""

    __tablename__ = "feedback"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    message_id: Mapped[str] = mapped_column(String(100), index=True)
    session_id: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    setup_slug: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    rating: Mapped[int] = mapped_column(Integer)  # -1 (down) | 1 (up), or 1..5
    category: Mapped[str | None] = mapped_column(String(50), nullable=True)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    #: The evidence note to which feedback on a knowledge answer refers (M2,
    #: ADR-058), and its section. Without a foreign key like `message_id`: the feedback should
    #: survive
    #: the note's deletion, it is evaluation, not a component.
    document_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True, index=True)
    heading: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class PromptTemplate(Base):
    """Named, reusable prompt building block (ADR-012). Referenced from setup
    and agent prompts via the include syntax ``{{> name}}`` and rendered through
    the template engine with the variable catalog."""

    __tablename__ = "prompt_templates"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    description: Mapped[str] = mapped_column(String(255), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class PromptTemplateVersion(Base):
    """Snapshot of a prompt template's state — one per save, so edits are auditable and any prior
    version can be restored (the prompt half of the LLMOps loop)."""

    __tablename__ = "prompt_template_versions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    template_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("prompt_templates.id", ondelete="CASCADE"), index=True
    )
    version: Mapped[int] = mapped_column(Integer)  # 1-based, monotonic per template
    description: Mapped[str] = mapped_column(String(255), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ApiKey(Base):
    """DB-managed API key (ADR-010). The key is stored **hashed** (SHA-256,
    not reversible — unlike provider secrets) with a set of scopes; the
    plaintext is shown once on creation and never again. Soft-deleted on
    revocation to keep an audit trail."""

    __tablename__ = "api_keys"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100))
    key_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    scopes: Mapped[list[Any]] = mapped_column(JsonDict, default=list)
    #: ACL groups of this access (migration 0034). Relevant only for keys with the `mcp` scope:
    #: they determine which documents a foreign consumer sees. The permissions thus hang on the
    #: key (operator configuration) instead of on a header (caller's claim).
    principal_groups: Mapped[list[Any]] = mapped_column(JsonDict, default=list)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Budget(Base):
    """Daily cost/token budget for a scope (global or a named agent), with
    warn-threshold alerting and optional enforcement (ADR-013). Usage is
    derived from agent_runs / chat_history — no separate counter table."""

    __tablename__ = "budgets"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    scope_type: Mapped[str] = mapped_column(String(20), default="global")  # global|agent
    scope_ref: Mapped[str | None] = mapped_column(String(100), nullable=True)  # agent name
    limit_cost: Mapped[float | None] = mapped_column(Float, nullable=True)  # EUR / day
    limit_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)  # tokens / day
    warn_pct: Mapped[int] = mapped_column(Integer, default=80)
    enforce: Mapped[bool] = mapped_column(Boolean, default=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    # Debounce: highest alert state emitted on last_alert_date (ok|warning|exhausted).
    last_alert_state: Mapped[str] = mapped_column(String(20), default="ok")
    last_alert_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class EvalDataset(Base):
    """A named set of evaluation cases (LLMOps eval loop — run a setup, score the outputs)."""

    __tablename__ = "eval_datasets"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    description: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EvalCase(Base):
    """One evaluation case: an input and an optional expected substring (case-insensitive)."""

    __tablename__ = "eval_cases"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    dataset_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("eval_datasets.id", ondelete="CASCADE"), index=True
    )
    input: Mapped[str] = mapped_column(Text)
    expected: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EvalRun(Base):
    """An evaluation run of a dataset against a setup; aggregates per-case results."""

    __tablename__ = "eval_runs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    dataset_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("eval_datasets.id", ondelete="CASCADE"), index=True
    )
    setup_slug: Mapped[str] = mapped_column(String(100))
    evaluator: Mapped[str] = mapped_column(String(30), default="contains")  # contains|llm_judge|…
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending|done|failed
    score: Mapped[float | None] = mapped_column(Float, nullable=True)  # mean case score in [0,1]
    total: Mapped[int] = mapped_column(Integer, default=0)
    passed_count: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class EvalResult(Base):
    """Per-case outcome within a run — a denormalized snapshot (survives case edits)."""

    __tablename__ = "eval_results"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    run_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("eval_runs.id", ondelete="CASCADE"), index=True
    )
    case_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("eval_cases.id", ondelete="SET NULL"), nullable=True
    )
    input: Mapped[str] = mapped_column(Text)
    output: Mapped[str] = mapped_column(Text)
    expected: Mapped[str | None] = mapped_column(Text, nullable=True)
    passed: Mapped[bool] = mapped_column(Boolean)
    score: Mapped[float] = mapped_column(Float, default=0.0)  # 0..1 from the evaluator
    rationale: Mapped[str | None] = mapped_column(Text, nullable=True)  # judge explanation
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Span(Base):
    """OTel-shaped trace span, stored in-house (sovereign tracing — no external collector).

    The internal steps of a request (gateway → retrieval → llm → tool) link via trace_id/parent_id
    into a tree that the admin API drills into; the OpenTelemetry-compatible shape keeps an OTLP
    export additive. `created_at` is the span's end time; `duration_ms` its wall time."""

    __tablename__ = "spans"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)  # span_id
    trace_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(30), default="internal")  # request|llm|retrieval|tool
    status: Mapped[str] = mapped_column(String(20), default="ok")  # ok|error
    attributes: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class NoteAttachment(Base):
    """A file attached to a note (K8): metadata here, bytes over the attachment store.

    Deliberately **not** a blob column — an image belongs where every other file lives, so backup,
    size and operations follow the same paths. `stored_name` is a uuid4 and never derived from the
    upload name: a path taken from user input is a traversal waiting to happen, and an enumerable
    handle in a serving path was exactly audit finding S-03 in Apps.

    Access is decided by the **note's** visibility (ADR-018), not by knowing this row's id."""

    __tablename__ = "note_attachments"
    __table_args__ = (
        # One name per note: `![[bild.png]]` has to resolve to exactly one file.
        UniqueConstraint("document_id", "filename", name="ux_note_attachments_document_filename"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    filename: Mapped[str] = mapped_column(String(255))
    stored_name: Mapped[str] = mapped_column(String(255), index=True)
    mime_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(Integer)
    created_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class NoteProposal(Base):
    """A change proposal **on** a note (knowledge expansion M1, Core ADR-057).

    Until here agent, gardener and harvest created an improvement as a **second note**
    (“<Title> – Vorschlag”); after approval there were two notes on the same topic. A
    proposal is therefore not a document (no sections, no search, no graph) but a
    row with a reference: when accepted, it changes the note via ``update_note`` — version,
    links and embedding go along.

    ``base_body_md`` holds the text against which the proposal was made. The version number alone
    does not
    support that: rewriting incoming links changes the text without a new version, and an
    approved draft has none at all. Whether a proposal is outdated is decided by comparison
    with the current text."""

    __tablename__ = "note_proposals"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    base_version: Mapped[int] = mapped_column(Integer, default=0)
    base_body_md: Mapped[str] = mapped_column(Text)
    body_md: Mapped[str] = mapped_column(Text)
    # Why — without a reason a proposal is a claim.
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    # human | agent | harvest — the same question as `Document.origin` (K9): where does it come
    # from?
    origin: Mapped[str] = mapped_column(String(20), default="human")
    author: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # Evidence as document URIs, checked against the existing data as with the harvest.
    sources: Mapped[list[str]] = mapped_column(JsonDict, default=list)
    # open | accepted | rejected
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    decided_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    accepted_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class NoteComment(Base):
    """A comment on a passage of text in a note (Core ADR-088).

    The comment lies **beside** the text: ``documents.body_md`` stays untouched, no marker in the
    Markdown. It hangs at its place via ``quote`` — the commented wording. If someone changes
    the passage, the UI no longer finds the quote and shows the comment without a place;
    it is not lost.

    ``parent_id`` makes a reply of it — exactly **one** level: a conversation is a list
    under a comment, not a tree. The conversation is resolved (``resolved_at``/``resolved_by``),
    that is, the comment without ``parent_id``.

    The **note** decides access (ADR-018), not the comment's identifier — as with
    attachments and proposals. A later ``tenant_id`` would come in additively (ADR-004)."""

    __tablename__ = "note_comments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), index=True
    )
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("note_comments.id", ondelete="CASCADE"), nullable=True, index=True
    )
    # Username — a comment without an author is none (no NULL, unlike proposals,
    # which an agent also creates without a person).
    author: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    # The commented passage verbatim; without it, the comment applies to the whole note.
    quote: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Set only if the **text** was changed — “edited” is a statement about the content,
    # resolving does not change it. Hence no `onupdate`.
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by: Mapped[str | None] = mapped_column(String(200), nullable=True)


class CleanupRun(Base):
    """A run of the retention cleanup (K9) — so that it becomes visible that cleaning happens.

    Until here a run left **one conditional log line** and nothing else: `if
    any(counts.values())`. A run that found nothing to delete was indistinguishable from a run that
    did not
    take place at all — and a failed one (the loop catches and keeps running)
    likewise. “It is quiet” and “it is dead” looked the same.

    That is why **every** run is written, even the one with all zeros. Shape like
    ``CollectionMigration``: status, counters, error text, start and end.
    ``status``: running | done | failed. ``trigger``: schedule | manual.
    """

    __tablename__ = "cleanup_runs"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    status: Mapped[str] = mapped_column(String(20), default="running")
    trigger: Mapped[str] = mapped_column(String(20), default="schedule")
    # Deleted rows per table, as `run_cleanup()` returns them anyway.
    counts: Mapped[dict[str, Any]] = mapped_column(JsonDict, default=dict)
    removed_total: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class NoteCitation(Base):
    """How many answers a note has backed, per day (knowledge expansion M3a, ADR-059).

    Counted in ``retrieve()`` — the one place through which every answer path (gateway, council,
    MCP, agent tool, agent context) reaches the knowledge. **Without** a question and without a
    person: the
    row says that the note was used, not by whom and for what. An answer counts once per
    note, even if it quotes two sections from it — otherwise “6× as evidence” would mean three
    answers. Per day, so that “since July” and retention are possible."""

    __tablename__ = "note_citations"

    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True, index=True)
    count: Mapped[int] = mapped_column(Integer, default=0)


class PassageCitation(Base):
    """The same per section (M3a): which part of a note carries the answers."""

    __tablename__ = "passage_citations"

    document_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("documents.id", ondelete="CASCADE"), primary_key=True
    )
    #: Heading path of the location; empty for text before the first heading.
    heading: Mapped[str] = mapped_column(String(500), primary_key=True, default="")
    day: Mapped[date] = mapped_column(Date, primary_key=True, index=True)
    count: Mapped[int] = mapped_column(Integer, default=0)


class KnowledgeGap(Base):
    """A question or search without a usable hit (knowledge expansion M3b, ADR-059, E3-A).

    **Aggregated and without personal reference:** the text normalized and cleaned of detected
    personal
    values, a counter, first and last timestamp — no person, no session. With a
    person it would be a performance check (“who does not know what”). If the same question is later
    answered
    well, the row disappears: the gap is closed."""

    __tablename__ = "knowledge_gaps"
    __table_args__ = (
        UniqueConstraint("collection_id", "kind", "question", name="ux_knowledge_gaps"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    collection_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("collections.id", ondelete="CASCADE"), index=True
    )
    #: `question` (an answer without a matching section) or `search` (a search without a hit).
    kind: Mapped[str] = mapped_column(String(20), default="question")
    question: Mapped[str] = mapped_column(String(300))
    count: Mapped[int] = mapped_column(Integer, default=1)
    #: The best match score the last time — shows how close it was.
    best_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    first_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_seen: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    #: A human has decided that this question needs no note.
    dismissed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


#: The fields that decide whether an agent's schedule runs (ADR-115).
_SCHEDULE_FIELDS = (
    "heartbeat_enabled",
    "heartbeat_cron",
    "paused",
    "active",
    "deleted_at",
    "owner",
)


def schedule_armed(agent: "Agent") -> bool:
    """Would the scheduler start this agent's cycles? The same conditions as ``heartbeat_tick``."""
    return bool(
        agent.heartbeat_enabled
        and (agent.heartbeat_cron or "").strip()
        and agent.active is not False
        and not agent.paused
        and agent.deleted_at is None
        and agent.owner is None
    )


@event.listens_for(Session, "before_flush")
def _arm_schedules(session: Session, _context: Any, _instances: Any) -> None:
    """ADR-115: whoever switches a schedule on, resumes a paused agent, reactivates it or changes
    its cron arms it **now** — the first cycle comes at the next slot after this moment.

    Without it the scheduler took a schedule that never ran (or rested for weeks) as overdue and
    started it at the next tick: "Mondays at 07:00", switched on on a Thursday, ran that Thursday.
    One place for every writing path (admin form, bridge, version restore, personal agents) —
    there is no bulk ``update(Agent)`` that would pass it by.
    """
    now = datetime.now(UTC)
    for obj in (*session.new, *session.dirty):
        if not isinstance(obj, Agent) or not schedule_armed(obj):
            continue
        state = inspect(obj)
        if state.pending or any(
            state.attrs[field].history.has_changes() for field in _SCHEDULE_FIELDS
        ):
            obj.heartbeat_since = now
