"""Tool loop: LLM ↔ tools until a final answer (parallel execution,
iteration cap, final call without tools when the cap is hit)."""

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Any

from app.llm import factory
from app.pluginkernel.contracts import ChatMessage, ToolResult
from app.tools.binder import BoundTool

logger = logging.getLogger(__name__)


@dataclass
class ToolLoopResult:
    content: str
    finish_reason: str = "stop"
    tokens_in: int = 0
    tokens_out: int = 0
    tool_events: list[dict[str, Any]] = field(default_factory=list)


def to_openai_tools(tools: list[BoundTool]) -> list[dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.parameters_schema,
            },
        }
        for tool in tools
    ]


async def run_tool_loop(
    model_name: str,
    messages: list[ChatMessage],
    tools: list[BoundTool],
    temperature: float | None,
    max_tokens: int | None,
    max_iterations: int,
) -> ToolLoopResult:
    by_name = {tool.name: tool for tool in tools}
    schemas = to_openai_tools(tools)
    current = list(messages)
    events: list[dict[str, Any]] = []
    tokens_in = tokens_out = 0

    async def execute(call) -> ToolResult:
        tool = by_name.get(call.name)
        if tool is None:
            return ToolResult(error=True, content=f"Unknown tool '{call.name}'")
        return await tool.run(call.arguments)

    for _ in range(max(1, max_iterations)):
        result = await factory.complete(
            model_name, current, temperature, max_tokens, tools=schemas or None
        )
        tokens_in += result.tokens_in
        tokens_out += result.tokens_out
        if not result.tool_calls:
            return ToolLoopResult(
                content=result.content,
                finish_reason=result.finish_reason,
                tokens_in=tokens_in,
                tokens_out=tokens_out,
                tool_events=events,
            )
        current.append(
            ChatMessage(
                role="assistant", content=result.content or "", tool_calls=tuple(result.tool_calls)
            )
        )
        results = await asyncio.gather(*(execute(call) for call in result.tool_calls))
        for call, tool_result in zip(result.tool_calls, results, strict=True):
            events.append(
                {"tool": call.name, "arguments": call.arguments, "error": tool_result.error}
            )
            current.append(
                ChatMessage(role="tool", content=tool_result.content, tool_call_id=call.id)
            )

    # Iteration cap reached: final answer without tools.
    final = await factory.complete(model_name, current, temperature, max_tokens)
    return ToolLoopResult(
        content=final.content,
        finish_reason="max_iterations",
        tokens_in=tokens_in + final.tokens_in,
        tokens_out=tokens_out + final.tokens_out,
        tool_events=events,
    )
