"""Plugin contracts (ADR-001).

Implemented contract types: tool, parser, llm_provider (ADR-005),
embedder, data_source (ADR-006), mcp_connector (ADR-007), notifier,
event_handler (ADR-009). Contracts stay minimal: only what built-ins
actually use; new contract types are added together with an ADR —
never ad hoc.
"""

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any, ClassVar, Protocol

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.settings_service import SettingsService


class BasePlugin(ABC):
    """Common lifecycle. Plugins receive resources via injected contexts
    and never open their own global connections."""

    contract_type: ClassVar[str]

    def __init__(self) -> None:
        self.config: dict[str, Any] = {}

    async def initialize(self, config: dict[str, Any]) -> None:
        self.config = config or {}

    async def shutdown(self) -> None:  # noqa: B027 (intentional no-op hook)
        pass

    async def warmup(self) -> None:  # noqa: B027 (intentional no-op hook)
        """Load heavy things before the first request needs them (ADR-054).

        Runs in the background after startup — startup does not wait for it, and an error here
        costs only the preparation, never the plugin. What blocks (an import) belongs in a
        thread (`asyncio.to_thread`), otherwise the event loop would stand still for that long."""


class ToolCategory(StrEnum):
    """Autonomy policy enforced by the core (ToolBinder): external writes
    always create an approval request and run only via the dispatcher
    after human approval (ADR-009)."""

    READ = "read"
    INTERNAL_WRITE = "internal_write"
    EXTERNAL_WRITE = "external_write"


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    parameters_schema: dict[str, Any]
    category: ToolCategory = ToolCategory.READ


@dataclass
class ToolResult:
    content: str
    data: Any = None
    error: bool = False


