"""Agent chains (ADR-087) — the setup mode ``agent_chain``.

Several agents work **one after another** on a request: each station gets the original question
and the result of the previous station, the last one delivers the answer. Unlike the hierarchy
(ADR-008), in which an agent *decides* whom to ask, the order here is fixed beforehand —
that is the seam to the ``pipeline_step`` contract (ADR-011).

Configuration in ``setup.config``::

    {"chain": [{"agent": "recherche"},
               {"agent": "schreiber", "instruction": "Fasse für die Kundschaft zusammen."}],
     "stop_on_pending": true}

- Every station is a root run of its own (visible, cancelable, booked in ``agent_runs`` with
  trigger ``chain``).
- ``stop_on_pending`` (default ``true``): if an approval is waiting after a station, the chain stops
  there — a later station should not build on a result that nobody has approved yet.
- Only the **last** station streams its answer; the intermediate states arrive as ``chain_step``
  events.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.agents.executor import AgentRunResult, EventCallback, execute_agent
from app.agents.registry import get_agent_registry
from app.core.errors import ApiError
from app.gateway.executor import SetupInvocation
from app.gateway.resolver import ResolvedSetup
from app.pluginkernel.contracts import ChatMessage

MAX_STEPS = 8


@dataclass(frozen=True)
class ChainStep:
    agent: str
    instruction: str | None = None


def parse_chain(config: dict[str, Any] | None) -> tuple[list[ChainStep], bool]:
    raw = (config or {}).get("chain")
    if not isinstance(raw, list) or not raw:
        raise ApiError(422, "CHAIN_CONFIG_INVALID", "config.chain needs at least one step")
    if len(raw) > MAX_STEPS:
        raise ApiError(422, "CHAIN_CONFIG_INVALID", f"at most {MAX_STEPS} steps")
    steps: list[ChainStep] = []
    for i, item in enumerate(raw):
        if not isinstance(item, dict) or not str(item.get("agent") or "").strip():
            raise ApiError(422, "CHAIN_CONFIG_INVALID", f"Step {i + 1} needs 'agent'")
        instruction = item.get("instruction")
        steps.append(
            ChainStep(
                agent=str(item["agent"]).strip(),
                instruction=str(instruction) if instruction else None,
            )
        )
    return steps, bool((config or {}).get("stop_on_pending", True))


def _step_messages(
    question: list[ChatMessage], step: ChainStep, previous: tuple[str, str] | None
) -> list[ChatMessage]:
    if previous is None and step.instruction is None:
        return list(question)
    parts: list[str] = []
    if previous is not None:
        parts.append(f"Result of the previous station ({previous[0]}):\n{previous[1]}")
    if step.instruction:
        parts.append(f"Your task in this chain: {step.instruction}")
    return [*question, ChatMessage(role="user", content="\n\n".join(parts))]


async def run_chain(
    setup: ResolvedSetup, invocation: SetupInvocation, emit: EventCallback | None = None
) -> AgentRunResult:
    steps, stop_on_pending = parse_chain(setup.config)
    registry = get_agent_registry()
    agents = []
    for step in steps:
        agent = await registry.get(step.agent)
        if agent is None:
            raise ApiError(
                409, "AGENT_NOT_FOUND", f"Agent '{step.agent}' of the chain is missing or inactive"
            )
        agents.append(agent)

    question = list(invocation.messages)
    previous: tuple[str, str] | None = None
    tokens_in = tokens_out = 0
    path: list[str] = []
    tool_events: list[dict[str, Any]] = []
    approvals: list[str] = []
    result: AgentRunResult | None = None
    for index, (step, agent) in enumerate(zip(steps, agents, strict=True)):
        last = index == len(steps) - 1

        def step_emit(event: dict[str, Any], _last: bool = last) -> None:
            # Only the last station speaks word by word to the viewer.
            if emit is None or (not _last and event.get("type") in ("token", "tokens_discarded")):
                return
            emit(event)

        result = await execute_agent(
            agent,
            _step_messages(question, step, previous),
            trigger="chain",
            emit=step_emit if emit is not None else None,
        )
        tokens_in += result.tokens_in
        tokens_out += result.tokens_out
        path += result.agent_path
        tool_events += result.tool_events
        approvals += result.approvals
        if emit is not None:
            emit(
                {
                    "type": "chain_step",
                    "step": index + 1,
                    "agent": step.agent,
                    "run_id": result.run_id,
                    "content": result.content if not last else None,
                    "pending": len(result.approvals),
                }
            )
        if not last and stop_on_pending and result.approvals:
            result.finish_reason = "chain_pending"
            result.streamed = False
            break
        previous = (step.agent, result.content)
    assert result is not None
    result.tokens_in = tokens_in
    result.tokens_out = tokens_out
    result.agent_path = path
    result.tool_events = tool_events
    result.approvals = approvals
    return result
