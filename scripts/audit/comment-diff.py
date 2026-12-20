#!/usr/bin/env python3
"""Proves that a change touched only comments: compares each changed file with a base ref.

For every file changed against <base>, the code without comments must be identical:
- TS/JS/TSX: token sequence of the parsed tree without JSDoc (TypeScript compiler, via
  comment-diff-ts.mjs; --ts-dir is a directory whose node_modules holds `typescript`, e.g. morfira-apps)
- Python: ast.dump with docstrings blanked (comments are not in the AST)
- YAML/TOML/JSON: parsed data structure
- SQL, shell, Dockerfile, Caddyfile, CSS: text with comments removed (lexer from
  comment-language.py) and whitespace collapsed; shell additionally `bash -n`
Directive comments (eslint, ts-expect-error, noqa, type: ignore, prettier, pg-tests, vite-ignore,
shellcheck, istanbul/c8, fmt) must stay byte-identical, because tools read them.

  Usage: comment-diff.py --repo DIR --base REF [--ts-dir DIR] [paths…]   (local tool for translating
  comments; needs python3 with PyYAML and node — not part of CI)
Exit 0 if every changed file is equal, 1 otherwise.
"""

from __future__ import annotations

import argparse
import ast
import importlib.util
import json
import re
import subprocess
import sys
import tomllib
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
DIRECTIVE = re.compile(
    r"eslint-|@ts-(expect-error|ignore|nocheck|check)|noqa|type:\s*ignore|prettier-ignore|pg-tests:|"
    r"@vite-ignore|shellcheck|istanbul|c8 ignore|fmt:|pragma|@jsx|biome-ignore|pyright:|mypy:|vitest-environment|"
    r"@vitest-environment|sourceMappingURL|#region|#endregion"
)


