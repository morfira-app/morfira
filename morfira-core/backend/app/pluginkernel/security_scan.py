"""Static (AST) security scan of plugin source (N7, ADR-016).

A defense-in-depth, operator-facing audit: at registration/reload every plugin's Python
source is parsed and screened for constructs that warrant human review — dynamic code
execution (``eval``/``exec``/``compile``/``__import__``), process spawning
(``subprocess``/``os.system``/``asyncio.create_subprocess_*``), raw ``socket`` access,
filesystem writes (``open(..., "w")``) and — most importantly — imports of core internals
beyond the plugin ``contracts`` boundary (CLAUDE.md: "Plugins ... importieren nie
Kern-Interna jenseits von contracts.py").

This is a *report*, not a gate: plugins are operator-curated code (ADR-001), so the scan
makes visible what a plugin does rather than blocking it. It complements — never replaces —
dev-time linting and the OS-level sandbox. The detection is purely syntactic (AST); it never
imports or runs the plugin, so scanning untrusted source is itself safe.
"""

import ast
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# Imports from the core a plugin may legitimately use (the sanctioned contract surface).
_ALLOWED_APP_MODULES = ("app.pluginkernel.contracts", "app.pluginkernel")

# Builtins that execute arbitrary code coming from data.
_DYNAMIC_EXEC = frozenset({"eval", "exec", "compile"})

# ``os`` functions that spawn a process or run a shell.
_OS_EXEC = frozenset(
    {
        "system",
        "popen",
        "execl",
        "execle",
        "execlp",
        "execlpe",
        "execv",
        "execve",
        "execvp",
        "execvpe",
        "spawnl",
        "spawnle",
        "spawnlp",
        "spawnlpe",
        "spawnv",
        "spawnve",
        "spawnvp",
        "spawnvpe",
    }
)

# ``asyncio`` subprocess helpers.
_ASYNCIO_SUBPROCESS = frozenset({"create_subprocess_exec", "create_subprocess_shell"})

SEVERITY_HIGH = "high"
SEVERITY_WARNING = "warning"
SEVERITY_INFO = "info"


@dataclass(frozen=True)
class Finding:
    """One flagged construct. ``code`` is the stable machine key; ``severity`` is one of
    ``high``/``warning``/``info``; ``message`` is a short technical description."""

    code: str
    severity: str
    message: str
    filename: str
    line: int

    def as_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "severity": self.severity,
            "message": self.message,
            "filename": self.filename,
            "line": self.line,
        }


def _is_allowed_app_module(name: str) -> bool:
    return any(name == mod or name.startswith(mod + ".") for mod in _ALLOWED_APP_MODULES)


