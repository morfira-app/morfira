#!/usr/bin/env python3
"""Ratchet for the language of code comments: the number of German comment lines may only fall.

Morfira's code comments are being translated to English.
Until that is done, this guard freezes the current state per file in `comment-language-baseline.json`
and turns red (exit 1) when

- a file has more German comment lines than its baseline entry (a new file starts at 0), or
- a file has fewer German comment lines than its baseline entry. A stale entry would let the next
  German comment in that file through unnoticed, so the baseline has to follow every improvement.

Baseline entries for files that do not exist in the checked tree are ignored, not stale: the
published tree leaves out some files (e.g. `erklaervideos/`), and the baseline serves both.

How a line is classified: comments are extracted with a small lexer per file type (strings, template
literals and regex literals are skipped, so `"https://…"` or a German UI string is not a comment).
Text in quotes („…“, "…", `…`) is removed first — an English comment may quote a German term. A
block of consecutive comment lines counts as German when it has more German than English markers
(umlauts, ß, frequent function words); then each of its lines with text counts. The heuristic is deliberately simple; it only has to be the same on both sides of
the comparison.

  Usage: comment-language.py [--root DIR] [--baseline FILE] [--update] [--top N]

`--update` rewrites the baseline from the current tree (run it after translating comments).
`--top N` additionally lists the N files with the most German comment lines.
"""

from __future__ import annotations

import argparse
import ast
import io
import json
import re
import subprocess
import sys
import tokenize
from pathlib import Path

BASELINE_DEFAULT = "scripts/audit/comment-language-baseline.json"

# Areas for the summary; the longest matching prefix wins, everything else is "(root)".
AREAS = [
    "morfira-apps/apps/backend",
    "morfira-apps/apps/frontend",
    "morfira-apps/packages",
    "morfira-apps/db",
    "morfira-apps",
    "morfira-core/backend",
    "morfira-core/frontend",
    "morfira-core",
    "morfira-solver",
    "morfira-einvoice-validator",
    "scripts",
    "validation",
    "erklaervideos",
    "shared",
]

C_LIKE = {".ts", ".tsx", ".js", ".mjs", ".cjs", ".css"}
HASH = {".sh", ".yml", ".yaml", ".toml", ".conf"}
HASH_NAMES = {"Dockerfile", "Caddyfile", ".gitignore", ".dockerignore"}
SQL = {".sql"}
PYTHON = {".py"}

DE_WORDS = set(
    """der die das den dem des und nicht ist sind wird werden wurde wurden ein eine einen einem einer
    eines mit für auf sonst weil kein keine keinen keiner wenn nur auch noch schon bei aus nach vor
    über unter zum zur im am vom wie wer wo hier dann damit dass oder aber kann muss soll darf sich
    sie wir ihr diese dieser dieses diesen jede jeder jedes alle immer nie bis seit statt ohne gegen
    durch zu als hat haben gibt gilt steht liegt geht fehlt ob denn weder sondern sowie bzw nämlich
    trotzdem deshalb daher erst beim bleibt kommt""".split()
)
EN_WORDS = set(
    """the a an and is are be not with for when this that only from to of on it if then else by or
    which should must was were has have does do can cannot into we you returns return used use uses
    its no any each all been being but so than there these those they what where who why how""".split()
)
UMLAUT = re.compile(r"[äöüÄÖÜß]")
WORD = re.compile(r"[A-Za-zÄÖÜäöüß]+")
QUOTED = re.compile(r"„[^“”]*[“”]|“[^”]*”|\"[^\"]*\"|`[^`]*`|«[^»]*»|»[^«]*«")


# snake_case names (`ausgestellt_am`) and finding IDs (`Ä6`) are no German prose
IDENTIFIER = re.compile(r"\b\w+_\w+\b|\b[ÄÖÜ]\d+\b")


