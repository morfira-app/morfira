"""Static plugin security scan (N7, ADR-016): AST detectors, real-plugin scan, admin API."""

from pathlib import Path

from app.pluginkernel.security_scan import scan_plugin_report, scan_source
from tests.conftest import ADMIN_HEADERS

URL = "/api/v1/admin/plugins"
PLUGINS_DIR = Path(__file__).resolve().parents[2] / "plugins"


# ── Detectors (pure) ─────────────────────────────────────────────────────────
def test_flags_dynamic_exec():
    findings = scan_source("eval('1+1')\nexec('x=1')\ncompile('1', '<s>', 'eval')", "m.py")
    assert {f.code for f in findings} == {"dynamic-exec"}
    assert all(f.severity == "high" for f in findings)
    assert len(findings) == 3


def test_flags_dunder_import():
    assert [f.code for f in scan_source("mod = __import__('os')", "m.py")] == ["dynamic-import"]


def test_flags_subprocess_import_and_call():
    codes = [f.code for f in scan_source("import subprocess\nsubprocess.run(['ls'])", "m.py")]
    assert codes.count("subprocess") == 2


def test_flags_asyncio_subprocess():
    src = "import asyncio\n\n\nasync def f():\n    await asyncio.create_subprocess_exec('ls')\n"
    assert any(f.code == "subprocess" and f.severity == "high" for f in scan_source(src, "m.py"))


def test_flags_socket():
    assert {f.code for f in scan_source("import socket\ns = socket.socket()", "m.py")} == {"socket"}


def test_flags_os_exec():
    assert any(
        f.code == "os-exec" and f.severity == "high"
        for f in scan_source("import os\nos.system('ls')", "m.py")
    )


def test_flags_open_write_but_not_read():
    assert [f.code for f in scan_source("open('f', 'w')", "m.py")] == ["file-write"]
    assert [f.code for f in scan_source("open('f', mode='a')", "m.py")] == ["file-write"]
    assert scan_source("open('f')", "m.py") == []
    assert scan_source("open('f', 'r')", "m.py") == []


def test_flags_internal_app_import_beyond_contracts():
    findings = scan_source("from app.db.models import Plugin", "m.py")
    assert [f.code for f in findings] == ["internal-import"]
    assert findings[0].severity == "high"


def test_allows_the_contracts_boundary():
    src = "from app.pluginkernel.contracts import ToolPlugin\nimport app.pluginkernel.contracts\n"
    assert scan_source(src, "m.py") == []


def test_clean_source_has_no_findings():
    assert scan_source("import math\n\n\ndef add(a, b):\n    return a + b\n", "m.py") == []


def test_syntax_error_is_info_not_crash():
    findings = scan_source("def (:", "m.py")
    assert [f.code for f in findings] == ["syntax-error"]
    assert findings[0].severity == "info"


# ── Real plugins (path-based, no import) ─────────────────────────────────────
def test_scans_real_code_interpreter_package():
    report = scan_plugin_report("code_interpreter", PLUGINS_DIR)
    codes = {f["code"] for f in report["findings"]}
    assert "subprocess" in codes  # asyncio.create_subprocess_exec in __init__.py
    assert "dynamic-exec" in codes  # exec/compile in sandbox.py
    assert report["counts"]["high"] >= 1
    assert report["clean"] is False
    # every shipped built-in imports only the sanctioned contracts surface
    assert "internal-import" not in codes


def test_clean_builtin_parser_scans_clean():
    report = scan_plugin_report("plaintext_parser", PLUGINS_DIR)
    assert report["counts"]["high"] == 0
    codes = {f["code"] for f in report["findings"]}
    assert "internal-import" not in codes and "subprocess" not in codes


def test_missing_source_is_reported():
    report = scan_plugin_report("does_not_exist_anywhere", PLUGINS_DIR)
    assert [f["code"] for f in report["findings"]] == ["source-not-found"]


# ── Admin API ────────────────────────────────────────────────────────────────
def test_api_populates_findings_at_startup_and_on_scan(client):
    rows = client.get(URL, headers=ADMIN_HEADERS).json()
    code_interpreter = next(r for r in rows if r["name"] == "code_interpreter")
    # startup load() scans every plugin (active or not) → report already present
    assert code_interpreter["security_findings"] is not None
    assert code_interpreter["security_findings"]["counts"]["high"] >= 1
    assert code_interpreter["security_findings"]["clean"] is False

    # on-demand re-scan returns the same shape without reloading the plugin
    scanned = client.post(f"{URL}/{code_interpreter['id']}/scan", headers=ADMIN_HEADERS)
    assert scanned.status_code == 200
    assert scanned.json()["security_findings"]["clean"] is False


def test_api_clean_plugin_reports_clean(client):
    rows = client.get(URL, headers=ADMIN_HEADERS).json()
    plaintext = next(r for r in rows if r["name"] == "plaintext_parser")
    assert plaintext["security_findings"] is not None
    assert plaintext["security_findings"]["clean"] is True
