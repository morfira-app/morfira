"""Layered agent system prompt in seven layers (ADR-008):

1. global directive (setting)        4. skills (prompt/example items)
2. persistent memory (frozen)        5. agent prompt blocks (type-sorted)
3. profile + playbook                6. pre-search RAG context (ADR-102, unrendered)
                                     7. personal instructions (ADR-093, unrendered)

Tool descriptions are NOT a prompt layer — tools reach the LLM natively
via tool schemas. Prompt text is rendered through the template engine
(ADR-012): variables ``{{date}}``/``{{agent_name}}``/… and named includes
``{{> name}}``. A char budget caps the result (heuristic for token budget)."""

import json
from contextvars import ContextVar

from app.agents.registry import ResolvedAgent
from app.db.settings_service import get_settings_service
from app.prompts import TemplateContext, render_prompt
from app.prompts.language import answer_instruction

# Optimizer override: evaluate a candidate playbook without mutating the agent in the DB
# (see app/agents/optimizer.py). None → use the agent's own playbook_md.
playbook_override: ContextVar[str | None] = ContextVar("playbook_override", default=None)


def build_system_prompt(
    agent: ResolvedAgent,
    memory_text: str = "",
    presearch_context: str = "",
) -> str:
    settings = get_settings_service()
    parts: list[str] = []

    global_directive = settings.get_str("agent_global_prompt", "")
    if global_directive:
        parts.append(global_directive)
    if agent.profile_md:
        parts.append(f"Your role:\n{agent.profile_md}")
    override = playbook_override.get()
    playbook = agent.playbook_md if override is None else override
    if playbook:
        parts.append(f"Your working instructions:\n{playbook}")
    for skill in agent.skills:
        parts.extend(skill.prompts)
        parts.extend(f"Example:\n{example}" for example in skill.examples)
    parts.extend(block.content for block in agent.prompts)

    ctx = TemplateContext(
        actor=agent.name,
        agent_name=agent.name,
        context=presearch_context or None,
        variables={str(k): str(v) for k, v in (agent.variables or {}).items()},
    )
    prompt = render_prompt("\n\n".join(parts), ctx)
    if memory_text:
        # Memory is text that a run or a person wrote — it does **not** go
        # through the render engine (ADR-097): an entry with `{{variable}}` would otherwise read out
        # fixed
        # variables and named building blocks. Its place stays level 2, right after the
        # global default.
        kopf = render_prompt(global_directive, ctx) if global_directive else ""
        if kopf and prompt.startswith(kopf):
            rest = prompt[len(kopf) :].lstrip("\n")
        else:
            kopf, rest = "", prompt
        block = f"Persistent memory:\n{memory_text}"
        prompt = "\n\n".join(teil for teil in (kopf, block, rest) if teil)
    if presearch_context:
        # ADR-102 (spike V4, N1): the prior context is excerpts from notes — foreign text. Like
        # memory it does
        # **not** go through the render engine; a `{{variable}}` or `{{> name}}`
        # in a note would otherwise read out fixed variables and named building blocks.
        prompt += f"\n\nPrior context from the knowledge base:\n{presearch_context}"
    if agent.personal_instructions:
        # ADR-093: the person's own instruction is their text, not that of the template author —
        # it does **not** go through the render engine (no `{{variable}}`, no `{{> name}}`),
        # otherwise
        # it would read out fixed variables and named building blocks that the template does not
        # release to it.
        prompt += f"\n\nOwn instruction of {agent.owner or 'the person'}:\n" + (
            agent.personal_instructions
        )

    max_chars = settings.get_int("agent_prompt_max_chars", 12000)
    if len(prompt) > max_chars:
        prompt = prompt[:max_chars]
    # AP9: the prompt is English, the person reads their own language — said explicitly, and
    # after the truncation so that it is never cut off.
    prompt += "\n\n" + answer_instruction()
    if agent.output_schema:
        # V4 finding (dunning run): the output schema was checked but never shown — the model
        # guessed
        # the shape ("mahner" instead of "mahnungen"), and the repair round did not help either.
        # Appended after
        # truncation so that it is never cut off; not through the render engine.
        prompt += "\n\n" + output_schema_instruction(agent.output_schema)
    return prompt


def output_schema_instruction(schema: dict) -> str:
    return (
        "Your final answer is exclusively JSON according to this JSON schema — without a code "
        "block, without text before or after it, with exactly these field names:\n"
        + json.dumps(schema, ensure_ascii=False)
    )
