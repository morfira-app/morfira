"""Taint of a run by foreign text (ADR-102).

A run is **tainted** as soon as text enters it that the person did not write: a
tool result (records, notes, answers of a subagent), the prior context from the
knowledge base, or a conversation history that the caller does not say is clean.

A tainted run may no longer cause anything **without asking back**:

- no approval rule applies — every action waits for a human (``binder._await_approval``);
- memory only creates proposals, even if the person wrote "merk dir" ("remember this")
  (``person_memory.make_tool``).

**Why deterministic and not in the prompt:** in spike V4 injected instructions had
no effect — but only because the model held to it. What a run may cause is decided
here by the code, not by the model; no guessing whether a text is an instruction.

The state hangs on the ``RunHandle`` of the root run: it applies to the whole run, subagents
included, and ends with it.
"""

from __future__ import annotations

from contextvars import ContextVar

from app.agents.run_context import current_run_handle

#: Tools whose result carries no foreign text. ``memory`` only reads what the person themselves
#: said or confirmed. Everything else taints — also an unknown tool: whatever is newly
#: added is foreign at first.
SAUBERE_WERKZEUGE: frozenset[str] = frozenset({"memory"})

#: The caller says that the history sent along contains no foreign text (Morfira knows it from
#: its thread: no earlier answer called a tool). Without this assurance a history
#: with an answer of the assistant counts as tainted.
verlauf_sauber: ContextVar[bool] = ContextVar("verlauf_sauber", default=False)


def beflecken(grund: str) -> None:
    """Marks the running root run as tainted. Without a run (test, call from outside) silent."""
    handle = current_run_handle.get()
    if handle is not None:
        handle.befleckt.add(grund)


def ist_befleckt() -> bool:
    handle = current_run_handle.get()
    return handle is not None and bool(handle.befleckt)


def gruende() -> list[str]:
    handle = current_run_handle.get()
    return sorted(handle.befleckt) if handle is not None else []


def befleckt_werkzeug(name: str) -> bool:
    """Does the result of this tool bring foreign text into the run? Tainting happens **after** the
    result: a call that the model wrote before it saw foreign text is not affected."""
    return name not in SAUBERE_WERKZEUGE
