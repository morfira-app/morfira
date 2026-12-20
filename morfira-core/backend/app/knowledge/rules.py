"""Processing rule engine: post-chunking actions over chunk drafts.

Actions are resolved through a registry (`register_rule_action`), never a
type switch — new actions (built-in or plugin) are additive. The built-ins
`filter`/`enrich`/`weight` register themselves below."""

import logging
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import ProcessingRule

logger = logging.getLogger(__name__)


@dataclass
class ChunkDraft:
    content: str
    meta: dict[str, Any] = field(default_factory=dict)
    weight: float = 1.0


# A rule action transforms the chunk list given the rule's `params`.
RuleAction = Callable[[list["ChunkDraft"], dict[str, Any]], list["ChunkDraft"]]

_RULE_ACTIONS: dict[str, RuleAction] = {}


def register_rule_action(name: str, action: RuleAction) -> None:
    """Register (or override) a processing-rule action by name."""
    _RULE_ACTIONS[name] = action


def rule_action(name: str) -> Callable[[RuleAction], RuleAction]:
    """Decorator form of `register_rule_action`."""

    def wrap(fn: RuleAction) -> RuleAction:
        register_rule_action(name, fn)
        return fn

    return wrap


@dataclass(frozen=True)
class RuleContext:
    filename: str = ""
    collection: str = ""
    source: str = ""


async def load_active_rules(session: AsyncSession) -> list[ProcessingRule]:
    rows = await session.execute(
        select(ProcessingRule)
        .where(ProcessingRule.active)
        .order_by(ProcessingRule.order_index, ProcessingRule.name)
    )
    return list(rows.scalars().all())


def _rule_matches(rule: ProcessingRule, ctx: RuleContext) -> bool:
    match = rule.match or {}
    pattern = match.get("filename_pattern")
    if pattern and not re.search(pattern, ctx.filename, re.IGNORECASE):
        return False
    if match.get("collection") and match["collection"] != ctx.collection:
        return False
    if match.get("source") and match["source"] != ctx.source:
        return False
    return True


@rule_action("filter")
def _filter_action(chunks: list[ChunkDraft], params: dict[str, Any]) -> list[ChunkDraft]:
    pattern = params.get("pattern", "")
    mode = params.get("mode", "exclude")
    if not pattern:
        return chunks
    regex = re.compile(pattern, re.IGNORECASE)
    if mode == "include":
        return [c for c in chunks if regex.search(c.content)]
    return [c for c in chunks if not regex.search(c.content)]


@rule_action("enrich")
def _enrich_action(chunks: list[ChunkDraft], params: dict[str, Any]) -> list[ChunkDraft]:
    prefix = params.get("prefix", "")
    suffix = params.get("suffix", "")
    for chunk in chunks:
        chunk.content = f"{prefix}{chunk.content}{suffix}"
    return chunks


@rule_action("weight")
def _weight_action(chunks: list[ChunkDraft], params: dict[str, Any]) -> list[ChunkDraft]:
    factor = float(params.get("factor", 1.0))
    for chunk in chunks:
        chunk.weight *= factor
    return chunks


def _apply_rule(rule: ProcessingRule, chunks: list[ChunkDraft]) -> list[ChunkDraft]:
    action = _RULE_ACTIONS.get(rule.action)
    if action is None:
        logger.warning(
            "unknown processing rule action %r (rule %r) — skipped", rule.action, rule.name
        )
        return chunks
    return action(chunks, rule.params or {})


def apply_rules(
    chunks: list[ChunkDraft], rules: list[ProcessingRule], ctx: RuleContext
) -> list[ChunkDraft]:
    for rule in rules:
        if not _rule_matches(rule, ctx):
            continue
        try:
            chunks = _apply_rule(rule, chunks)
        except re.error:
            logger.warning("invalid regex in processing rule %r — skipped", rule.name)
    return chunks