def is_german(text: str) -> bool:
    text = IDENTIFIER.sub(" ", QUOTED.sub(" ", text))
    de = en = 0
    for w in WORD.findall(text):
        lw = w.lower()
        if UMLAUT.search(w) or lw in DE_WORDS:
            de += 1
        elif lw in EN_WORDS:
            en += 1
    return de > en


# --- lexers: each returns {line number: [comment text, …]} -------------------------------------
# A comment that follows code on the same line ("trailing") is marked with a leading TRAILING
# character; it forms a block of its own instead of joining the comment lines around it.

TRAILING = "\x00"


def _add(out: dict[int, list[str]], line: int, text: str, trailing: bool = False) -> None:
    out.setdefault(line, []).append(TRAILING + text if trailing else text)


def _code_before(src: str, i: int) -> bool:
    return bool(src[src.rfind("\n", 0, i) + 1 : i].strip())


REGEX_PREV = set("(,=:[!&|?{};+-*%<>~^") | {""}
REGEX_KEYWORDS = {"return", "typeof", "case", "do", "else", "in", "of", "void", "yield", "await"}


def comments_c_like(src: str, css: bool = False) -> dict[int, list[str]]:
    """Line and block comments of JS/TS (and CSS), skipping strings, templates and regex literals."""
    out: dict[int, list[str]] = {}
    i, n, line = 0, len(src), 1
    prev = ""  # last significant character (or keyword) before the current position
    brace_stack: list[str] = []  # "t" = `${` inside a template literal, "b" = ordinary brace
    while i < n:
        c = src[i]
        if c == "\n":
            line += 1
            i += 1
            continue
        if c in " \t\r":
            i += 1
            continue
        nxt = src[i + 1] if i + 1 < n else ""
        if c == "/" and nxt == "/" and not css:
            j = src.find("\n", i)
            j = n if j == -1 else j
            _add(out, line, src[i + 2 : j], _code_before(src, i))
            i = j
            continue
        if c == "/" and nxt == "*":
            j = src.find("*/", i + 2)
            j = n if j == -1 else j
            for k, part in enumerate(src[i + 2 : j].split("\n")):
                _add(out, line + k, part.lstrip(" *"))
            line += src.count("\n", i, j)
            i = j + 2
            continue
        if c in "\"'":
            i += 1
            while i < n and src[i] != c and src[i] != "\n":
                i += 2 if src[i] == "\\" else 1
            if i < n and src[i] == c:  # an unterminated quote (JSX text) ends at the newline
                i += 1
            prev = "x"
            continue
        if c == "`" and not css:
            start = i
            i = _skip_template(src, i + 1, brace_stack)
            line += src.count("\n", start, i)
            prev = "x"
            continue
        if c == "}" and brace_stack:
            kind = brace_stack.pop()
            if kind == "t":  # back inside the template literal
                start = i
                i = _skip_template(src, i + 1, brace_stack)
                line += src.count("\n", start, i)
                prev = "x"
                continue
            i += 1
            prev = "}"
            continue
        if c == "{":
            brace_stack.append("b")
            i += 1
            prev = "{"
            continue
        if c == "/" and not css and (prev in REGEX_PREV or prev in REGEX_KEYWORDS):
            i += 1
            in_class = False
            while i < n and src[i] != "\n":
                ch = src[i]
                if ch == "\\":
                    i += 2
                    continue
                if ch == "[":
                    in_class = True
                elif ch == "]":
                    in_class = False
                elif ch == "/" and not in_class:
                    break
                i += 1
            if i < n and src[i] == "/":
                i += 1
            prev = "x"
            continue
        if c.isalnum() or c in "_$":
            j = i
            while j < n and (src[j].isalnum() or src[j] in "_$"):
                j += 1
            word = src[i:j]
            prev = word if word in REGEX_KEYWORDS else "x"
            i = j
            continue
        prev = c if c not in ")]" else "x"
        i += 1
    return out


