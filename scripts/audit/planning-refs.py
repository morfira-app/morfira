#!/usr/bin/env python3
"""Keeps published files free of references to internal planning documents.

The planning behind Morfira (concepts, spikes, business documents) lives outside this repository and
is not published. A pointer to it in a published file leads a reader nowhere: a file name that does
not exist, a concept nobody can open. Where a comment needs its background, it names the decision
record (ADR) instead — those identifiers are explained in the README.

Red (exit 1) when a published file contains

- a mention of the internal planning repository,
- the file name of a planning document (`Konzept-….md`, `Spike-….md`),
- the name of a concept in quotation marks, in English or German,
- a concept named without quotes or given with a label: “concept Workflow-Aufgaben, phase 3”,
  “Konzept B6”, “finding B6 of the admin assistant concept”, “des Konzepts”,
- a market comparison of the planning repository by name (“Mendix comparison”, “PowerApps-Vergleich”).

The word in its plain sense stays allowed: “a second concept of flow”, “the deletion concept (ADR 0045)”.

Bare identifiers such as “spike V3”, “E8” or “B6” stay allowed, like ADR numbers.

Published means: tracked and not matched by the internal part of `doc-pairs-scope.txt` (the block
before the line `# Published, but not as a pair:`), which mirrors what the public export leaves out.
Internal files (ADRs, CLAUDE.md, plans) may keep their references, and so may this guard and its test,
which have to name what they look for.

  Usage: planning-refs.py [--root DIR]
"""

from __future__ import annotations

import argparse
import fnmatch
import re
import subprocess
import sys
from pathlib import Path

SCOPE = "scripts/audit/doc-pairs-scope.txt"
END_OF_INTERNAL = "# Published, but not as a pair:"
SELF = {"scripts/audit/planning-refs.py", "scripts/__tests__/planning-refs.test.sh"}

# A label of planning documents: phase 3, AP 2.3, § 8h, E3, B6, L12, G1.
_LABEL = r"(?:phase|stage|level|tier|step|AP|§)\s*\d|§|\b[A-ZÄÖÜ][A-Z]?\d+[a-z]?\b"
_UNQUOTED = "|".join(
    [
        # concept + a name or a label: “concept Workflow-Aufgaben”, “Konzept B6”, “concept app look AP 3”
        r"\b(?:concept|Konzepts?)\s+(?!ADR\b)(?:[A-ZÄÖÜ§]|[a-zäöü][\w-]*(?:\s+[\w-]+){0,2}"
        r"\s*,?\s*(?:" + _LABEL + "))",
        r"\bKonzept-[A-ZÄÖÜ](?![\w-]*\.md)",  # a planning file name without “.md”
        r"\b(?:concept|Konzept)\b[\s,(]*(?:" + _LABEL + ")",  # “(concept L6)”, “Konzept §10”
        r"(?:" + _LABEL + r")[^.;]{0,25}\bof\s+the\s+[\w -]{0,30}\bconcept\b",  # “B6 of the … concept”
        r"\b(?:des|im|aus dem|laut)\s+Konzept(?:s|es)?\b",  # German: “des Konzepts”
        r"\b(?:from|in|of|per|to)\s+the\s+concept\b|\bthe\s+concept\s+(?:says|states|promises)",
    ]
)

# Written so that this file does not match itself (and SELF keeps it out anyway).
RULES = [
    ("planning repository", re.compile(r"\bplanning[ -]?repo|\bplanungs-?repo", re.IGNORECASE)),
    ("planning document", re.compile(r"\b(?:Konzept|Spike)-[A-Za-z0-9-]+\.md\b")),
    ("named concept", re.compile(r"\b(?:concept|konzept)\s*[“„\"«]", re.IGNORECASE)),
    ("concept by name or label", re.compile(_UNQUOTED)),
    # The market comparisons live in the planning repository as well: “Mendix comparison”, “PowerApps-Vergleich”.
    (
        "comparison document",
        re.compile(
            r"\b(?:mendix|power ?apps|vibe[ -]coding)[ -](?:comparison|vergleich)\b", re.IGNORECASE
        ),
    ),
]


def internal_patterns(root: Path) -> list[str]:
    out: list[str] = []
    for line in (root / SCOPE).read_text(encoding="utf-8").splitlines():
        if line.strip() == END_OF_INTERNAL:
            break
        line = line.strip()
        if line and not line.startswith("#"):
            out.append(line)
    if not out:
        sys.exit(f"planning-refs: no internal patterns found in {SCOPE}")
    return out


def internal(rel: str, patterns: list[str]) -> bool:
    parts = rel.split("/")
    tails = ["/".join(parts[i:]) for i in range(len(parts))]
    return any(fnmatch.fnmatch(t, p) for p in patterns for t in tails)


def files(root: Path) -> list[str]:
    if (root / ".git").exists():
        out = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True, check=True)
        return [f for f in out.stdout.decode("utf-8").split("\0") if f]
    # An exported tree is no git repository: walk it instead.
    return sorted(
        p.relative_to(root).as_posix()
        for p in root.rglob("*")
        if p.is_file() and "node_modules" not in p.parts and ".git" not in p.parts
    )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=".")
    a = ap.parse_args()
    root = Path(a.root).resolve()
    patterns = internal_patterns(root)
    found: list[str] = []
    checked = 0
    for rel in files(root):
        if rel in SELF or internal(rel, patterns):
            continue
        path = root / rel
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
            continue  # binary or vanished
        checked += 1
        for no, line in enumerate(text.splitlines(), 1):
            for what, rx in RULES:
                if rx.search(line):
                    found.append(f"{rel}:{no}: {what}: {line.strip()[:140]}")
    for f in found:
        print(f"  ✗ {f}")
    print(f"planning-refs: {checked} published files, {len(found)} references to planning documents")
    if found:
        print("  Name the ADR instead, or state the reason in the comment itself.")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
