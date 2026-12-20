"""What Core says to a model is English; the answer language is named (Mehrsprachigkeit AP9).

1. **Ratchet:** the German string literals of each source file — `app/**` and the first-party
   `plugins/**`, without docstrings and logger calls — may only become fewer
   (`tests/deutsch_baseline.json`). What remains are texts for people (import reports, the
   gardener's explanations in German), data (patterns that recognize German input) and
   identifiers. The German catalog of the setting descriptions (`app/db/settings_de.py`, AP12) is
   German by purpose and left out, like the server catalog in Apps (ADR 0592). A model-facing
   text — prompt, tool description, tool result — is English; a new German one fails here. A file
   with fewer than its baseline fails too, so the baseline follows the progress:
   ``MORFIRA_BASELINE_SCHREIBEN=1 uv run pytest tests/test_modelltexte_englisch.py`` writes it.
2. **The answer language** comes from ``X-End-User-Language`` → ``Accept-Language`` → the setting
   ``default_language``, and the prompts say it explicitly.

The language detection is the one of the error-message guard (`is_german`).
"""

from __future__ import annotations

import ast
import json
import os
from pathlib import Path

import pytest

from app.agents.tool_text import steps_used_up_answer, tool_text_answer
from app.prompts.language import (
    answer_instruction,
    answer_language,
    current_language,
    language_from_headers,
    normalize_language,
)
from tests.test_fehlermeldungen_englisch import UMLAUT, _text, is_german

BACKEND = Path(__file__).resolve().parents[1]
ROOTS = {"app": BACKEND / "app", "plugins": BACKEND.parent / "plugins"}
BASELINE = Path(__file__).with_name("deutsch_baseline.json")
_LOGGER_METHODS = {"debug", "info", "warning", "error", "exception", "critical"}


def _docstring_ids(tree: ast.AST) -> set[int]:
    ids: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Module | ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            first = node.body[0] if node.body else None
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
                ids.add(id(first.value))
    return ids


def _logger_ids(tree: ast.AST) -> set[int]:
    """Literals inside a logger call — logs have their own rule (English, convention)."""
    ids: set[int] = set()
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr in _LOGGER_METHODS
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id in ("logger", "log", "logging")
        ):
            ids.update(id(inner) for inner in ast.walk(node))
    return ids


def german_literals(source: str) -> list[tuple[int, str]]:
    """The German string literals of a module (f-strings count once, by their literal parts)."""
    tree = ast.parse(source)
    skip = _docstring_ids(tree) | _logger_ids(tree)
    found: list[tuple[int, str]] = []
    for node in ast.walk(tree):
        if id(node) in skip:
            continue
        if isinstance(node, ast.JoinedStr):
            skip.update(id(v) for v in node.values)
            text = _text(node)
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            text = node.value
        else:
            continue
        if is_german(text) or UMLAUT.search(text):
            found.append((node.lineno, text))
    return found


#: German by purpose — a catalog for German readers, not a text for a model.
GERMAN_CATALOGS = {"app/db/settings_de.py"}


def _counts() -> dict[str, int]:
    counts: dict[str, int] = {}
    for prefix, root in ROOTS.items():
        for path in sorted(root.rglob("*.py")):
            if f"{prefix}/{path.relative_to(root)}" in GERMAN_CATALOGS:
                continue
            n = len(german_literals(path.read_text(encoding="utf-8")))
            if n:
                counts[f"{prefix}/{path.relative_to(root)}"] = n
    return counts


