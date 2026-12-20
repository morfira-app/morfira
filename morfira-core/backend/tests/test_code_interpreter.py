"""Sandboxed code interpreter: the AST restriction (pure) + the subprocess tool (opt-in)."""

import asyncio
from types import SimpleNamespace

import pytest
from code_interpreter import CodeInterpreterTool
from code_interpreter.sandbox import UnsafeCodeError, run_code, validate_code

# --- sandbox (pure, no subprocess) ---


def test_run_code_returns_result_and_stdout():
    out = run_code("print('hi')\nresult = sum(range(5))")
    assert out["result"] == 10
    assert "hi" in out["stdout"]


def test_run_code_allows_math_and_safe_methods():
    out = run_code("result = round(math.sqrt(16)) + len('abc'.upper())")
    assert out["result"] == 7


@pytest.mark.parametrize(
    "code",
    [
        "import os",
        "from sys import argv",
        "result = ().__class__",
        "result = (). __class__.__bases__",
        "result = '{0.__class__}'.format(())",
        "x = __builtins__",
        "global y",
    ],
)
def test_validate_rejects_dangerous_code(code):
    with pytest.raises(UnsafeCodeError):
        validate_code(code)


def test_dangerous_builtins_are_unavailable_at_runtime():
    # `open` passes the AST check but is not in the locked namespace → NameError, never a file op.
    with pytest.raises(NameError):
        run_code("result = open('x')")


# --- tool (real subprocess) ---


def _ctx(*, enabled: bool = True, timeout: int = 5, memory: int = 4096) -> SimpleNamespace:
    values = {
        "code_interpreter_enabled": enabled,
        "code_interpreter_timeout_s": timeout,
        "code_interpreter_memory_mb": memory,
    }
    settings = SimpleNamespace(
        get_bool=lambda key, default=False: values.get(key, default),
        get_int=lambda key, default=0: values.get(key, default),
    )
    return SimpleNamespace(settings=settings)


def test_tool_refuses_when_disabled():
    res = asyncio.run(CodeInterpreterTool().run({"code": "result = 1"}, _ctx(enabled=False)))
    assert res.error
    assert "disabled" in res.content


def test_tool_runs_code_in_subprocess():
    res = asyncio.run(CodeInterpreterTool().run({"code": "result = 6 * 7"}, _ctx()))
    assert not res.error, res.content
    assert res.data["result"] == 42


def test_tool_reports_rejected_code():
    res = asyncio.run(CodeInterpreterTool().run({"code": "import socket"}, _ctx()))
    assert res.error
    assert "rejected" in res.content


def test_tool_kills_infinite_loop():
    res = asyncio.run(CodeInterpreterTool().run({"code": "while True:\n    pass"}, _ctx(timeout=1)))
    assert res.error  # CPU rlimit / wall-clock timeout terminates it


def test_a_module_attribute_cannot_lead_out_of_the_sandbox():
    """**Audit S-01, reproduced and closed.** The breakout was
    `statistics.sys.modules['os']`: a module carries everything it imported itself, and the
    AST check saw only harmless attribute accesses in it — no underscore, no `format`.

    Forbidding names would be a race (`statistics` brings along `math`, `random`,
    `numbers` next to `sys`, the next Python version others). So nothing is handed out in the first
    place:
    the namespace gets a flat copy **without** module objects."""
    import statistics as real_statistics

    # Counter-check: the route exists in the real module — the sandbox just does not hand it out.
    assert hasattr(real_statistics, "sys")

    for code in (
        "result = statistics.sys.modules['os'].getcwd()",
        "result = math.sys.argv",
    ):
        with pytest.raises(AttributeError):
            run_code(code)


def test_the_allowed_maths_still_works():
    """A sandbox that also prevents what is allowed gets bypassed instead of used."""
    assert run_code("result = math.sqrt(16)")["result"] == 4.0
    assert run_code("result = statistics.mean([1, 2, 3])")["result"] == 2
    assert run_code("result = round(math.pi, 2)")["result"] == 3.14


# --- ADR-037: introspection attributes without an underscore ---


@pytest.mark.parametrize(
    "name",
    [
        "gi_frame",
        "gi_code",
        "cr_frame",
        "cr_await",
        "ag_frame",
        "f_globals",
        "f_back",
        "tb_frame",
        "tb_next",
        "co_consts",
        "gi_member_of_a_future_python",  # what is blocked is the family, not today's list
        "mro",
    ],
)
def test_introspection_attribute_families_are_rejected(name):
    """All that is checked is that the validator rejects the **name** — on a harmless value."""
    with pytest.raises(UnsafeCodeError, match=name):
        validate_code(f"value = 1\nresult = value.{name}")


@pytest.mark.parametrize("name", ["gi_frame", "__class__"])
def test_a_class_pattern_is_an_attribute_access_too(name):
    """`case K(name=x)` reads an attribute without an `ast.Attribute` node — a second entry
    point."""
    code = f"match 1:\n    case int({name}=v):\n        result = 0\n"
    with pytest.raises(UnsafeCodeError, match=name):
        validate_code(code)


def test_the_blocked_families_leave_the_handed_out_api_alone():
    """No method of the allowed types and no function from `math`/`statistics` falls under
    the block — otherwise it would hit legitimate calculations (except `format`, which is blocked
    deliberately)."""
    import builtins
    import math as real_math
    import statistics as real_statistics

    from code_interpreter.sandbox import (
        _FORBIDDEN_ATTRS,
        _SAFE_BUILTIN_NAMES,
        _check_attribute,
        _sanitised,
    )

    names: set[str] = set()
    for builtin in _SAFE_BUILTIN_NAMES:
        value = getattr(builtins, builtin)
        if isinstance(value, type):
            names |= {n for n in dir(value) if not n.startswith("_")}
    for module in (real_math, real_statistics):
        names |= set(vars(_sanitised(module)))
    for name in sorted(names - _FORBIDDEN_ATTRS):
        _check_attribute(name)
