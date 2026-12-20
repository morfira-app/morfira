"""Tool calls that a model writes as **text** (ADR-108, run guard).

Some local models (gemma, acceptance 2026-12-02) occasionally write a tool call
into the answer instead of making it through the tool interface — as JSON (`{"name": …}`),
in a block (```tool_code```, `<tool_call>`), as a function call (`apps_create_reminder(…)`) or
in gemma's own notation (`<|tool_call>call:apps_query_view{…}<tool_call|>`, spike V1,
2026-12-11 — twice in twenty answers, shown to the person as raw text).
Nothing of that is executed; the person would see gibberish and think the matter was done.

Only what is **certainly** a call is recognized: the name of a tool that this run
really has, in call form. A tool name in running text ("ich nutze dafür
apps_create_reminder", i.e. "I use apps_create_reminder for that") is not a call form and stays an
answer. Pure, without input and output.
"""

import re
from collections.abc import Iterable

from app.prompts.language import is_german

# JSON shapes: {"name": "x"}, {"tool": "x"}, {"function": "x"}, {"tool_name": "x"},
# {"function": {"name": "x"}}
_JSON_NAME = re.compile(r'"(?:name|tool|tool_name|function)"\s*:\s*"([A-Za-z0-9_.\-]{3,80})"')
# Function call: name( — at the start of a line, after a block marker or after print(.
_CALL = re.compile(r"(?:^|[\s`>(\[])([A-Za-z_][A-Za-z0-9_.\-]{3,80})\s*\(", re.MULTILINE)
# gemma's call form: call:name{ — only in a call, never in running text.
_GEMMA_CALL = re.compile(r"call:([A-Za-z_][A-Za-z0-9_.\-]{3,80})\s*\{")
# Markers that occur only in a call — `<|tool_call>` is gemma's notation of `<tool_call>`.
_MARKER = re.compile(
    r"<\|?tool_call\|?>|\[TOOL_CALLS\]|```(?:tool_code|tool_call|function_call)", re.I
)


def _passt(kandidat: str, namen: list[str]) -> str | None:
    """Which tool `kandidat` means: full name or ending (`apps_x` for `mcp_s_apps_x`)."""
    for name in namen:
        if kandidat == name:
            return name
    if "_" in kandidat and len(kandidat) >= 8:
        for name in namen:
            if name.endswith("_" + kandidat) or name.endswith("." + kandidat):
                return name
    return None


def tool_call_in_text(content: str | None, tool_names: Iterable[str]) -> str | None:
    """The name of the tool whose call stands as text in `content` — otherwise `None`."""
    if not content:
        return None
    namen = [n for n in tool_names if n]
    if not namen:
        return None
    for m in _JSON_NAME.finditer(content):
        if treffer := _passt(m.group(1), namen):
            return treffer
    for m in _CALL.finditer(content):
        if treffer := _passt(m.group(1), namen):
            return treffer
    for m in _GEMMA_CALL.finditer(content):
        if treffer := _passt(m.group(1), namen):
            return treffer
    if _MARKER.search(content):
        # A marker without a recognizable name: the first tool name that appears anywhere in it.
        for name in namen:
            kurz = name.rsplit("_", 3)[-3:]
            if name in content or "_".join(kurz) in content:
                return name
    return None


TOOL_TEXT_HINT = (
    "You wrote a tool call ({tool}) as text into your answer. Text is not executed. Call the tool "
    "through the tool interface — or answer without a tool if none is needed. Do not write a call "
    "into the text."
)

#: The fixed answer when the model writes the call as text a second time — a person reads it, so
#: it comes in their language (AP9); the hint above goes to the model and stays English.
TOOL_TEXT_ANSWERS = {
    "de": (
        "Ich wollte ein Werkzeug benutzen, habe den Aufruf aber als Text geschrieben, statt ihn "
        "auszuführen. Es ist nichts passiert. Bitte stelle die Frage noch einmal."
    ),
    "en": (
        "I wanted to use a tool but wrote the call as text instead of executing it. Nothing "
        "happened. Please ask the question again."
    ),
}


def tool_text_answer() -> str:
    """The fixed answer in the language of the person (German or English)."""
    return TOOL_TEXT_ANSWERS["de" if is_german() else "en"]


#: ADR-122: at the boundary (`loop_detected`, `max_iterations`) the model is asked for an answer
#: without tools. The tools are gone, but the conversation is full of calls — gemma kept writing one
#: as text (spike V11 of the personal assistant: three times in 21 runs of the bar, shown to the
#: person as raw text). The hint says it before the last call; the second one repairs once.
STEPS_USED_UP_HINT = (
    "Your steps are used up; no tool can be called anymore. Answer now in plain text with what you "
    "have found so far — or say what you could not find. Do not write a tool call."
)

STEPS_USED_UP_TEXT_HINT = (
    "You wrote a tool call ({tool}) as text, but no tool can be called anymore. Answer in plain "
    "text with what you have found so far — or say what you could not find."
)

#: The fixed answer when the model writes a call at the boundary a second time. It promises nothing
#: about what earlier steps did — they ran; only the last call did not.
STEPS_USED_UP_ANSWERS = {
    "de": (
        "Ich bin nicht zu einer Antwort gekommen: Meine Schritte waren aufgebraucht, als ich noch "
        "ein Werkzeug benutzen wollte. Bitte stelle die Frage noch einmal, gern enger gefasst."
    ),
    "en": (
        "I did not get to an answer: my steps were used up while I still wanted to use a tool. "
        "Please ask the question again, ideally more narrowly."
    ),
}


def steps_used_up_answer() -> str:
    """The fixed boundary answer in the language of the person (German or English)."""
    return STEPS_USED_UP_ANSWERS["de" if is_german() else "en"]
