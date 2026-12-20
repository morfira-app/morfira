"""First-party tool: run restricted Python in a sandboxed subprocess (compute only).

Defense-in-depth: the code is validated against a safe subset (``sandbox.py``) and executed in a
separate Python process locked down with resource limits (address space, CPU time, file size = 0,
process count, open files), ``PR_SET_NO_NEW_PRIVS`` and a best-effort network namespace
(``unshare(CLONE_NEWNET)``) plus a wall-clock timeout — the process boundary is the real isolation.
The child gets a fixed, minimal environment (``_SANDBOX_ENV``), never Core's own (ADR-037).
It is **opt-in** (``code_interpreter_enabled``, default off) because even sandboxed code execution
is a risk the operator must consciously accept.

These OS controls are best-effort hardening (ADR-017), not a hard boundary: the network namespace
needs the capability to create one (``CAP_SYS_ADMIN`` / unprivileged userns) and is silently skipped
otherwise — the guaranteed network defense is the AST sandbox (no imports ⇒ no ``socket``). For
genuinely untrusted input the operator must still run Core inside an OS-level sandbox
(container / seccomp / namespaces).

Use it for calculations and data wrangling (it exposes the safe builtins + ``math``/``statistics``);
set a ``result`` variable and/or ``print(...)`` to return output. Read-only by design — no
filesystem writes (RLIMIT_FSIZE=0), no imports, no network library access."""

import asyncio
import json
import os
import sys
from typing import Any

from app.pluginkernel.contracts import (
    ToolCategory,
    ToolContext,
    ToolPlugin,
    ToolResult,
    ToolSpec,
)

_RUNNER = os.path.join(os.path.dirname(__file__), "runner.py")

# The complete environment of the sandbox process (ADR-037). Without ``env=`` a child inherits the
# parent's environment — and Core's carries ``ENCRYPTION_KEY``, ``ADMIN_API_KEY`` and the database
# URL with its password. ``-E`` only stops Python from *interpreting* ``PYTHON*`` variables; the
# values stay readable in the child. The runner needs none of them: the interpreter is an absolute
# path, its script directory is ``sys.path[0]``, and a UTF-8 locale keeps ``print`` of non-ASCII
# text working. Fixed values, deliberately not copied from ``os.environ`` — copying "a few harmless
# ones" is how a secret finds its way back in.
_SANDBOX_ENV = {"PATH": os.defpath, "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}

# Linux hardening constants applied inside the subprocess (post-fork, pre-exec).
_PR_SET_NO_NEW_PRIVS = 38
_CLONE_NEWNET = 0x40000000


def _capped_rlimit(current: tuple[int, int], desired: int, infinity: int) -> tuple[int, int]:
    """Lower a limit's soft value to ``desired`` without ever raising it above the hard cap."""
    _soft, hard = current
    if hard != infinity:
        desired = min(desired, hard)
    return (desired, hard)


def _libc_function(name: str) -> Any:
    """A libc function (``prctl``, ``unshare``) or ``None`` where unavailable.

    Resolved in the PARENT, before fork: the child runs under ``RLIMIT_AS``, and once Core's own
    address space exceeds that limit (it does as soon as LiteLLM is loaded, ~576 MB vs. 512 MB)
    the child can no longer map ``_ctypes`` — the import failed, the error was swallowed, and
    both controls were silently skipped."""
    try:
        import ctypes

        return getattr(ctypes.CDLL(None, use_errno=True), name)
    except Exception:
        return None


def _set_no_new_privs(prctl: Any) -> None:
    """Best-effort ``prctl(PR_SET_NO_NEW_PRIVS)``: the child can never gain privileges via a
    setuid/setgid exec. Silently ignored where unavailable."""
    if prctl is None:
        return
    try:
        prctl(_PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)
    except Exception:
        pass


def _isolate_network(unshare: Any) -> None:
    """Best-effort ``unshare(CLONE_NEWNET)``: move the child into an empty network namespace
    (no interfaces). Needs the capability to create one; silently skipped otherwise — the AST
    sandbox is the guaranteed network defense."""
    if unshare is None:
        return
    try:
        unshare(_CLONE_NEWNET)
    except Exception:
        pass


def _harden_preexec(memory_mb: int, cpu_seconds: int, max_processes: int, max_open_files: int):
    """Build the ``preexec_fn`` that locks down the subprocess before ``exec`` (POSIX only)."""
    import resource

    # Everything the child needs is loaded here, in the parent — after fork nothing new is mapped.
    prctl, unshare = _libc_function("prctl"), _libc_function("unshare")

    def _apply() -> None:
        # Privileges and network first, limits last: under RLIMIT_AS a failing call stays silent.
        _set_no_new_privs(prctl)
        _isolate_network(unshare)
        memory_bytes = memory_mb * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (memory_bytes, memory_bytes))
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
        resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))  # no file writes
        infinity = resource.RLIM_INFINITY
        nproc = getattr(resource, "RLIMIT_NPROC", None)
        if nproc is not None:
            current = resource.getrlimit(nproc)
            resource.setrlimit(nproc, _capped_rlimit(current, max_processes, infinity))
        current_nofile = resource.getrlimit(resource.RLIMIT_NOFILE)
        resource.setrlimit(
            resource.RLIMIT_NOFILE, _capped_rlimit(current_nofile, max_open_files, infinity)
        )

    return _apply


