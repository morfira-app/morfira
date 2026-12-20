"""An error message is English and stable (the same rule as ADR 0591 of the apps).

Agents, MCP clients, logs and tests read the message of an `ApiError`, a `PersonMemoryError`, a
`ValueError` ... — so it is not German. A person sees a translation in the frontend, which maps the
error `code`, not the text.

The scan parses `app/**/*.py` and looks at the message arguments (positional and
`detail=`/`message=`) of every call whose name ends in `Error` or is `HTTPException`, or that is a
helper building such an error (`_bad(text)`), and at module constants named `*_MESSAGE`.
The language detection is the one of
`scripts/audit/comment-language.py` (`is_german`), ported here because the backend image does not
contain `scripts/`.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"

DE_WORDS = set(
    """der die das den dem des und nicht ist sind wird werden wurde wurden ein eine einen einem
    einer eines mit für auf sonst weil kein keine keinen keiner wenn nur auch noch schon bei
    aus nach vor über unter zum zur im am vom wie wer wo hier dann damit dass oder aber kann
    muss soll darf sich sie wir ihr diese dieser dieses diesen jede jeder jedes alle immer nie
    bis seit statt ohne gegen durch zu als hat haben gibt gilt steht liegt geht fehlt ob denn
    weder sondern sowie bzw nämlich trotzdem deshalb daher erst beim bleibt kommt""".split()
)
EN_WORDS = set(
    """the a an and is are be not with for when this that only from to of on it if then else by or
    which should must was were has have does do can cannot into we you returns return used use
    uses its no any each all been being but so than there these those they what where who why
    how""".split()
)
UMLAUT = re.compile(r"[äöüÄÖÜß]")
WORD = re.compile(r"[A-Za-zÄÖÜäöüß]+")
# Unlike the comment guard, „ also ends at a straight quote: messages often write „name" — the
# opening mark would otherwise swallow the whole sentence up to the next closing mark.
QUOTED = re.compile(r"„[^“”\"]*[“”\"]|“[^”]*”|\"[^\"]*\"|`[^`]*`|«[^»]*»|»[^«]*«")
IDENTIFIER = re.compile(r"\b\w+_\w+\b|\b[ÄÖÜ]\d+\b")


def is_german(text: str) -> bool:
    text = IDENTIFIER.sub(" ", QUOTED.sub(" ", text))
    de = en = 0
    for w in WORD.findall(text):
        lw = w.lower()
        if UMLAUT.search(w) or lw in DE_WORDS:
            de += 1
        elif lw in EN_WORDS:
            en += 1
    return de > en


def _text(node: ast.AST) -> str:
    """The literal text of a message argument; the `{...}` parts of an f-string become a space."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        return " ".join(_text(v) for v in node.values if isinstance(v, ast.Constant))
    if isinstance(node, ast.BinOp):
        return f"{_text(node.left)} {_text(node.right)}"
    if isinstance(node, ast.IfExp):
        return f"{_text(node.body)} {_text(node.orelse)}"
    return ""


def _callee(call: ast.Call) -> str:
    f = call.func
    if isinstance(f, ast.Name):
        return f.id
    if isinstance(f, ast.Attribute):
        return f.attr
    return ""


def _is_error_call(node: ast.AST, wrappers: frozenset[str] = frozenset()) -> bool:
    if not isinstance(node, ast.Call):
        return False
    callee = _callee(node)
    return callee.endswith("Error") or callee == "HTTPException" or callee in wrappers


def wrapper_names(source: str) -> set[str]:
    """Functions that build an error from their arguments (`_bad(text)` returns an `ApiError`)."""
    names: set[str] = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef) and any(
            _is_error_call(inner) for inner in ast.walk(node)
        ):
            names.add(node.name)
    return names


def german_messages(
    source: str, name: str = "<source>", wrappers: frozenset[str] = frozenset()
) -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    own = wrapper_names(source)
    tree = ast.parse(source)
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and re.search(r"(MESSAGE|MSG|DETAIL)$", t.id)
            for t in node.targets
        ):
            text = _text(node.value)
            if text and is_german(text):
                found.append((f"{name}:{node.lineno}", text))
        if not _is_error_call(node, wrappers | own):
            continue
        assert isinstance(node, ast.Call)
        args = list(node.args) + [k.value for k in node.keywords if k.arg in ("detail", "message")]
        for arg in args:
            text = _text(arg)
            if text and is_german(text):
                found.append((f"{name}:{arg.lineno}", text))
    return found


def test_no_error_message_in_app_is_german() -> None:
    found: list[tuple[str, str]] = []
    sources = {p: p.read_text(encoding="utf-8") for p in sorted(APP.rglob("*.py"))}
    # a helper that builds an error in one file is called from another — so collect them all
    wrappers = frozenset(n for src in sources.values() for n in wrapper_names(src))
    for path, src in sources.items():
        found += german_messages(src, str(path.relative_to(APP)), wrappers)
    assert not found, "German error messages (they are English, ADR 0591):\n" + "\n".join(
        f"  {where}: {text}" for where, text in found
    )


def test_the_scan_catches_a_german_message() -> None:
    german = (
        "raise ApiError(400, 'x', 'config.chain braucht mindestens eine Station')\n"
        "raise ValueError(f'Das Feld {name} ist nicht gesetzt')\n"
        "raise HTTPException(404, detail='Notiz nicht gefunden')\n"
        "raise PersonMemoryError('Der Eintrag existiert nicht')\n"
    )
    assert len(german_messages(german)) == 4
    english = "raise ApiError(400, 'x', 'config.chain needs at least one station')\n"
    assert german_messages(english) == []
    # a German word in double quotes is a name, not prose
    assert german_messages("raise ValueError('unknown key \"Zeitraum\"')") == []