def test_german_literals_only_become_fewer() -> None:
    counts = _counts()
    if os.environ.get("MORFIRA_BASELINE_SCHREIBEN") == "1":
        BASELINE.write_text(json.dumps(counts, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    baseline: dict[str, int] = json.loads(BASELINE.read_text(encoding="utf-8"))
    more = [
        f"{f}: {n} German literals, baseline {baseline.get(f, 0)} — a text for a model is English"
        for f, n in sorted(counts.items())
        if n > baseline.get(f, 0)
    ]
    fewer = [
        f"{f}: {counts.get(f, 0)} < baseline {n} — lower the baseline (see the module docstring)"
        for f, n in sorted(baseline.items())
        if counts.get(f, 0) < n
    ]
    assert not more and not fewer, "\n".join(more + fewer)


def test_the_scan_catches_a_german_prompt() -> None:
    source = (
        'PROMPT = "Du bist ein hilfreicher Assistent und antwortest knapp."\n'
        'def run():\n    return ToolResult(content=f"Keine Notiz {name} gefunden.")\n'
        'logger.warning("Suchsignal nicht gespeichert: %s", exc)\n'  # a log: own rule
        'def f():\n    """Ein Docstring ist kein Modelltext."""\n'
    )
    assert sorted(line for line, _ in german_literals(source)) == [1, 3]
    assert german_literals('PROMPT = "You are a helpful assistant."\n') == []


def test_the_shipped_model_texts_are_english() -> None:
    """The texts a model reads first — no file of them carries German any more."""
    counts = _counts()
    for path in (
        "app/agents/prompt_builder.py",
        "app/agents/executor.py",
        "app/agents/retrieval_tool.py",
        "app/agents/ace.py",
        "app/agents/optimizer.py",
        "app/agents/chain.py",
        "app/agents/tool_text.py",
        "app/autonomy/heartbeat.py",
        "app/gateway/pii_schutz.py",
        "app/tools/binder.py",
        "plugins/knowledge_gardening/__init__.py",
    ):
        assert path in {
            f"{p}/{x.relative_to(r)}" for p, r in ROOTS.items() for x in r.rglob("*.py")
        }
        # executor keeps one German fixed answer for a German reader, tool_text two (the call as
        # text, ADR-108, and the boundary, ADR-122) — texts for a person, never for a model.
        allowed = {"app/agents/executor.py": 1, "app/agents/tool_text.py": 2}.get(path, 0)
        assert counts.get(path, 0) <= allowed, path


# --- The answer language -------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("explicit", "accept", "expected"),
    [
        ("en", "de-DE,de;q=0.9", "en"),
        (None, "de-DE,de;q=0.9", "de"),
        (None, "*", None),
        ("EN-gb", None, "en"),
        ("english", None, "en"),
        ("", "", None),
        ("1x", "fr", "fr"),
    ],
)
def test_the_language_comes_from_the_explicit_header_then_accept_language(
    explicit: str | None, accept: str | None, expected: str | None
) -> None:
    assert language_from_headers(explicit, accept) == expected


def test_without_a_request_language_the_instance_language_applies() -> None:
    assert normalize_language(None) is None
    token = current_language.set(None)
    try:
        assert answer_language() == "de"  # neither setting nor DEFAULT_LOCALE: German
    finally:
        current_language.reset(token)


def test_the_instance_language_follows_the_bundle_unless_the_setting_names_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """`MORFIRA_DEFAULT_LOCALE` (→ `DEFAULT_LOCALE`) is the instance language of both halves of the
    suite; the setting overrides it, and without either German applies (grandfathering)."""
    from app.core.config import get_config
    from app.prompts.language import instance_language

    monkeypatch.setattr(get_config(), "default_locale", "en")
    assert instance_language() == "en"
    monkeypatch.setattr(get_config(), "default_locale", "")
    assert instance_language() == "de"


def test_the_prompt_names_the_language() -> None:
    assert answer_instruction("de").startswith("Answer in German.")
    assert "in English" in answer_instruction("en")
    assert "'xx'" in answer_instruction("xx")


def test_a_fixed_answer_to_a_person_comes_in_their_language() -> None:
    token = current_language.set("en")
    try:
        assert tool_text_answer().startswith("I wanted to use a tool")
    finally:
        current_language.reset(token)
    token = current_language.set("de")
    try:
        assert tool_text_answer().startswith("Ich wollte ein Werkzeug")
    finally:
        current_language.reset(token)
    # ADR-122: the boundary answer the same way.
    for sprache, anfang in (("en", "I did not get to an answer"), ("de", "Ich bin nicht zu")):
        token = current_language.set(sprache)
        try:
            assert steps_used_up_answer().startswith(anfang)
        finally:
            current_language.reset(token)


def test_the_header_reaches_the_agent_prompt(client) -> None:  # noqa: ANN001
    """End to end: the caller names the language, the agent's system prompt says it — and without
    a header the instance language (German) applies."""
    from tests import fake_llm
    from tests.conftest import API_HEADERS
    from tests.test_agents import create_agent
    from tests.test_openai_gateway import setup_fake_model
    from tests.test_setups import create_setup

    setup_fake_model(client)
    create_agent(client, "sprachprobe", profile_md="Test.")
    create_setup(client, "sprachprobe", mode="agent", model=None, root_agent="sprachprobe")

    english = client.post(
        "/api/v1/x/sprachprobe",
        headers={**API_HEADERS, "X-End-User-Language": "en"},
        json={"question": "Hallo"},
    )
    assert english.status_code == 200, english.text
    assert "Answer in English." in fake_llm.received["system"]

    german = client.post("/api/v1/x/sprachprobe", headers=API_HEADERS, json={"question": "Hallo"})
    assert german.status_code == 200, german.text
    assert "Answer in German." in fake_llm.received["system"]


@pytest.mark.parametrize(
    ("text", "rule"),
    [
        ("Mr Smith wants his invoices on Fridays", "another human being"),
        ("Customer Miller pays late", "another human being"),
        ("The budget is $ 120", "an amount"),
        ("Due on 12/31/2026", "a date"),
        ("Herr Müller zahlt spät", "another human being"),
        ("I like short answers", None),
    ],
)
def test_the_content_rules_recognize_english_too(text: str, rule: str | None) -> None:
    """The content rules of the person's memory were German-only patterns; an English-speaking
    person gets the same protection (AP9)."""
    from app.agents.person_memory import condense_requested, content_rule, is_explicit

    found = content_rule(text)
    assert (found is None) if rule is None else (found is not None and rule in found)
    assert is_explicit("Please keep in mind that I like short answers")
    assert condense_requested("Could you tidy up my memory?")
    assert condense_requested("Sure, go ahead")