async def _execute(
    code: str, timeout_s: int, memory_mb: int, max_processes: int, max_open_files: int
) -> ToolResult:
    preexec = (
        _harden_preexec(memory_mb, timeout_s, max_processes, max_open_files)
        if os.name == "posix"
        else None
    )
    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "-E",
        "-s",
        "-B",
        _RUNNER,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        preexec_fn=preexec,
        env=dict(_SANDBOX_ENV),
    )
    payload = json.dumps({"code": code}).encode()
    try:
        out, err = await asyncio.wait_for(proc.communicate(payload), timeout_s + 1)
    except TimeoutError:
        proc.kill()
        await proc.wait()
        return ToolResult(error=True, content=f"Execution timed out after {timeout_s}s")

    if proc.returncode != 0:
        # Killed by an rlimit (CPU/memory) or a hard crash — stdout JSON was not produced.
        detail = (err.decode(errors="replace").strip() or "process terminated")[:300]
        return ToolResult(error=True, content=f"Execution aborted: {detail}")
    try:
        data = json.loads(out.decode() or "{}")
    except (ValueError, UnicodeDecodeError):
        return ToolResult(error=True, content="Invalid sandbox output")

    if "error" in data:
        return ToolResult(error=True, content=str(data["error"]))
    stdout = data.get("stdout", "")
    result = data.get("result")
    if stdout:
        content = stdout if result is None else f"{stdout}\nresult: {json.dumps(result)}"
    else:
        content = json.dumps(result, ensure_ascii=False) if result is not None else "(no output)"
    return ToolResult(content=content, data={"stdout": stdout, "result": result})


class CodeInterpreterTool(ToolPlugin):
    def spec(self) -> ToolSpec:
        return ToolSpec(
            name="code_interpreter",
            description=(
                "Run restricted Python for calculations and data wrangling in a sandboxed "
                "subprocess. Set a `result` variable and/or print(...) to return output. No "
                "imports, no file/network access."
            ),
            parameters_schema={
                "type": "object",
                "properties": {"code": {"type": "string", "description": "Python code to run"}},
                "required": ["code"],
            },
            # Checked and deliberately READ (ADR-037): the calculation has no external effect that
            # an
            # approval could meaningfully check — one approval per calculation would be noise that
            # gets confirmed unread. The protection against a breakout is the process boundary, not
            # the category; hence opt-in (plugin inactive + `code_interpreter_enabled`).
            category=ToolCategory.READ,
        )

    async def run(self, args: dict[str, Any], ctx: ToolContext) -> ToolResult:
        if not ctx.settings.get_bool("code_interpreter_enabled", False):
            return ToolResult(
                error=True,
                content="Code interpreter is disabled (enable 'code_interpreter_enabled').",
            )
        code = str(args.get("code") or "")
        if not code.strip():
            return ToolResult(error=True, content="No code provided.")
        timeout_s = max(1, ctx.settings.get_int("code_interpreter_timeout_s", 5))
        memory_mb = max(64, ctx.settings.get_int("code_interpreter_memory_mb", 512))
        max_processes = max(1, ctx.settings.get_int("code_interpreter_max_processes", 64))
        max_open_files = max(16, ctx.settings.get_int("code_interpreter_max_open_files", 256))
        return await _execute(code, timeout_s, memory_mb, max_processes, max_open_files)