def _skip_template(src: str, i: int, brace_stack: list[str]) -> int:
    """Advance past a template literal body; stop after the closing backtick or at `${`."""
    n = len(src)
    while i < n:
        ch = src[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "`":
            return i + 1
        if ch == "$" and i + 1 < n and src[i + 1] == "{":
            brace_stack.append("t")
            return i + 2
        i += 1
    return n


def comments_hash(src: str) -> dict[int, list[str]]:
    """`#` comments of shell, YAML, TOML and friends: whole lines and trailing ` # …` outside quotes."""
    out: dict[int, list[str]] = {}
    for no, raw in enumerate(src.split("\n"), 1):
        s = raw.lstrip()
        if s.startswith("#!") and no == 1:
            continue
        if s.startswith("#"):
            _add(out, no, s[1:])
            continue
        quote = ""
        for k, ch in enumerate(raw):
            if quote:
                if ch == quote:
                    quote = ""
            elif ch in "\"'":
                quote = ch
            elif ch == "#" and k > 0 and raw[k - 1] in " \t":
                _add(out, no, raw[k + 1 :], trailing=True)
                break
    return out


def comments_sql(src: str) -> dict[int, list[str]]:
    out: dict[int, list[str]] = {}
    i, n, line = 0, len(src), 1
    while i < n:
        c = src[i]
        if c == "\n":
            line += 1
            i += 1
        elif c == "-" and src.startswith("--", i):
            j = src.find("\n", i)
            j = n if j == -1 else j
            _add(out, line, src[i + 2 : j], _code_before(src, i))
            i = j
        elif c == "/" and src.startswith("/*", i):
            j = src.find("*/", i + 2)
            j = n if j == -1 else j
            for k, part in enumerate(src[i + 2 : j].split("\n")):
                _add(out, line + k, part.lstrip(" *"))
            line += src.count("\n", i, j)
            i = j + 2
        elif c == "'":
            i += 1
            while i < n:
                if src[i] == "'" and src.startswith("''", i):
                    i += 2
                    continue
                if src[i] == "'":
                    break
                if src[i] == "\n":
                    line += 1
                i += 1
            i += 1
        else:
            i += 1
    return out


def comments_python(src: str) -> dict[int, list[str]]:
    """`#` comments via tokenize, docstrings of modules, classes and functions via ast."""
    out: dict[int, list[str]] = {}
    try:
        for tok in tokenize.generate_tokens(io.StringIO(src).readline):
            if tok.type == tokenize.COMMENT:
                _add(out, tok.start[0], tok.string[1:], bool(tok.line[: tok.start[1]].strip()))
        tree = ast.parse(src)
    except (SyntaxError, tokenize.TokenError, ValueError):
        return comments_hash(src)
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            body = node.body
            if (
                body
                and isinstance(body[0], ast.Expr)
                and isinstance(body[0].value, ast.Constant)
                and isinstance(body[0].value.value, str)
            ):
                start = body[0].lineno
                for k, part in enumerate(body[0].value.value.split("\n")):
                    _add(out, start + k, part)
    return out


def comment_lines(path: Path) -> dict[int, list[str]] | None:
    suffix = path.suffix
    name = path.name
    if suffix in C_LIKE:
        lexer = lambda s: comments_c_like(s, css=suffix == ".css")  # noqa: E731
    elif suffix in PYTHON:
        lexer = comments_python
    elif suffix in SQL:
        lexer = comments_sql
    elif suffix in HASH or name in HASH_NAMES or name.startswith(".env"):
        lexer = comments_hash
    else:
        return None
    try:
        src = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return None
    return lexer(src)


def german_count(path: Path) -> int:
    """German comment lines of a file, decided per block of consecutive comment lines.

    Deciding per block, not per line, catches the short continuation lines of a German paragraph
    that carry no marker of their own ("zweimal in Folge scheiterte derselbe Auftrag genau daran.").
    """
    found = comment_lines(path)
    if not found:
        return 0
    total = 0
    block: list[str] = []
    last = -2

    def flush() -> int:
        return sum(1 for t in block if WORD.search(t)) if is_german(" ".join(block)) else 0

    for no in sorted(found):
        texts = found[no]
        trailing = all(t.startswith(TRAILING) for t in texts)
        text = " ".join(t.lstrip(TRAILING) for t in texts)
        if trailing:
            total += 1 if WORD.search(text) and is_german(text) else 0
            continue
        if no != last + 1 and block:
            total += flush()
            block = []
        block.append(text)
        last = no
    if block:
        total += flush()
    return total


def area_of(rel: str) -> str:
    best = ""
    for a in AREAS:
        if (rel == a or rel.startswith(a + "/")) and len(a) > len(best):
            best = a
    return best or "(root)"


def tracked_files(root: Path) -> list[str]:
    res = subprocess.run(
        ["git", "ls-files", "-z"], cwd=root, capture_output=True, check=True
    )
    return [p for p in res.stdout.decode("utf-8").split("\0") if p]


def scan(root: Path) -> dict[str, int]:
    counts: dict[str, int] = {}
    for rel in tracked_files(root):
        p = root / rel
        if not p.is_file():
            continue
        k = german_count(p)
        if k:
            counts[rel] = k
    return counts


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--root", default=".")
    ap.add_argument("--baseline", default=None)
    ap.add_argument("--update", action="store_true")
    ap.add_argument("--top", type=int, default=0)
    args = ap.parse_args()

    root = Path(args.root).resolve()
    baseline_path = Path(args.baseline) if args.baseline else root / BASELINE_DEFAULT
    counts = scan(root)

    per_area: dict[str, int] = {}
    for rel, k in counts.items():
        per_area[area_of(rel)] = per_area.get(area_of(rel), 0) + k
    total = sum(counts.values())

    print("== German comment lines per area ==")
    for a in sorted(per_area, key=lambda x: -per_area[x]):
        print(f"  {per_area[a]:>7}  {a}")
    print(f"  {total:>7}  total in {len(counts)} files")
    if args.top:
        print(f"== Top {args.top} files ==")
        for rel in sorted(counts, key=lambda x: -counts[x])[: args.top]:
            print(f"  {counts[rel]:>5}  {rel}")

    if args.update:
        data = {"_comment": "Generated by scripts/audit/comment-language.py --update. Do not edit by hand."}
        data.update(dict(sorted(counts.items())))
        baseline_path.write_text(json.dumps(data, indent=0, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"baseline written: {baseline_path} ({len(counts)} files, {total} lines)")
        return 0

    try:
        baseline = json.loads(baseline_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"✗ baseline unreadable: {baseline_path}: {exc}")
        return 1
    baseline.pop("_comment", None)

    more, fewer = [], []
    for rel in sorted(set(counts) | set(baseline)):
        now, base = counts.get(rel, 0), int(baseline.get(rel, 0))
        if now > base:
            more.append((rel, base, now))
        elif now < base and (root / rel).is_file():
            fewer.append((rel, base, now))

    if more:
        print("✗ new German comment lines — write comments in English:")
        for rel, base, now in more:
            print(f"    {rel}: {base} → {now}")
    if fewer:
        print("✗ baseline is stale (fewer German comment lines than recorded) — lock in the improvement:")
        for rel, base, now in fewer[:50]:
            print(f"    {rel}: {base} → {now}")
        if len(fewer) > 50:
            print(f"    … and {len(fewer) - 50} more")
        print("  run: python3 scripts/audit/comment-language.py --update")
    if more or fewer:
        print("comment-language: 0/1")
        return 1
    print("  ✓ no file has more German comment lines than its baseline")
    print("comment-language: 1/1")
    return 0


if __name__ == "__main__":
    sys.exit(main())
