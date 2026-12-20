"""Subprocess entry for the sandboxed code interpreter.

Reads ``{"code": ...}`` from stdin, runs it through the restricted sandbox, writes
``{"stdout","result"}`` or ``{"error"}`` as JSON to stdout. Standalone — no app imports; the
process boundary plus the rlimits set by the parent (CPU/memory/file-size) are the isolation."""

import json
import sys

import sandbox  # sibling module — the script's directory is on sys.path


def main() -> None:
    try:
        request = json.loads(sys.stdin.read() or "{}")
    except ValueError:
        print(json.dumps({"error": "invalid request"}))
        return
    code = request.get("code", "")
    try:
        output = sandbox.run_code(code)
    except sandbox.UnsafeCodeError as exc:
        print(json.dumps({"error": f"rejected: {exc}"}))
        return
    except Exception as exc:  # the user code raised — report, don't crash the runner
        print(json.dumps({"error": f"{type(exc).__name__}: {exc}"}))
        return
    print(json.dumps(output, ensure_ascii=False))


if __name__ == "__main__":
    main()
