#!/usr/bin/env python3
"""Keeps the old product name out of published files.

Morfira was called differently until 2026-10-31. The renaming is complete: instances, identifiers,
formats and texts carry the new name, and the fallbacks for the old one were removed before the
first public release. What still names it is history that cannot change: migrations that new
instances run in order, the tests of those migrations, and one key derivation salt that encrypted
secrets depend on. Each such file is listed with its reason in `old-name-allowed.txt`.

Red (exit 1) when

- a published file names the old product name (any spelling) and is not listed, or a listed line
  pattern does not match the line,
- a listed file no longer names it, or no longer exists (stale entry — remove it, so the list stays
  the truth).

Published means the same as for planning-refs.py: tracked and not matched by the internal part of
`doc-pairs-scope.txt`.

  Usage: old-name.py [--root DIR]
"""

from __future__ import annotations

import argparse
import importlib.util
import re
import sys
from pathlib import Path

ALLOWED = "scripts/audit/old-name-allowed.txt"
SELF = {"scripts/audit/old-name.py", ALLOWED, "scripts/__tests__/old-name.test.sh"}
# Assembled so that this file does not name it in one piece.
OLD = re.compile("auta" + "rki", re.IGNORECASE)


def _planning_refs(root: Path):
    """Reuse the definition of “published” from planning-refs.py instead of a second copy."""
    path = root / "scripts/audit/planning-refs.py"
    spec = importlib.util.spec_from_file_location("planning_refs", path)
    if spec is None or spec.loader is None:
        sys.exit("old-name: scripts/audit/planning-refs.py not found")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def allowed(root: Path) -> list[tuple[str, re.Pattern[str], str]]:
    out = []
    for no, line in enumerate((root / ALLOWED).read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) != 3 or not all(p.strip() for p in parts):
            sys.exit(f"old-name: {ALLOWED}:{no}: expected <file>TAB<line regex>TAB<reason>")
        out.append((parts[0].strip(), re.compile(parts[1]), parts[2].strip()))
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=".")
    root = Path(ap.parse_args().root).resolve()
    pr = _planning_refs(root)
    patterns = pr.internal_patterns(root)
    rules = allowed(root)
    by_file: dict[str, list[tuple[re.Pattern[str], str]]] = {}
    for f, rx, why in rules:
        by_file.setdefault(f, []).append((rx, why))

    found: list[str] = []
    used: set[str] = set()
    checked = 0
    for rel in pr.files(root):
        if rel in SELF or pr.internal(rel, patterns):
            continue
        try:
            text = (root / rel).read_text(encoding="utf-8")
        except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
            continue
        checked += 1
        for no, line in enumerate(text.splitlines(), 1):
            if not OLD.search(line):
                continue
            if any(rx.search(line) for rx, _ in by_file.get(rel, [])):
                used.add(rel)
                continue
            found.append(f"{rel}:{no}: {line.strip()[:140]}")
    stale = sorted(set(by_file) - used)

    for f in found:
        print(f"  ✗ {f}")
    for f in stale:
        print(f"  ✗ {ALLOWED}: stale entry, the file no longer names the old name: {f}")
    print(
        f"old-name: {checked} published files, {len(found)} unlisted mentions, "
        f"{len(by_file)} allowed files, {len(stale)} stale entries"
    )
    if found:
        print("  Use the new name. Only history that cannot change goes into the allowed list,")
        print("  with its reason.")
    return 1 if found or stale else 0


if __name__ == "__main__":
    sys.exit(main())
