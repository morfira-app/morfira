"""N8: OS-level hardening of the code_interpreter subprocess (ADR-017).

Verified through a *non-sandboxed* probe subprocess launched with the real ``preexec_fn`` — the
AST sandbox is too restrictive to observe rlimits/no-new-privs/netns from within, so we check the
process-level effects directly. Network isolation needs a capability that unprivileged CI usually
lacks; that test skips gracefully in that case."""

import asyncio
import json
import os
import resource
import subprocess
import sys
from types import SimpleNamespace

import pytest
from code_interpreter import CodeInterpreterTool, _capped_rlimit, _harden_preexec

pytestmark = pytest.mark.skipif(os.name != "posix", reason="POSIX-only hardening")

# Runs in the hardened child; reports the observable effects as JSON on stdout (a pipe, so
# RLIMIT_FSIZE=0 does not block it). Reads /proc (reads are unaffected by FSIZE).
_PROBE = """
import json, resource
nnp = "?"
try:
    with open("/proc/self/status") as f:
        for line in f:
            if line.startswith("NoNewPrivs"):
                nnp = line.split()[1]
except OSError:
    pass
ifaces = []
try:
    with open("/proc/net/dev") as f:
        ifaces = [line.split(":")[0].strip() for line in f.readlines()[2:]]
except OSError:
    pass
print(json.dumps({
    "nnp": nnp,
    "nofile": resource.getrlimit(resource.RLIMIT_NOFILE)[0],
    "nproc": resource.getrlimit(resource.RLIMIT_NPROC)[0],
    "ifaces": [i for i in ifaces if i],
}))
"""


def _run_probe(max_processes: int = 64, max_open_files: int = 128) -> dict:
    preexec = _harden_preexec(512, 5, max_processes, max_open_files)
    proc = subprocess.run(
        [sys.executable, "-E", "-s", "-B", "-c", _PROBE],
        capture_output=True,
        text=True,
        preexec_fn=preexec,
        timeout=15,
    )
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout)


# ── pure ─────────────────────────────────────────────────────────────────────
def test_capped_rlimit_lowers_but_never_raises():
    inf = resource.RLIM_INFINITY
    assert _capped_rlimit((1024, 4096), 256, inf) == (256, 4096)
    assert _capped_rlimit((100, 100), 256, inf) == (100, 100)  # capped down to the hard limit
    assert _capped_rlimit((1024, inf), 256, inf) == (256, inf)


# ── applied to the real subprocess ───────────────────────────────────────────
def test_no_new_privs_is_set():
    assert _run_probe()["nnp"] == "1"


# A fresh interpreter (``ctypes`` not loaded yet) whose address space is larger than the child's
# RLIMIT_AS — the state Core is in once LiteLLM is loaded (ADR-054: ~576 MB vs. 512 MB).
_LARGE_PARENT = """
import json, mmap, subprocess, sys
from code_interpreter import _harden_preexec
ctypes_before = "ctypes" in sys.modules
ballast = mmap.mmap(-1, 1024 * 1024 * 1024)  # 1 GiB reserved, never touched
proc = subprocess.run(
    [sys.executable, "-E", "-s", "-B", "-c", PROBE],
    capture_output=True, text=True, preexec_fn=_harden_preexec(512, 5, 64, 128), timeout=15,
)
print(json.dumps({"ctypes_before": ctypes_before, "rc": proc.returncode, "out": proc.stdout}))
"""


def test_no_new_privs_survives_a_parent_larger_than_the_memory_limit():
    """The child used to load ``_ctypes`` only AFTER ``RLIMIT_AS``; with a large parent the mapping
    failed, the error was swallowed and prctl/unshare were silently skipped — in the full test
    run (and in Core, once LiteLLM is loaded) the sandbox ran without no-new-privs."""
    script = _LARGE_PARENT.replace("PROBE", repr(_PROBE))
    env = {**os.environ, "PYTHONPATH": os.pathsep.join(p for p in sys.path if p)}
    outer = subprocess.run(
        [sys.executable, "-c", script], capture_output=True, text=True, env=env, timeout=60
    )
    assert outer.returncode == 0, outer.stderr
    result = json.loads(outer.stdout)
    assert result["ctypes_before"] is False  # otherwise the test proves nothing
    assert result["rc"] == 0
    assert json.loads(result["out"])["nnp"] == "1"


def test_process_and_file_rlimits_are_applied():
    probe = _run_probe(max_processes=48, max_open_files=96)
    assert 0 < probe["nofile"] <= 96
    assert 0 < probe["nproc"] <= 48


def test_network_namespace_isolated_or_skipped():
    ifaces = _run_probe()["ifaces"]
    if [i for i in ifaces if i != "lo"]:
        pytest.skip("unprivileged network namespace unavailable in this environment")
    assert ifaces in ([], ["lo"])  # empty netns → at most a (down) loopback


# ── end-to-end: hardening must not break normal compute ──────────────────────
def _ctx() -> SimpleNamespace:
    values = {"code_interpreter_enabled": True}
    settings = SimpleNamespace(
        get_bool=lambda key, default=False: values.get(key, default),
        get_int=lambda key, default=0: values.get(key, default),
    )
    return SimpleNamespace(settings=settings)


def test_hardened_subprocess_still_computes():
    res = asyncio.run(CodeInterpreterTool().run({"code": "result = 6 * 7"}, _ctx()))
    assert not res.error, res.content
    assert res.data["result"] == 42


# ── ADR-037: the child does not inherit Core's environment ───────────────────
# Stands in for the runner and reports the *names* of its environment in the runner's own output
# format — so the real `_execute` path (flags, preexec, env) is what gets checked.
_ENV_PROBE = """
import json, os
print(json.dumps({"stdout": "", "result": sorted(os.environ)}))
"""


def test_the_sandbox_process_does_not_see_cores_environment(tmp_path, monkeypatch):
    """Core's environment carries the encryption key, the admin key and the database password.
    `-E` only stops Python from interpreting `PYTHON*` variables — the values stayed readable."""
    import code_interpreter

    probe = tmp_path / "probe_runner.py"
    probe.write_text(_ENV_PROBE)
    monkeypatch.setattr(code_interpreter, "_RUNNER", str(probe))
    monkeypatch.setenv("ENCRYPTION_KEY", "neutral-test-value")
    monkeypatch.setenv("MORFIRA_ENV_MARKER", "neutral-test-value")

    res = asyncio.run(CodeInterpreterTool().run({"code": "result = 1"}, _ctx()))
    assert not res.error, res.content
    seen = set(res.data["result"])
    assert "ENCRYPTION_KEY" not in seen
    assert "MORFIRA_ENV_MARKER" not in seen
    assert seen <= set(code_interpreter._SANDBOX_ENV)


def test_non_ascii_output_survives_the_minimal_environment():
    """Without an inherited environment, `_SANDBOX_ENV` decides the encoding — umlauts must arrive
    intact, otherwise the hardening would be a silent regression for German texts."""
    res = asyncio.run(CodeInterpreterTool().run({"code": "print('Größe: ü')"}, _ctx()))
    assert not res.error, res.content
    assert "Größe: ü" in res.data["stdout"]
