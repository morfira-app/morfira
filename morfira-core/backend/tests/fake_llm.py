"""Fake llm_provider plugin for tests (no network, no LiteLLM import).

Tool calling: tests enqueue tool-call steps via `plan_tool_calls`; each
`complete()` with tools pops one step. Once tool results are present and
no steps remain, the provider answers with the last tool output."""

from collections.abc import AsyncIterator

from app.pluginkernel.contracts import (
    CompletionRequest,
    CompletionResult,
    LlmProviderPlugin,
    StreamChunk,
    ToolCall,
)

# Records the last request the provider received (for assertions).
received: dict = {}
# Queue of tool-call steps: each step is a list of (tool_name, arguments).
queued_tool_calls: list[list[tuple[str, dict]]] = []
# Verbatim replies, popped in order by `complete()` before the echo fallback. Councils (ADR-020)
# need a model that answers something specific — the echo would never be parseable JSON.
queued_replies: list[str] = []
# Per-model verbatim replies; outlive the queue and let a single member speak differently.
replies_by_model: dict[str, str] = {}
# Streams the echo in pieces of this many characters (`None` = in one piece). A real model sends a
# placeholder `⟦EMAIL_1⟧` split over several pieces (ADR-050, Spike V3).
stream_piece_size: int | None = None
call_count = 0


def plan_tool_calls(*steps: list[tuple[str, dict]]) -> None:
    queued_tool_calls.extend(steps)


def plan_replies(*texts: str) -> None:
    """Answers the next `complete()` calls verbatim, in order."""
    queued_replies.extend(texts)


def reply_for_model(litellm_model: str, text: str) -> None:
    """Always answer `text` when this litellm model is called (checked before the queue)."""
    replies_by_model[litellm_model] = text


def reset() -> None:
    global call_count, stream_piece_size
    received.clear()
    queued_tool_calls.clear()
    queued_replies.clear()
    replies_by_model.clear()
    stream_piece_size = None
    call_count = 0


class FakeLlmProvider(LlmProviderPlugin):
    async def complete(self, request: CompletionRequest) -> CompletionResult:
        global call_count
        call_count += 1
        received["api_key"] = request.model.api_key
        received["litellm_model"] = request.model.litellm_model
        received["temperature"] = request.temperature
        received["messages"] = [(m.role, m.content) for m in request.messages]
        received["system"] = next((m.content for m in request.messages if m.role == "system"), "")
        received["tools"] = [t["function"]["name"] for t in request.tools]
        if request.tools and queued_tool_calls:
            step = queued_tool_calls.pop(0)
            calls = [
                ToolCall(id=f"call_{i}", name=name, arguments=args)
                for i, (name, args) in enumerate(step)
            ]
            return CompletionResult(content="", tokens_in=3, tokens_out=2, tool_calls=calls)
        if request.model.litellm_model in replies_by_model:
            return CompletionResult(
                content=replies_by_model[request.model.litellm_model], tokens_in=7, tokens_out=5
            )
        if queued_replies:
            return CompletionResult(content=queued_replies.pop(0), tokens_in=7, tokens_out=5)
        tool_messages = [m for m in request.messages if m.role == "tool"]
        if tool_messages:
            return CompletionResult(
                content=f"tool said: {tool_messages[-1].content}", tokens_in=7, tokens_out=5
            )
        last = request.messages[-1].content
        return CompletionResult(content=f"echo: {last}", tokens_in=7, tokens_out=5)

    async def stream(self, request: CompletionRequest) -> AsyncIterator[StreamChunk]:
        # ADR-087: with tools (only if `streams_tool_calls` is switched on) or with a
        # prepared answer, the fake streams the same answer that `complete()` would give.
        if (
            request.tools
            or queued_replies
            or request.model.litellm_model in replies_by_model
            or any(m.role == "tool" for m in request.messages)
        ):
            result = await self.complete(request)
            size = stream_piece_size or max(1, len(result.content))
            for i in range(0, len(result.content), size):
                yield StreamChunk(delta=result.content[i : i + size])
            yield StreamChunk(
                done=True,
                tokens_in=result.tokens_in,
                tokens_out=result.tokens_out,
                tool_calls=tuple(result.tool_calls),
            )
            return
        received["api_key"] = request.model.api_key
        received["messages"] = [(m.role, m.content) for m in request.messages]
        last = request.messages[-1].content
        if stream_piece_size and isinstance(last, str):
            text = f"echo: {last}"
            for i in range(0, len(text), stream_piece_size):
                yield StreamChunk(delta=text[i : i + stream_piece_size])
        else:
            yield StreamChunk(delta="echo: ")
            yield StreamChunk(delta=last)
        yield StreamChunk(done=True, tokens_in=7, tokens_out=5)
