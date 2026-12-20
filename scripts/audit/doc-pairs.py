#!/usr/bin/env python3
"""Keeps the published documentation in two languages: every public X.md has a German X.de.md.

Layout: `X.md` is English (GitHub shows it first), `X.de.md` is German and the source. The first line
of `X.md` names its source and the fingerprint of the German text it was translated from; GitHub does
not render HTML comments, so readers do not see it. The next line is the language switch, and in the
German file the language switch is the very first line:

    X.md                                              X.de.md
    <!-- translated from X.de.md, sha256:3f2a9c1b7d0e -->   [English](X.md) · **Deutsch**
    **English** · [Deutsch](X.de.md)
                                                      # Titel
    # Title

Red (exit 1) when

- a public `X.md` has no `X.de.md` (new public documents come in pairs), or a `X.de.md` has no `X.md`,
- the fingerprint line is missing or names another file,
- the German text changed since the translation (fingerprint differs) — update the English text,
  then the fingerprint (`--stamp X.md`),
- the language switch is missing or wrong in either file,
- a relative link points to a file that does not exist, to a heading that does not exist in the
  linked document, or to the other language of a paired document: `X.md` links English documents,
  `X.de.md` links German ones (the language switch to the own counterpart is the exception).

Not covered: files matched by `doc-pairs-scope.txt` — internal documents that are never published
(they stay German and unpaired), single-language files and the generated help in
morfira-apps/docs/help with its own guard.

  Usage: doc-pairs.py [--root DIR]
         doc-pairs.py [--root DIR] --stamp X.md [Y.md …]   (writes the fingerprint line)
"""

from __future__ import annotations

import argparse
import fnmatch
import hashlib
import posixpath
import re
import subprocess
import sys
import unicodedata
from pathlib import Path
from urllib.parse import unquote

SCOPE_DEFAULT = "scripts/audit/doc-pairs-scope.txt"
HEADER = re.compile(r"^<!-- translated from (?P<src>\S+\.de\.md), sha256:(?P<hash>[0-9a-f]{12}) -->\s*$")
FENCE = re.compile(r"^\s*(```|~~~)")
INLINE_CODE = re.compile(r"(`+)(?:(?!\1).)+?\1")
# Inline links and images: [text](target) / ![alt](target "title"); reference definitions: [x]: target
LINK = re.compile(r"!?\[(?:[^\[\]]|\[[^\]]*\])*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
REF_DEF = re.compile(r"^\s{0,3}\[[^\]]+\]:\s*<?(\S+?)>?(?:\s+.*)?$")
HTML_ANCHOR = re.compile(r"<a\s+(?:id|name)=\"([^\"]+)\"")
SCHEME = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")


def fingerprint(text: str) -> str:
    norm = "\n".join(line.rstrip() for line in text.strip().splitlines())
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:12]


def switch_line(rel: str) -> str:
    """The language switch a document must carry, built from its own file name."""
    name = posixpath.basename(rel)
    if name.endswith(".de.md"):
        return f"[English]({name[:-6]}.md) · **Deutsch**"
    return f"**English** · [Deutsch]({name[:-3]}.de.md)"


def counterpart(rel: str) -> str:
    return rel[:-6] + ".md" if rel.endswith(".de.md") else rel[:-3] + ".de.md"