class _Scanner(ast.NodeVisitor):
    def __init__(self, filename: str) -> None:
        self.filename = filename
        self.findings: list[Finding] = []

    def _add(self, code: str, severity: str, message: str, node: ast.AST) -> None:
        self.findings.append(
            Finding(code, severity, message, self.filename, getattr(node, "lineno", 0))
        )

    def _check_module(self, name: str, node: ast.AST) -> None:
        top = name.split(".")[0]
        if top == "subprocess":
            self._add("subprocess", SEVERITY_WARNING, "imports the subprocess module", node)
        elif top == "socket":
            self._add("socket", SEVERITY_WARNING, "imports the socket module", node)
        if (name == "app" or name.startswith("app.")) and not _is_allowed_app_module(name):
            self._add(
                "internal-import",
                SEVERITY_HIGH,
                f"imports core internals '{name}' beyond the plugin contracts boundary",
                node,
            )

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            self._check_module(alias.name, node)
        self.generic_visit(node)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        module = node.module or ""
        self._check_module(module, node)
        if module == "os":
            for alias in node.names:
                if alias.name in _OS_EXEC:
                    self._add(
                        "os-exec",
                        SEVERITY_HIGH,
                        f"imports os.{alias.name} (process execution)",
                        node,
                    )
        elif module == "asyncio":
            for alias in node.names:
                if alias.name in _ASYNCIO_SUBPROCESS:
                    self._add(
                        "subprocess",
                        SEVERITY_HIGH,
                        f"imports asyncio.{alias.name} (subprocess spawning)",
                        node,
                    )
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call) -> None:
        func = node.func
        if isinstance(func, ast.Name):
            if func.id in _DYNAMIC_EXEC:
                self._add(
                    "dynamic-exec",
                    SEVERITY_HIGH,
                    f"call to {func.id}() (dynamic code execution)",
                    node,
                )
            elif func.id == "__import__":
                self._add(
                    "dynamic-import",
                    SEVERITY_WARNING,
                    "call to __import__() (dynamic import)",
                    node,
                )
            elif func.id == "open":
                self._check_open(node)
        elif isinstance(func, ast.Attribute):
            self._check_attribute_call(func, node)
        self.generic_visit(node)

    def _check_attribute_call(self, func: ast.Attribute, node: ast.Call) -> None:
        base = func.value.id if isinstance(func.value, ast.Name) else None
        attr = func.attr
        if base == "os" and attr in _OS_EXEC:
            self._add("os-exec", SEVERITY_HIGH, f"call to os.{attr}() (process execution)", node)
        elif base == "subprocess":
            self._add(
                "subprocess",
                SEVERITY_HIGH,
                f"call to subprocess.{attr}() (process execution)",
                node,
            )
        elif base == "asyncio" and attr in _ASYNCIO_SUBPROCESS:
            self._add(
                "subprocess", SEVERITY_HIGH, f"call to asyncio.{attr}() (subprocess spawning)", node
            )
        elif base == "socket" and attr == "socket":
            self._add("socket", SEVERITY_HIGH, "call to socket.socket() (raw network access)", node)

    def _check_open(self, node: ast.Call) -> None:
        mode: str | None = None
        if len(node.args) >= 2 and isinstance(node.args[1], ast.Constant):
            if isinstance(node.args[1].value, str):
                mode = node.args[1].value
        for kw in node.keywords:
            if kw.arg == "mode" and isinstance(kw.value, ast.Constant):
                if isinstance(kw.value.value, str):
                    mode = kw.value.value
        if mode is not None and any(ch in mode for ch in ("w", "a", "x", "+")):
            self._add("file-write", SEVERITY_WARNING, f"open(..., {mode!r}) writes to disk", node)


def scan_source(source: str, filename: str) -> list[Finding]:
    """Screen one Python source string; a syntax error yields a single info finding."""
    try:
        tree = ast.parse(source, filename=filename)
    except SyntaxError as exc:
        return [
            Finding(
                "syntax-error",
                SEVERITY_INFO,
                f"could not parse: {exc.msg}",
                filename,
                exc.lineno or 0,
            )
        ]
    scanner = _Scanner(filename)
    scanner.visit(tree)
    return scanner.findings


def _iter_python_files(root: Path) -> list[Path]:
    return sorted(p for p in root.rglob("*.py") if "__pycache__" not in p.parts)


def scan_plugin_source(module_path: str, plugins_dir: Path) -> list[Finding]:
    """Locate a plugin's source under ``plugins_dir`` (package dir or single module) and scan
    every Python file. Never imports the code — resolution is by path only."""
    top = module_path.split(".")[0]
    package_dir = plugins_dir / top
    module_file = plugins_dir / f"{top}.py"
    if package_dir.is_dir():
        files = _iter_python_files(package_dir)
    elif module_file.is_file():
        files = [module_file]
    else:
        return [
            Finding(
                "source-not-found",
                SEVERITY_INFO,
                f"no source found for module '{module_path}' under {plugins_dir}",
                module_path,
                0,
            )
        ]
    findings: list[Finding] = []
    for path in files:
        rel = path.relative_to(plugins_dir).as_posix()
        try:
            text = path.read_text(encoding="utf-8")
        except OSError as exc:
            findings.append(Finding("read-error", SEVERITY_INFO, str(exc), rel, 0))
            continue
        findings.extend(scan_source(text, rel))
    return findings


def build_report(findings: list[Finding]) -> dict[str, Any]:
    """Aggregate findings into the stored/serialized report shape."""
    counts = {SEVERITY_HIGH: 0, SEVERITY_WARNING: 0, SEVERITY_INFO: 0}
    for finding in findings:
        counts[finding.severity] = counts.get(finding.severity, 0) + 1
    return {
        "findings": [finding.as_dict() for finding in findings],
        "counts": counts,
        "clean": counts[SEVERITY_HIGH] == 0 and counts[SEVERITY_WARNING] == 0,
    }


def scan_plugin_report(module_path: str, plugins_dir: Path) -> dict[str, Any]:
    """Full report for one plugin module — the value stored in ``plugins.security_findings``."""
    return build_report(scan_plugin_source(module_path, plugins_dir))
