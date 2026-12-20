"""Restricted Python compute: validate a safe subset, then run it with a locked-down namespace.

This is the in-process layer of a defense-in-depth design (the tool additionally runs it in a
separate process with CPU/memory/file-size limits and a wall-clock timeout — the process boundary
is the real isolation). Allowed: arithmetic, comparisons, comprehensions, loops, defs, calls, and
the safe builtins below plus the ``math``/``statistics`` modules. Forbidden (rejected at parse
time): imports, names/attributes starting with ``_`` (blocks ``().__class__…`` escape chains), the
introspection attribute families of generators/coroutines/frames/tracebacks/code objects
(``gi_*``/``cr_*``/``ag_*``/``f_*``/``tb_*``/``co_*``, ADR-037) and ``str.format``/``format_map``
(which reach attributes via a string at runtime, hidden from the AST).

This is **compute only** (calculations, data wrangling) — not a shell. It is not a hard security
boundary against a determined adversary; for untrusted code the operator must run Core in an
OS-level sandbox (container / seccomp / namespaces). Execution of the tool is opt-in."""

import ast
import builtins
import io
import math
import statistics
from contextlib import redirect_stdout
from types import ModuleType, SimpleNamespace
from typing import Any

_SAFE_BUILTIN_NAMES = (
    "abs",
    "all",
    "any",
    "bool",
    "dict",
    "divmod",
    "enumerate",
    "filter",
    "float",
    "frozenset",
    "int",
    "len",
    "list",
    "map",
    "max",
    "min",
    "pow",
    "print",
    "range",
    "repr",
    "reversed",
    "round",
    "set",
    "slice",
    "sorted",
    "str",
    "sum",
    "tuple",
    "zip",
)
_FORBIDDEN_ATTRS = frozenset({"format", "format_map", "mro"})

# Attribute *families* instead of single names (ADR-037). The underscore safeguard covers the dunder
# world,
# but the introspection of generators (`gi_*`), coroutines (`cr_*`), async generators
# (`ag_*`), frames (`f_*`), tracebacks (`tb_*`) and code objects (`co_*`) carries **no**
# leading underscore — and a frame leads to the caller's global names, i.e. out of the
# restricted namespace. The prefix is blocked, not the names known today: whatever
# a future Python version adds to one of these families is closed without follow-up maintenance.
# `mro` reaches from every reachable type (`int`, `str` …) to the type hierarchy.
_FORBIDDEN_ATTR_PREFIXES = ("_", "gi_", "cr_", "ag_", "f_", "tb_", "co_")


class UnsafeCodeError(ValueError):
    """Raised when code uses a construct the sandbox refuses to run."""


def _check_attribute(name: str) -> None:
    if name.startswith(_FORBIDDEN_ATTR_PREFIXES) or name in _FORBIDDEN_ATTRS:
        raise UnsafeCodeError(f"access to attribute '{name}' is not allowed")


class _Validator(ast.NodeVisitor):
    def visit_Import(self, node: ast.Import) -> None:
        raise UnsafeCodeError("imports are not allowed")

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        raise UnsafeCodeError("imports are not allowed")

    def visit_Attribute(self, node: ast.Attribute) -> None:
        _check_attribute(node.attr)
        self.generic_visit(node)

    def visit_MatchClass(self, node: ast.MatchClass) -> None:
        # `case K(name=x)` reads the attribute `name` of the subject — an attribute access without
        # an
        # `ast.Attribute` node. The same rule, otherwise there would be a second entrance past it.
        for name in node.kwd_attrs:
            _check_attribute(name)
        self.generic_visit(node)

    def visit_Name(self, node: ast.Name) -> None:
        if node.id.startswith("_"):
            raise UnsafeCodeError(f"use of name '{node.id}' is not allowed")
        self.generic_visit(node)

    def visit_Global(self, node: ast.Global) -> None:
        raise UnsafeCodeError("'global' is not allowed")

    def visit_Nonlocal(self, node: ast.Nonlocal) -> None:
        raise UnsafeCodeError("'nonlocal' is not allowed")


def validate_code(code: str) -> ast.Module:
    """Parse and reject disallowed constructs; returns the validated AST."""
    try:
        tree = ast.parse(code, mode="exec")
    except SyntaxError as exc:
        raise UnsafeCodeError(f"syntax error: {exc}") from exc
    _Validator().visit(tree)
    return tree


def _safe_builtins() -> dict[str, Any]:
    return {name: getattr(builtins, name) for name in _SAFE_BUILTIN_NAMES}


def _jsonable(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, (list, tuple, set, frozenset)):
        return [_jsonable(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _jsonable(item) for key, item in value.items()}
    return repr(value)


def _sanitised(module: ModuleType) -> SimpleNamespace:
    """Only the functions and constants of a module — **no modules** (audit S-01).

    The reproduced breakout was `statistics.sys.modules['os']`: a module carries everything it
    has imported itself, and the AST check saw only harmless attribute accesses in it (no
    underscore, no `format`). Forbidding names would be a race — `statistics` brings along
    `math`, `random`, `numbers` besides `sys`, and the next Python version brings others.

    Instead of blocking, it is therefore not handed out in the first place: the sandbox namespace
    gets a
    flat copy of the public names **without** module objects. That closes the whole class, not
    one path out of it."""
    return SimpleNamespace(
        **{
            name: value
            for name, value in vars(module).items()
            if not name.startswith("_") and not isinstance(value, ModuleType)
        }
    )


def run_code(code: str) -> dict[str, Any]:
    """Validate + execute restricted code; return {"stdout", "result"} (the ``result`` variable).

    Raises UnsafeCodeError for rejected code; execution errors propagate to the caller."""
    tree = validate_code(code)
    namespace: dict[str, Any] = {
        "__builtins__": _safe_builtins(),
        "math": _sanitised(math),
        "statistics": _sanitised(statistics),
    }
    buffer = io.StringIO()
    with redirect_stdout(buffer):
        exec(compile(tree, "<sandbox>", "exec"), namespace)  # noqa: S102 — locked-down namespace
    return {"stdout": buffer.getvalue(), "result": _jsonable(namespace.get("result"))}
