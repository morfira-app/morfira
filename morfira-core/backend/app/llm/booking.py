"""Model calls outside the gateways and run logs — checked and booked (ADR-070).

`app.llm.factory` is the one place where messages leave the house; nothing is **booked**
there, because the gateways (`book_exchange`), the agent executor (`agent_runs`) and the
council (`council_runs`) book their consumption themselves and more precisely — a booking in the
factory would count each of these calls twice.

Whoever else calls a model calls **this** function: it checks the global budget like a
gateway call and books the consumption under ``(intern: <origin>)``. Until ADR-070 the
instruction optimizer, ACE and LLM judge called `factory.complete` directly — the budget did not see
them,
an enforcing budget did not block them, the overview did not show them.

Guard: `tests/test_ki_buchung.py` — every call of `factory.complete`/`factory.stream`
outside the booked paths turns the test red.
"""

from app.core.errors import ApiError
from app.gateway.history import book_usage
from app.llm import factory
from app.pluginkernel.contracts import ChatMessage, CompletionResult


async def complete_booked(
    origin: str,
    model_name: str,
    messages: list[ChatMessage],
    temperature: float | None = None,
    max_tokens: int | None = None,
) -> CompletionResult:
    """`factory.complete` with a budget check before and booking after."""
    from app.autonomy.budgets import block_reason_global  # lazy: budgets → events → plugins

    blocked = await block_reason_global()
    if blocked:
        raise ApiError(429, "BUDGET_EXCEEDED", blocked)
    result = await factory.complete(model_name, messages, temperature, max_tokens)
    await book_usage(origin, model_name, result.tokens_in, result.tokens_out)
    return result