def patterns(path: Path) -> list[str]:
    if not path.exists():
        return []
    return [l.strip() for l in path.read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")]


def in_scope(rel: str, pats: list[str]) -> bool:
    """fnmatch semantics (`*` also crosses `/`); a pattern without a leading path matches at any depth."""
    return any(fnmatch.fnmatch(rel, p) or fnmatch.fnmatch("/" + rel, "*/" + p) for p in pats)


def prose_lines(text: str):
    """(line number, line) outside fenced code blocks, with inline code spans removed."""
    fenced = False
    for no, line in enumerate(text.split("\n"), 1):
        if FENCE.match(line):
            fenced = not fenced
            continue
        if not fenced:
            yield no, INLINE_CODE.sub("", line)


def links(text: str):
    for no, line in prose_lines(text):
        for m in LINK.finditer(line):
            yield no, m.group(1)
        m = REF_DEF.match(line)
        if m:
            yield no, m.group(1)


def slug(heading: str) -> str:
    """GitHub's heading anchor: lower case, punctuation dropped, spaces become hyphens."""
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", heading)  # [text](url) → text
    text = re.sub(r"<[^>]+>", "", text).replace("`", "").lower()
    kept = "".join(
        c for c in text if c in " -_" or unicodedata.category(c)[0] in "LNM"
    )
    return kept.replace(" ", "-")


def anchors(text: str) -> set[str]:
    found: set[str] = set()
    seen: dict[str, int] = {}
    fenced = False
    for line in text.split("\n"):
        if FENCE.match(line):
            fenced = not fenced
            continue
        if fenced:
            continue
        found.update(a.lower() for a in HTML_ANCHOR.findall(line))
        m = re.match(r"^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$", line)
        if m:
            base = slug(m.group(1))
            n = seen.get(base, 0)
            seen[base] = n + 1
            found.add(base if n == 0 else f"{base}-{n}")
    return found


def stamp(root: Path, files: list[str]) -> int:
    for f in files:
        if not f.endswith(".md") or f.endswith(".de.md"):
            print(f"  ✗ {f}: --stamp takes the English file X.md")
            return 1
        en = root / f
        de = root / counterpart(f)
        body = en.read_text(encoding="utf-8").split("\n")
        if body and HEADER.match(body[0]):
            body = body[1:]
        line = f"<!-- translated from {de.name}, sha256:{fingerprint(de.read_text(encoding='utf-8'))} -->"
        en.write_text("\n".join([line, *body]), encoding="utf-8")
        print(f"stamped {f}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--scope", default=None)
    ap.add_argument("--stamp", nargs="+", metavar="X.md")
    a = ap.parse_args()
    root = Path(a.root).resolve()
    if a.stamp:
        return stamp(root, a.stamp)

    if (root / ".git").exists():
        tracked = subprocess.run(
            ["git", "ls-files", "-z"], cwd=root, capture_output=True, check=True
        ).stdout.decode("utf-8").split("\0")
        tracked = [f for f in tracked if f]
    else:
        # An exported tree is no git repository: walk it instead.
        tracked = sorted(
            p.relative_to(root).as_posix()
            for p in root.rglob("*")
            if p.is_file() and "node_modules" not in p.parts
        )
    present = set(tracked)
    dirs = {"."}  # every directory with tracked files, for links like `](docs/)`
    for f in tracked:
        d = posixpath.dirname(f)
        while d and d not in dirs:
            dirs.add(d)
            d = posixpath.dirname(d)
    scope = patterns(Path(a.scope) if a.scope else root / SCOPE_DEFAULT)
    public = {f for f in tracked if f.endswith(".md") and not in_scope(f, scope)}

    errors: list[str] = []
    pairs = 0
    for rel in sorted(public):
        other = counterpart(rel)
        german = rel.endswith(".de.md")
        if other not in present:
            if german:
                errors.append(f"{rel}: German text without English {posixpath.basename(other)} — translate it, then --stamp")
            else:
                errors.append(f"{rel}: no German {posixpath.basename(other)} (public documents come in pairs; internal ones go into {SCOPE_DEFAULT})")
                continue  # an unpaired English file has no layout to check yet
        elif not german:
            pairs += 1
        text = (root / rel).read_text(encoding="utf-8")
        lines = text.split("\n")

        # Layout: fingerprint (English only), then the language switch.
        first = 0
        if not german and other in present:
            m = HEADER.match(lines[0])
            if not m or m.group("src") != posixpath.basename(other):
                errors.append(f"{rel}: first line must be <!-- translated from {posixpath.basename(other)}, sha256:… --> (--stamp {rel})")
            elif m.group("hash") != fingerprint((root / other).read_text(encoding="utf-8")):
                errors.append(f"{rel}: {posixpath.basename(other)} changed since the translation — update {rel}, then --stamp {rel}")
            first = 1 if m else 0
        want = switch_line(rel)
        if len(lines) <= first or lines[first].strip() != want:
            where = "second" if first else "first"
            errors.append(f"{rel}: {where} line must be the language switch “{want}”")

        # Links: existing target, existing heading, same language.
        for no, target in links(text):
            if target.startswith("#"):
                path, frag = rel, target[1:]
            elif SCHEME.match(target) or target.startswith("//"):
                continue
            else:
                raw, _, frag = target.partition("#")
                raw = unquote(raw.split("?", 1)[0])
                base = "" if raw.startswith("/") else posixpath.dirname(rel)
                path = posixpath.normpath(posixpath.join(base, raw.lstrip("/")))
            at = f"{rel}:{no}"
            paired = path.endswith(".md") and (path in public or counterpart(path) in public)
            if paired and path not in (rel, other) and german != path.endswith(".de.md"):
                lang = "German text links the English" if german else "English text links the German"
                errors.append(f"{at}: {lang} {target} — link {posixpath.basename(counterpart(path))}")
                continue
            if path not in present and path not in dirs:
                # The missing English half of a pair is reported once above, not at every link to it.
                if not (paired and not path.endswith(".de.md")):
                    errors.append(f"{at}: link to a missing file {target}")
                continue
            if frag and path.endswith(".md"):
                if unquote(frag).lower() not in anchors((root / path).read_text(encoding="utf-8")):
                    errors.append(f"{at}: link to a missing heading {target}")

    for e in errors:
        print(f"  ✗ {e}")
    print(f"doc-pairs: {len(public)} public documents, {pairs} pairs, {len(errors)} problems")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
