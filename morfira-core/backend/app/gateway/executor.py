"""Setup execution building blocks: `prepare_setup` (rag/passthrough → final
LLM call parameters incl. RAG context) and `run_tool_setup` (tool_calling →
tool loop). These are wrapped by the execution modes in `execution_modes.py`
(ADR-011); the registry — not this module — owns mode dispatch. The `agent`
mode lives in app/agents/executor.run_agent_setup."""

from dataclasses import dataclass

from app.core.errors import ApiError
from app.db.settings_service import get_settings_service
from app.gateway.resolver import ResolvedSetup
from app.knowledge.retriever import deduplicate_sources, format_context, retrieve
from app.knowledge.vector_store import SearchHit
from app.pluginkernel.contracts import ChatMessage
from app.prompts import TemplateContext, render_prompt
from app.prompts.language import answer_instruction
from app.tools.binder import bind_setup_tools
from app.tools.runner import ToolLoopResult, run_tool_loop


@dataclass
class SetupInvocation:
    messages: list[ChatMessage]
    temperature: float | None = None
    max_tokens: int | None = None
    top_k: int | None = None


@dataclass
class PreparedSetup:
    model_name: str
    messages: list[ChatMessage]
    sources: list[dict] | None = None
    temperature: float | None = None
    max_tokens: int | None = None


async def retrieve_for_setup(
    setup: ResolvedSetup, query: str, top_k_override: int | None
) -> tuple[str, list[dict]]:
    hits: list[SearchHit] = []
    for ref in setup.collections:
        result = await retrieve(
            ref.name,
            query,
            top_k=top_k_override if top_k_override is not None else ref.top_k,
            max_distance=ref.max_distance,
        )
        hits.extend(result.hits)
    hits.sort(key=lambda hit: hit.score, reverse=True)
    return format_context(hits), deduplicate_sources(hits)


def setup_template_context(setup: ResolvedSetup, context: str | None = None) -> TemplateContext:
    """Template context for rendering a setup's prompt text (ADR-012)."""
    return TemplateContext(
        actor=f"setup:{setup.slug}",
        setup_slug=setup.slug,
        collection=setup.collections[0].name if setup.collections else None,
        context=context,
        variables={str(k): str(v) for k, v in (setup.variables or {}).items()},
    )


def build_system_parts(setup: ResolvedSetup) -> list[str]:
    """Setup prompt blocks + skill prompt/example items (all modes), rendered
    through the template engine with the setup's variables."""
    ctx = setup_template_context(setup)
    parts = [render_prompt(block.content, ctx) for block in setup.prompts]
    for skill in setup.skills:
        parts.extend(render_prompt(prompt, ctx) for prompt in skill.prompts)
        parts.extend(f"Example:\n{render_prompt(example, ctx)}" for example in skill.examples)
    return parts


def system_text(parts: list[str]) -> str:
    """The setup's system message: its blocks, then the answer language (AP9).

    Only where the setup brings a system prompt of its own or RAG context — a bare passthrough
    setup stays a transparent proxy and gets no message the caller did not send."""
    return "\n\n".join([*parts, answer_instruction()])


def _resolve_call_params(
    setup: ResolvedSetup, invocation: SetupInvocation
) -> tuple[float | None, int | None]:
    config = setup.config or {}
    temperature = (
        invocation.temperature if invocation.temperature is not None else config.get("temperature")
    )
    max_tokens = (
        invocation.max_tokens if invocation.max_tokens is not None else config.get("max_tokens")
    )
    return temperature, max_tokens


async def run_tool_setup(setup: ResolvedSetup, invocation: SetupInvocation) -> ToolLoopResult:
    """Execute a tool_calling setup: bound tools + tool loop."""
    if not setup.model_name:
        raise ApiError(409, "SETUP_WITHOUT_MODEL", f"Setup '{setup.slug}' has no model assigned")
    messages = list(invocation.messages)
    system_parts = build_system_parts(setup)
    if system_parts:
        messages = [ChatMessage(role="system", content=system_text(system_parts)), *messages]
    bound = await bind_setup_tools(setup)
    temperature, max_tokens = _resolve_call_params(setup, invocation)
    max_iterations = int(
        (setup.config or {}).get("max_iterations")
        or get_settings_service().get_int("tool_loop_max_iterations", 5)
    )
    return await run_tool_loop(
        setup.model_name, messages, bound, temperature, max_tokens, max_iterations
    )


async def prepare_setup(setup: ResolvedSetup, invocation: SetupInvocation) -> PreparedSetup:
    if setup.mode not in ("rag", "passthrough"):
        raise ApiError(
            501,
            "MODE_NOT_AVAILABLE",
            f"Setup mode '{setup.mode}' is not handled by this execution path",
        )
    if not setup.model_name:
        raise ApiError(409, "SETUP_WITHOUT_MODEL", f"Setup '{setup.slug}' has no model assigned")

    system_parts = build_system_parts(setup)
    sources: list[dict] | None = None
    if setup.mode == "rag" and setup.collections:
        last_user = next((m for m in reversed(invocation.messages) if m.role == "user"), None)
        sources = []
        if last_user is not None:
            context, sources = await retrieve_for_setup(
                setup, last_user.text_content(), invocation.top_k
            )
            if context:
                template = get_settings_service().get_str(
                    "rag_system_prompt", "Context:\n{{context}}"
                )
                rag_ctx = setup_template_context(setup, context=context)
                # Backward compat for the legacy single-brace {context} token.
                rendered = render_prompt(template.replace("{context}", "{{context}}"), rag_ctx)
                system_parts.append(rendered)

    messages = list(invocation.messages)
    if system_parts:
        messages = [ChatMessage(role="system", content=system_text(system_parts)), *messages]

    temperature, max_tokens = _resolve_call_params(setup, invocation)
    return PreparedSetup(
        model_name=setup.model_name,
        messages=messages,
        sources=sources,
        temperature=temperature,
        max_tokens=max_tokens,
    )