class KnowledgeGateway(Protocol):
    """Knowledge access for tool plugins (implemented by the ToolBinder) —
    plugins never import knowledge internals."""

    async def search(
        self,
        collection: str,
        query: str,
        top_k: int | None = None,
        folder: str | None = None,
        tags: list[str] | None = None,
        properties: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        """`folder`/`tags`/`properties` narrow the answer to part of the knowledge base (K7,
        K11). Optional and additive — omitting them retrieves over the whole collection, as
        before. `properties={"data_ref": "app:dach/auftraege"}` is the knowledge anchored at a
        table in Apps (ADR-063)."""
        ...

    async def gardening(self, collection: str, stale_days: int = 90) -> dict[str, Any]:
        """Maintenance findings of a collection (K9) — purely read-only, deterministic."""
        ...

    async def search_sessions(self, query: str, limit: int = 5) -> list[dict[str, Any]]: ...

    async def list_collections(self) -> list[dict[str, Any]]: ...

    async def list_documents(self, collection: str, limit: int = 50) -> list[dict[str, Any]]: ...


class AutonomyGateway(Protocol):
    """Messages/tasks access for tool plugins (ADR-009)."""

    async def send_message(self, sender: str, recipient: str, subject: str, body: str) -> str: ...

    async def create_task(
        self, created_by: str, title: str, body: str = "", assigned_to: str | None = None
    ) -> str: ...

    async def list_tasks(
        self, assigned_to: str | None = None, status: str | None = None, limit: int = 20
    ) -> list[dict[str, Any]]: ...


class ApprovalRequestGateway(Protocol):
    """Create approval requests (ADR-009). Returns the approval id."""

    async def request(self, requester: str, action_type: str, payload: dict[str, Any]) -> str: ...


@dataclass
class ToolContext:
    """Injected per tool invocation.

    `tool_config` is the merged catalog default_config + per-assignment
    config_override (never mutate `self.config` for per-setup values).
    `actor` identifies who acts (agent name or "setup:<slug>")."""

    settings: SettingsService
    session_factory: async_sessionmaker[AsyncSession]
    principal: str | None = None
    actor: str | None = None
    knowledge: KnowledgeGateway | None = None
    autonomy: AutonomyGateway | None = None
    approvals: ApprovalRequestGateway | None = None
    tool_config: dict[str, Any] = field(default_factory=dict)


class ToolPlugin(BasePlugin):
    contract_type: ClassVar[str] = "tool"

    @abstractmethod
    def spec(self) -> ToolSpec: ...

    @abstractmethod
    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult: ...


@dataclass(frozen=True)
class ParsedDocument:
    text: str
    metadata: dict[str, Any] = field(default_factory=dict)


class ParserPlugin(BasePlugin):
    contract_type: ClassVar[str] = "parser"

    @abstractmethod
    def supports(self, mime_type: str | None, filename: str) -> bool: ...

    @abstractmethod
    async def parse(
        self, content: bytes, filename: str, mime_type: str | None = None
    ) -> ParsedDocument: ...


# --- LLM provider contract (ADR-005) ---

#: `capabilities["thinking_off"]` of a model: **how** its service switches off thinking
#: (ADR-099). Without a statement nothing is sent along — a service that does not know the field
#: must not
#: fail on it. Morfira knows the same two ways on an LLM connection (`denkenAus`).
THINKING_OFF_MODES: tuple[str, ...] = ("reasoning_effort", "enable_thinking")


@dataclass(frozen=True)
class ModelConfig:
    """Resolved model configuration from the DB registry (key decrypted)."""

    name: str
    provider: str  # plugin name of an llm_provider plugin
    litellm_model: str
    api_base: str | None = None
    api_key: str | None = None
    capabilities: dict[str, Any] = field(default_factory=dict)
    temperature_default: float | None = None
    # Where the model sends its data and what happens to personal patterns
    # (ADR-050); `None` = default (from the address or the classification). No provider reads it.
    data_location: str | None = None
    pii_action: str | None = None
    file_action: str | None = None  # Bilder/PDFs an ein externes Modell (ADR-051)


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class ChatMessage:
    role: str
    # A plain string, or an OpenAI multimodal block array (text + image_url) for vision requests.
    content: str | list[dict[str, Any]]
    tool_call_id: str | None = None  # for role="tool"
    tool_calls: tuple[ToolCall, ...] = ()  # for assistant messages

    def text_content(self) -> str:
        """The text part of the content — a multimodal block array reduces to its text blocks.

        Text-oriented consumers (routing, retrieval, run logging) must not see the raw block
        list: on plain strings this is the identity, on block arrays it joins the text blocks.
        """
        if isinstance(self.content, str):
            return self.content
        return " ".join(
            str(block.get("text", "")) for block in self.content if block.get("type") == "text"
        ).strip()


@dataclass
class CompletionRequest:
    model: ModelConfig
    messages: list[ChatMessage]
    temperature: float | None = None
    max_tokens: int | None = None
    timeout_s: int = 120
    retries: int = 2
    # OpenAI-style tool schemas; empty = no tool calling
    tools: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class CompletionResult:
    content: str
    tokens_in: int = 0
    tokens_out: int = 0
    finish_reason: str = "stop"
    tool_calls: list[ToolCall] = field(default_factory=list)


@dataclass
class StreamChunk:
    delta: str = ""
    done: bool = False
    tokens_in: int | None = None
    tokens_out: int | None = None
    #: Core ADR-087: tool calls of the model, fully assembled — only on the last
    #: piece (``done``), only for providers with ``streams_tool_calls``.
    tool_calls: tuple["ToolCall", ...] = ()


@dataclass(frozen=True)
class ReachabilityResult:
    """Outcome of a reachability probe **without a language call** (ADR-072).

    ``ok``: address reachable and key accepted. ``listed``: whether the provider carries the model
    in its list — ``None`` if the answer does not say."""

    ok: bool
    detail: str = ""
    listed: bool | None = None


class LlmProviderPlugin(BasePlugin):
    contract_type: ClassVar[str] = "llm_provider"

    @abstractmethod
    async def complete(self, request: CompletionRequest) -> CompletionResult: ...

    @abstractmethod
    def stream(self, request: CompletionRequest) -> AsyncIterator[StreamChunk]: ...

    #: Core ADR-087: does this provider also stream with tools (``request.tools``) and deliver the
    #: calls on the last piece? Without this assurance the agent takes the path via ``complete`` — a
    #: provider that silently ignored tools in the stream would never let the agent call a tool.
    streams_tool_calls: ClassVar[bool] = False

    async def check_reachable(self, model: ModelConfig) -> ReachabilityResult | None:
        """Is the model reachable — without consuming tokens? (ADR-072)

        For the operations status that asks regularly: a model list or model information from the
        provider instead of an answer from the model. ``None`` means "this provider cannot say
        without a language call" — the status then reports the model as unchecked, never as in
        order. Optional: a plugin without this method stays valid."""
        return None


# --- MCP connector contract (ADR-007) ---


@dataclass(frozen=True)
class McpToolInfo:
    name: str
    description: str = ""
    input_schema: dict[str, Any] = field(default_factory=dict)
    #: Whether the server explicitly declares the tool as **read-only** (MCP `annotations.
    #: readOnlyHint`). `None` = no statement. Becomes the tool category and thereby decides on the
    #: approval requirement — without a statement it counts as writing (audit S-07, fail-closed).
    read_only: bool | None = None
    #: ADR-104: the server says the tool only creates a **proposal** that a human
    #: approves (`_meta["morfira/vorlage"] = true`). The core believes that only of a server acting
    #: on behalf — Morfira.
    proposes_only: bool = False
    #: ADR-105: the tool delivers only a **catalog** with texts that managers wrote
    #: (actions, views, help), no data (`_meta["morfira/katalog"] = true`). Its
    #: result does not taint — the core believes that only of a read-only tool of a server acting on
    #: behalf.
    catalog_only: bool = False


class McpConnectorPlugin(BasePlugin):
    """Transport to an MCP server. The server row's `transport` maps to the
    plugin name `mcp_<transport>` — new transports are just plugins."""

    contract_type: ClassVar[str] = "mcp_connector"

    @abstractmethod
    async def list_tools(self, server_config: dict[str, Any]) -> list[McpToolInfo]: ...

    @abstractmethod
    async def call_tool(
        self, server_config: dict[str, Any], name: str, arguments: dict[str, Any]
    ) -> str: ...


# --- Embedder contract (ADR-006) ---


class EmbedderPlugin(BasePlugin):
    """Turns texts into vectors. `options` come from the collection
    (`embedder_options`); the collection's `embedding_dim` is authoritative
    and validated against the returned vectors."""

    contract_type: ClassVar[str] = "embedder"
    #: Whether nearby vectors mean nearby *meaning*. A demo embedder that only counts characters
    #: must say so: its vectors look like search results but rank by letter overlap, and the
    #: setup status warns about every collection that relies on one.
    semantic: ClassVar[bool] = True

    @abstractmethod
    async def embed(self, texts: list[str], options: dict[str, Any]) -> list[list[float]]: ...


# --- Data source contract (ADR-006) ---


@dataclass(frozen=True)
class SourceItem:
    uri: str
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class RawDocument:
    content: bytes
    filename: str
    mime_type: str | None = None
    # Mirrored access control: allowed principal/group tokens (None/empty = public). A source plugin
    # that can read per-item source permissions sets this; otherwise the source-level ACL applies.
    acl: list[str] | None = None


class DataSourcePlugin(BasePlugin):
    contract_type: ClassVar[str] = "data_source"

    @abstractmethod
    async def discover(self, config: dict[str, Any]) -> list[SourceItem]: ...

    @abstractmethod
    async def fetch(self, item: SourceItem, config: dict[str, Any]) -> RawDocument: ...


# --- Notifier contract (ADR-009) ---


class NotifierPlugin(BasePlugin):
    """Delivers system notifications (webhook, e-mail, …) for events."""

    contract_type: ClassVar[str] = "notifier"

    @abstractmethod
    async def send(
        self, event: str, payload: dict[str, Any], channel_config: dict[str, Any]
    ) -> None: ...


# --- Event handler contract (ADR-009) ---


class EventHandlerPlugin(BasePlugin):
    """Reacts to core events (approval.*, run.failed, sync.completed, …)."""

    contract_type: ClassVar[str] = "event_handler"

    @abstractmethod
    async def handle(self, event: str, payload: dict[str, Any]) -> None: ...


# --- Auth provider contract (ADR-010) ---


@dataclass(frozen=True)
class AuthRequest:
    """Request facts an auth provider may inspect (no FastAPI `Request` leak)."""

    method: str
    path: str
    headers: dict[str, str]  # lower-cased header names


@dataclass(frozen=True)
class Principal:
    """Authenticated identity. `scopes` gate routes (e.g. `admin`); the boolean
    admin flag is gone (ADR-010)."""

    subject: str
    scopes: tuple[str, ...] = ()
    kind: str = "api_key"  # api_key | bootstrap | oidc | …
    #: ACL groups that hang on the access itself (migration 0034) — the basis of the `mcp` scope
    #: in `_apply_acl_scope`. Empty for all other paths; a provider that does not set them
    #: thereby changes nothing about the previous behavior.
    groups: tuple[str, ...] = ()


class AuthProviderPlugin(BasePlugin):
    """Authenticates a request, or returns ``None`` to defer to the next
    provider in the chain. Header-only providers (OIDC/JWT/mTLS) are the plugin
    use case; the DB-backed API-key provider and the bootstrap-env fallback are
    core built-ins (they need the session / config — see ADR-010)."""

    contract_type: ClassVar[str] = "auth_provider"

    @abstractmethod
    async def authenticate(self, request: AuthRequest) -> Principal | None: ...


# Contract dispatch map — the core resolves plugins ONLY through this
# registry mapping, never via per-type switches.
CONTRACTS: dict[str, type[BasePlugin]] = {
    ToolPlugin.contract_type: ToolPlugin,
    ParserPlugin.contract_type: ParserPlugin,
    LlmProviderPlugin.contract_type: LlmProviderPlugin,
    EmbedderPlugin.contract_type: EmbedderPlugin,
    DataSourcePlugin.contract_type: DataSourcePlugin,
    McpConnectorPlugin.contract_type: McpConnectorPlugin,
    NotifierPlugin.contract_type: NotifierPlugin,
    EventHandlerPlugin.contract_type: EventHandlerPlugin,
    AuthProviderPlugin.contract_type: AuthProviderPlugin,
}
