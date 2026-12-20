"""Tool guardrails: validate the LLM-supplied tool arguments against the tool's JSON schema before
execution — a guardrail at the tool-call boundary (Web 2026: validate at input/tool-call/output).

Sovereign + dependency-free: a lightweight check of the common JSON-schema shape used by tool specs
(object with typed/required/enum properties). On a violation the call is rejected with a message the
model can act on, instead of forwarding malformed (or unsafe) arguments to the tool. Unknown
properties are allowed (schemas are often loose); only declared constraints are enforced."""

import json
from typing import Any


def _matches(value: Any, expected: str) -> bool:
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected == "string":
        return isinstance(value, str)
    if expected == "array":
        return isinstance(value, list)
    if expected == "object":
        return isinstance(value, dict)
    return True  # unknown declared type → not enforced


def validate_args(args: Any, schema: dict[str, Any] | None) -> str | None:
    """Return an error message if ``args`` violate ``schema``, else None. Only object schemas with
    declared ``required``/``properties`` (type + enum) are enforced."""
    if not isinstance(schema, dict) or schema.get("type") not in (None, "object"):
        return None
    if not isinstance(args, dict):
        return "arguments must be an object"
    properties = schema.get("properties") or {}
    for required in schema.get("required") or []:
        if required not in args:
            return f"missing required argument '{required}'"
    for key, value in args.items():
        spec = properties.get(key)
        if not isinstance(spec, dict):
            continue  # unknown / loosely-typed property — allowed
        expected = spec.get("type")
        if isinstance(expected, str) and not _matches(value, expected):
            return f"argument '{key}' must be of type {expected}"
        enum = spec.get("enum")
        if isinstance(enum, list) and value not in enum:
            return f"argument '{key}' must be one of {enum}"
    return None


def strip_code_fence(text: str) -> str:
    """Drops a leading ```/```json fence and its closing ``` so a fenced JSON block parses."""
    s = text.strip()
    if not s.startswith("```"):
        return s
    nl = s.find("\n")
    if nl != -1:
        s = s[nl + 1 :]
    if s.rstrip().endswith("```"):
        s = s.rstrip()[:-3]
    return s.strip()


def validate_output(text: str, schema: dict[str, Any] | None) -> str | None:
    """Return an error message if an agent's final answer is not valid JSON matching ``schema``
    (N3 — per-agent structured output), else None. Tolerates a ```json fenced block; reuses the
    object validation of :func:`validate_args`. Empty/absent schema → no enforcement."""
    if not isinstance(schema, dict) or not schema:
        return None
    try:
        parsed = json.loads(strip_code_fence(text))
    except (json.JSONDecodeError, ValueError):
        return "the answer is not valid JSON"
    return validate_args(parsed, schema)