def load_lexers(repo: Path):
    spec = importlib.util.spec_from_file_location("cl", repo / "scripts/audit/comment-language.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class _TaggedLoader(yaml.SafeLoader):
    """SafeLoader that keeps unknown tags (Compose `!override`, `!reset`) as data instead of failing."""


def _tagged(loader: yaml.SafeLoader, tag: str, node: yaml.Node) -> object:
    if isinstance(node, yaml.ScalarNode):
        value: object = loader.construct_scalar(node)
    elif isinstance(node, yaml.SequenceNode):
        value = loader.construct_sequence(node, deep=True)
    else:
        value = loader.construct_mapping(node, deep=True)
    return {"__tag__": tag, "value": value}


_TaggedLoader.add_multi_constructor("!", _tagged)


def _map_strings(value: object, fn) -> object:  # noqa: ANN001
    if isinstance(value, dict):
        return {k: _map_strings(v, fn) for k, v in value.items()}
    if isinstance(value, list):
        return [_map_strings(v, fn) for v in value]
    return fn(value) if isinstance(value, str) else value


def _str_keys(value: object) -> object:
    """YAML 1.1 reads the GitHub Actions key `on` as True; JSON needs comparable string keys."""
    if isinstance(value, dict):
        return {str(k): _str_keys(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_str_keys(v) for v in value]
    return value


def strip_docstrings(tree: ast.AST) -> ast.AST:
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            b = node.body
            if b and isinstance(b[0], ast.Expr) and isinstance(b[0].value, ast.Constant) and isinstance(b[0].value.value, str):
                b[0].value.value = ""
    return tree


def strip_comments_text(src: str, lexer) -> str:
    """Remove the comment texts the lexer found, then collapse whitespace and comment markers."""
    found = lexer(src)
    lines = src.split("\n")
    for no, texts in found.items():
        line = lines[no - 1] if no - 1 < len(lines) else ""
        for t in texts:
            t = t.lstrip("\x00")
            if t and t in line:
                line = line.replace(t, "", 1)
        lines[no - 1] = line
    s = "\n".join(lines)
    s = re.sub(r"/\*[\s*]*\*/|--[ \t]*$|#[ \t]*$|//[ \t]*$", "", s, flags=re.M)
    return re.sub(r"\s+", " ", s).strip()


# Where the free-text reason of a directive starts: ` — `, ` -- `, ` - `, or two spaces and `(`/`#`.
_REASON = re.compile(r"\s+(?:—|--|-)\s|\s{2,}[#(]")


def directives(src: str) -> list[str]:
    """Directive comments as tools read them: everything up to the free-text reason.

    `# noqa: BLE001 — <reason>` keeps `noqa: BLE001`; the reason may be translated, the rule may not.
    """
    out = []
    for line in src.split("\n"):
        m = DIRECTIVE.search(line)
        if m:
            out.append(line[: m.start()].strip() + "|" + _REASON.split(line[m.start():], maxsplit=1)[0].rstrip())
    return out


def normalize(path: str, src: str, cl, ts_dir: Path | None) -> str:
    suf = Path(path).suffix
    name = Path(path).name
    if suf in {".ts", ".tsx", ".js", ".mjs", ".cjs", ".jsx"}:
        if not ts_dir:
            raise RuntimeError("TS file but no --ts-dir")
        r = subprocess.run(
            ["node", str(HERE / "comment-diff-ts.mjs"), str(ts_dir), path], input=src, capture_output=True, text=True
        )
        if r.returncode:
            raise RuntimeError(r.stderr.strip() or "comment-diff-ts.mjs failed")
        return r.stdout
    if suf == ".py":
        return ast.dump(strip_docstrings(ast.parse(src)), include_attributes=False)
    if suf in {".yml", ".yaml"}:
        try:
            data = _str_keys(list(yaml.load_all(src, Loader=_TaggedLoader)))
        except yaml.YAMLError:  # not valid YAML (some use-case notes): compare as text without comments
            return strip_comments_text(src, cl.comments_hash)
        # Multi-line strings are embedded scripts (`run: |`): their `#` comments are comments too.
        data = _map_strings(data, lambda v: strip_comments_text(v, cl.comments_hash) if "\n" in v else v)
        return json.dumps(data, sort_keys=True, default=str)
    if suf == ".toml":
        return json.dumps(tomllib.loads(src), sort_keys=True, default=str)
    if suf == ".json":
        return json.dumps(json.loads(src), sort_keys=True)
    if suf == ".sql":
        return strip_comments_text(src, cl.comments_sql)
    if suf == ".css":
        return strip_comments_text(src, lambda s: cl.comments_c_like(s, css=True))
    if suf == ".sh" or name in {"Dockerfile", "Caddyfile", ".gitignore", ".dockerignore"} or name.startswith(".env") or suf == ".conf":
        return strip_comments_text(src.replace("\r\n", "\n"), cl.comments_hash)
    raise RuntimeError(f"unsupported file type: {path}")


def git(repo: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=repo, capture_output=True, text=True, check=True).stdout


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=".")
    ap.add_argument("--base", required=True)
    ap.add_argument("--ts-dir", default=None)
    ap.add_argument("paths", nargs="*")
    a = ap.parse_args()
    repo = Path(a.repo).resolve()
    ts_dir = Path(a.ts_dir).resolve() if a.ts_dir else None
    cl = load_lexers(repo)
    changed = [p for p in git(repo, "diff", "--name-only", a.base, "--", *a.paths).split("\n") if p]
    bad = 0
    for p in changed:
        try:
            old = git(repo, "show", f"{a.base}:{p}")
        except subprocess.CalledProcessError:
            print(f"✗ NEW      {p} (no base version — not a translation)")
            bad += 1
            continue
        new = (repo / p).read_text(encoding="utf-8")
        try:
            same = normalize(p, old, cl, ts_dir) == normalize(p, new, cl, ts_dir)
        except Exception as exc:  # noqa: BLE001
            print(f"✗ ERROR    {p}: {exc}")
            bad += 1
            continue
        if p.endswith(".sh") and subprocess.run(["bash", "-n", str(repo / p)]).returncode:
            same = False
        dir_same = directives(old) == directives(new)
        if same and dir_same:
            print(f"✓ equal    {p}")
        else:
            why = "code" if not same else "directive comment"
            print(f"✗ CHANGED  {p} ({why} differs)")
            bad += 1
    print(f"comment-diff: {len(changed) - bad}/{len(changed)} files equal")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
