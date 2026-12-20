"""Import profiles: bring foreign exports into the vault form before the import reads them
(Core ADR-082).

The import (ADR-075, ADR-077) understands a
vault: folders with ``.md`` files, links as ``[[Title]]`` or Markdown link, properties in the
YAML header. Other tools export almost like that — but only almost. A profile aligns exactly these
differences, **in one place per source**, and afterwards the same import runs as for Obsidian.

A profile works on the unpacked working directory of a user import (ADR-077), never on
a foreign folder: It renames, rewrites and deletes what is not taken over. Every such
change is named (``notices``) — the preview shows them before anything is created.

**Notion** (Markdown export): File and folder names carry a 32-character ID
(``Projekt 1a2b….md``), links point to these names (``[Text](Projekt%201a2b….md)``), databases
come as CSV next to a folder with one page per row; the pages repeat the columns as
lines ``Status: offen`` under the title. The profile takes the IDs out of the names, carries the
links along and turns the columns of a database into properties in the YAML header of their pages.

**Logseq** (graph folder): pages in ``pages/``, daily pages in ``journals/2026_11_22.md``,
namespaces as ``a___b.md``, properties as lines ``key:: value``, content as an outline
of bullet points, configuration and backup copies in ``logseq/``. The profile puts pages at
the root, daily pages to ``Journal/2026-11-22.md``, namespaces into folders, turns the
page properties into a YAML header and heading bullets into headings. Block references
``((uuid))`` cannot be translated — they stay as they are and are counted.
"""

import csv
import dataclasses
import functools
import io
import pathlib
import posixpath
import re
import shutil
import urllib.parse
from typing import Any

import yaml

#: Selectable profiles; ``auto`` detects the source from the content.
PROFILES = ("auto", "obsidian", "notion", "logseq", "joplin", "evernote")


@dataclasses.dataclass
class Normalized:
    """What a profile did: which one it was and what it changed or left out."""

    profile: str
    notices: list[str] = dataclasses.field(default_factory=list)


def _files(base: pathlib.Path) -> list[pathlib.PurePosixPath]:
    return sorted(
        pathlib.PurePosixPath(p.relative_to(base).as_posix())
        for p in base.rglob("*")
        if p.is_file() and not p.is_symlink()
    )


# --- Detection -----------------------------------------------------------------------------------

_NOTION_ID = re.compile(r"^(.*?) ([0-9a-f]{32})$")


def detect(base: pathlib.Path) -> str:
    """Which tool wrote the folder — from the content, not from the name of the archive.

    Logseq: the folder ``logseq/`` or ``pages/`` next to ``journals/``. Notion: at least half of
    the Markdown files carry the 32-character ID in the name. Otherwise: a vault."""
    if any(base.rglob("*.enex")):
        return "evernote"
    if (base / "logseq").is_dir() or ((base / "pages").is_dir() and (base / "journals").is_dir()):
        return "logseq"
    if any(
        _joplin_item(p.read_text(encoding="utf-8", errors="replace"))
        for p in base.glob("*.md")
        if _JOPLIN_FILE.match(p.name)
    ):
        return "joplin"
    md = [p for p in _files(base) if p.suffix.lower() == ".md"]
    if md and sum(1 for p in md if _NOTION_ID.match(p.stem)) * 2 >= len(md):
        return "notion"
    return "obsidian"


def normalize(base: pathlib.Path, profile: str = "auto") -> Normalized:
    """Bring the unpacked folder into the vault form — in place."""
    chosen = detect(base) if profile == "auto" else profile
    result = Normalized(chosen)
    if chosen == "notion":
        _notion(base, result.notices)
    elif chosen == "logseq":
        _logseq(base, result.notices)
    elif chosen == "joplin":
        _joplin(base, result.notices)
    elif chosen == "evernote":
        _evernote(base, result.notices)
    return result


# --- Shared --------------------------------------------------------------------------------------

#: ``[Text](target)`` and ``![Text](target)`` — the target without parentheses and line break.
_MD_LINK = re.compile(r"(!?\[[^\]\n]*\]\()([^)\n]+)(\))")
_REMOTE = re.compile(r"^(?:[a-z][a-z0-9+.\-]*:|//|#)", re.I)


def _frontmatter(meta: dict[str, Any]) -> str:
    if not meta:
        return ""
    dumped = yaml.safe_dump(meta, allow_unicode=True, sort_keys=False, default_flow_style=None)
    return f"---\n{dumped}---\n"


def _rename_all(base: pathlib.Path, mapping: dict[str, str]) -> None:
    """Move files to their new paths; empty old folders are dropped."""
    for old, new in sorted(mapping.items()):
        if old == new:
            continue
        target = base / new
        target.parent.mkdir(parents=True, exist_ok=True)
        (base / old).rename(target)
    for folder in sorted((p for p in base.rglob("*") if p.is_dir()), key=lambda p: -len(p.parts)):
        if not any(folder.iterdir()):
            folder.rmdir()


def _rewrite_links(text: str, old_file: str, mapping: dict[str, str]) -> str:
    """Carry the Markdown links of a file over to the new paths (relative, percent-encoded)."""
    old_dir = posixpath.dirname(old_file)
    new_dir = posixpath.dirname(mapping.get(old_file, old_file))

    def replace(match: re.Match[str]) -> str:
        raw = match.group(2).strip()
        if _REMOTE.match(raw):
            return match.group(0)
        target = raw[1:-1] if raw.startswith("<") and raw.endswith(">") else raw.split(" ", 1)[0]
        path, hash_sign, anchor = urllib.parse.unquote(target).partition("#")
        resolved = posixpath.normpath(posixpath.join(old_dir, path))
        new = mapping.get(resolved)
        if new is None:
            return match.group(0)
        relative = posixpath.relpath(new, new_dir or ".")
        quoted = urllib.parse.quote(relative, safe="/")
        return f"{match.group(1)}{quoted}{hash_sign}{anchor}{match.group(3)}"

    return _MD_LINK.sub(replace, text)


# --- Notion --------------------------------------------------------------------------------------


def _strip_id(name: str) -> tuple[str, str | None]:
    """``Projekt 1a2b….md`` → (``Projekt.md``, ID); without an ID unchanged."""
    stem, dot, ext = name.rpartition(".") if "." in name else (name, "", "")
    for suffix in ("_all",):  # database export “…_all.csv”
        if stem.endswith(suffix) and _NOTION_ID.match(stem[: -len(suffix)]):
            stem = stem[: -len(suffix)]
    match = _NOTION_ID.match(stem)
    if not match:
        return name, None
    return f"{match.group(1)}{dot}{ext}", match.group(2)


def _notion_mapping(files: list[pathlib.PurePosixPath]) -> dict[str, str]:
    """Old → new path per file, segment by segment without ID. Of two pages of the same
    name in the same folder, the first by path keeps it; the other keeps four characters of its
    ID — otherwise one would overwrite the other."""
    mapping: dict[str, str] = {}
    taken: set[str] = set()
    for path in files:
        parts: list[str] = []
        for segment in path.parts:
            clean, ident = _strip_id(segment)
            candidate = "/".join([*parts, clean])
            if ident and candidate.lower() in taken and segment == path.parts[-1]:
                stem, dot, ext = clean.rpartition(".") if "." in clean else (clean, "", "")
                clean = f"{stem} {ident[:4]}{dot}{ext}"
            parts.append(clean)
        new = "/".join(parts)
        taken.add(new.lower())
        mapping[path.as_posix()] = new
    return mapping


def _notion_database(csv_text: str, pages: dict[str, str], texts: dict[str, str]) -> int:
    """Write the columns of a Notion database as properties into the pages of its rows.

    ``pages``: title → old path of the page in the folder of the database. The lines ``Column:
    Value``
    under the title of the page drop out — they are in the header now."""
    reader = csv.reader(io.StringIO(csv_text))
    rows = list(reader)
    if len(rows) < 2:
        return 0
    header = [h.strip() for h in rows[0]]
    done = 0
    for row in rows[1:]:
        if not row or not row[0].strip():
            continue
        page = pages.get(row[0].strip())
        if page is None or page not in texts:
            continue
        meta: dict[str, Any] = {}
        for key, value in zip(header[1:], row[1:], strict=False):
            value = value.strip()
            if not key or not value:
                continue
            if key.casefold() in ("tags", "tag", "schlagworte"):
                meta["tags"] = [t.strip() for t in value.split(",") if t.strip()]
            else:
                meta[key] = value
        texts[page] = _frontmatter(meta) + _drop_property_lines(texts[page], header[1:])
        done += 1
    return done


def _drop_property_lines(text: str, columns: list[str]) -> str:
    """After the first heading, remove the lines ``Column: Value`` of a database page —
    only those whose column exists in the database; the first other paragraph ends the block."""
    lines = text.split("\n")
    names = {c.casefold() for c in columns if c}
    start = next((i + 1 for i, line in enumerate(lines) if line.startswith("# ")), 0)
    first = start
    while first < len(lines) and not lines[first].strip():
        first += 1
    end = first
    while (
        end < len(lines)
        and ":" in lines[end]
        and lines[end].split(":", 1)[0].strip().casefold() in names
    ):
        end += 1
    if end == first:
        return text
    while end < len(lines) and not lines[end].strip():
        end += 1
    return "\n".join([*lines[:start], "", *lines[end:]])


def _notion(base: pathlib.Path, notices: list[str]) -> None:
    files = _files(base)
    mapping = _notion_mapping(files)
    texts = {
        p.as_posix(): (base / p).read_text(encoding="utf-8", errors="replace")
        for p in files
        if p.suffix.lower() == ".md"
    }

    # Databases: “X <id>.csv” (or “X <id>_all.csv”) next to the folder “X <id>/”.
    csvs: dict[str, pathlib.PurePosixPath] = {}
    for p in files:
        if p.suffix.lower() == ".csv":
            stem = p.stem[:-4] if p.stem.endswith("_all") else p.stem
            if _NOTION_ID.match(stem):
                key = (p.parent / stem).as_posix()
                if key not in csvs or p.stem.endswith("_all"):
                    csvs[key] = p
    for folder, csv_path in sorted(csvs.items()):
        # Same titles: the first by path — the same rule as when renaming.
        pages: dict[str, str] = {}
        for old in sorted(texts):
            if posixpath.dirname(old) == folder:
                pages.setdefault(_strip_id(pathlib.PurePosixPath(old).name)[0][:-3], old)
        count = _notion_database(
            (base / csv_path).read_text(encoding="utf-8-sig", errors="replace"), pages, texts
        )
        name = _strip_id(pathlib.PurePosixPath(folder).name)[0]
        notices.append(
            f"Notion-Datenbank „{name}“: {count} Einträge mit ihren Spalten als Eigenschaften"
        )
    for p in files:
        if p.suffix.lower() == ".csv" and _NOTION_ID.match(
            p.stem[:-4] if p.stem.endswith("_all") else p.stem
        ):
            (base / p).unlink()
            mapping.pop(p.as_posix(), None)

    for old, text in texts.items():
        (base / old).write_text(_rewrite_links(text, old, mapping), encoding="utf-8")
    renamed = sum(1 for old, new in mapping.items() if old != new)
    _rename_all(base, mapping)
    if renamed:
        notices.append(
            f"Notion: {renamed} Datei- und Ordnernamen ohne Notion-Kennung, Links mitgezogen"
        )


# --- Logseq --------------------------------------------------------------------------------------

_PROPERTY = re.compile(r"^([A-Za-z][\w-]*):: ?(.*)$")
_BLOCK_ID = re.compile(r"^\s*(?:- )?id:: [0-9a-f-]{36}\s*$", re.M)
_BLOCK_REF = re.compile(r"\(\([0-9a-f-]{36}\)\)")
_EMBED_PAGE = re.compile(r"\{\{embed \[\[([^\]]+)\]\]\}\}")
_HEADING_BULLET = re.compile(r"^- (#{1,6} )", re.M)
_JOURNAL_FILE = re.compile(r"^(\d{4})_(\d{2})_(\d{2})$")
_JOURNAL_LINK = re.compile(
    r"\[\[(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})(?:st|nd|rd|th), (\d{4})\]\]"
)
_MONTHS = {
    m: i
    for i, m in enumerate(
        ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
        start=1,
    )
}
_LINK_VALUE = re.compile(r"\[\[([^\]]+)\]\]|#\[\[([^\]]+)\]\]|#(\S+)")


def _values(raw: str) -> list[str]:
    """``[[a]], [[b c]], d`` → ``["a", "b c", "d"]``."""
    found = [next(g for g in m.groups() if g) for m in _LINK_VALUE.finditer(raw)]
    rest = _LINK_VALUE.sub("", raw)
    found += [v.strip() for v in rest.split(",") if v.strip()]
    return list(dict.fromkeys(found))


def _logseq_page(text: str) -> tuple[str, dict[str, int]]:
    """A Logseq page: page properties → header, heading bullets → headings, block
    IDs drop out, embeds become links, daily links ISO dates."""
    lines = text.split("\n")
    meta: dict[str, Any] = {}
    i = 0
    while i < len(lines) and (match := _PROPERTY.match(lines[i].strip())):
        key, value = match.group(1).lower(), match.group(2).strip()
        if key == "title":
            # A namespace title (“Projekte/Alpha”) exists as a folder; links name it
            # with path, the title is the last part — otherwise `[[Projekte/Alpha]]` would never
            # find it.
            meta["title"] = value.rsplit("/", 1)[-1].strip()
        elif key in ("alias", "aliases"):
            meta["aliases"] = _values(value)
        elif key == "tags":
            meta["tags"] = _values(value)
        elif value:
            meta[key] = value
        i += 1
    body = "\n".join(lines[i:]).lstrip("\n")
    body = _BLOCK_ID.sub("", body)
    body = re.sub(r"\n{3,}", "\n\n", body)
    body = _EMBED_PAGE.sub(r"[[\1]]", body)
    body = _HEADING_BULLET.sub(r"\1", body)
    body = _JOURNAL_LINK.sub(
        lambda m: f"[[{m.group(3)}-{_MONTHS[m.group(1)]:02d}-{int(m.group(2)):02d}]]", body
    )
    stats = {"block_refs": len(_BLOCK_REF.findall(body))}
    return _frontmatter(meta) + body, stats


def _logseq_path(path: pathlib.PurePosixPath) -> str | None:
    """Where a file of the graph lands in the vault — ``None`` for what is not taken over."""
    parts = path.parts
    if not parts or parts[0] == "logseq":
        return None
    if parts[0] in ("pages", "journals") and len(parts) >= 2 and path.suffix.lower() == ".md":
        stem = urllib.parse.unquote(path.stem)
        if parts[0] == "journals":
            match = _JOURNAL_FILE.match(stem)
            name = f"{match.group(1)}-{match.group(2)}-{match.group(3)}" if match else stem
            return f"Journal/{name}.md"
        segments = [s for s in stem.replace("___", "/").split("/") if s.strip()]
        return "/".join(segments) + ".md"
    return path.as_posix()


def _logseq(base: pathlib.Path, notices: list[str]) -> None:
    files = _files(base)
    mapping: dict[str, str] = {}
    dropped = 0
    for path in files:
        new = _logseq_path(path)
        if new is None:
            dropped += 1
            continue
        mapping[path.as_posix()] = new
    refs = pages = 0
    for old in list(mapping):
        if not old.lower().endswith(".md"):
            continue
        text, stats = _logseq_page((base / old).read_text(encoding="utf-8", errors="replace"))
        (base / old).write_text(_rewrite_links(text, old, mapping), encoding="utf-8")
        refs += stats["block_refs"]
        pages += 1
    if (base / "logseq").is_dir():
        shutil.rmtree(base / "logseq")
    _rename_all(base, mapping)
    notices.append(
        f"Logseq: {pages} Seiten übernommen — Seiteneigenschaften als Kopf, Tagesseiten nach "
        "„Journal/“, Namensräume als Ordner"
    )
    if dropped:
        notices.append(
            f"Logseq: {dropped} Dateien aus „logseq/“ (Einstellungen, Sicherungskopien) ausgelassen"
        )
    if refs:
        notices.append(
            f"Logseq: {refs} Block-Verweise ((…)) bleiben als Text stehen — sie zeigen auf "
            "einzelne Punkte, die es hier nicht als eigene Ziele gibt"
        )


# --- Joplin --------------------------------------------------------------------------------------
#
# A JEX is a tar of single objects: one ``<id>.md`` per object — title, blank line, text, then a
# block ``key: value`` that begins with ``id: <32 hex>``. ``type_`` says what it is: 1 note,
# 2 notebook, 4 attachment (bytes in ``resources/<id>.<extension>``), 5 tag, 6 note↔tag.
# Links point to IDs: ``[Text](:/<id>)``, ``![](:/<id>)``.

_JOPLIN_FILE = re.compile(r"^[0-9a-f]{32}\.md$")
_JOPLIN_ID_LINE = re.compile(r"^id: [0-9a-f]{32}$")
_JOPLIN_META = re.compile(r"^([a-z_]+): ?(.*)$")
_JOPLIN_LINK = re.compile(r"(!?)\[([^\]\n]*)\]\(:/([0-9a-f]{32})(#[^)\s]*)?\)")
_JOPLIN_SRC = re.compile(r"""(src|href)=(["']):/([0-9a-f]{32})\2""")


@dataclasses.dataclass
class _JoplinItem:
    title: str
    body: str
    meta: dict[str, str]


def _joplin_item(text: str) -> _JoplinItem | None:
    """A Joplin object — or ``None`` if the file is none. The metadata block begins with
    the last line ``id: <32 hex>`` after a blank line (or in the first line); a line
    ``Status: offen`` at the end of the text does not belong to it that way."""
    lines = text.rstrip("\n").split("\n")
    start = next(
        (
            i
            for i in range(len(lines) - 1, -1, -1)
            if _JOPLIN_ID_LINE.match(lines[i]) and (i == 0 or not lines[i - 1].strip())
        ),
        None,
    )
    if start is None:
        return None
    meta: dict[str, str] = {}
    for line in lines[start:]:
        match = _JOPLIN_META.match(line)
        if match:
            meta[match.group(1)] = match.group(2)
    if "type_" not in meta:
        return None
    head = lines[:start]
    while head and not head[-1].strip():
        head.pop()
    title = head[0].strip() if head else ""
    body = "\n".join(head[2:] if len(head) > 1 and not head[1].strip() else head[1:])
    return _JoplinItem(title, body, meta)


def _free(path: str, taken: set[str]) -> str:
    """A free path: on a tie “Titel (2).md”, “Titel (3).md” …"""
    stem, dot, ext = path.rpartition(".") if "." in posixpath.basename(path) else (path, "", "")
    candidate, n = path, 1
    while candidate.lower() in taken:
        n += 1
        candidate = f"{stem} ({n}){dot}{ext}"
    taken.add(candidate.lower())
    return candidate


def _segment(raw: str, fallback: str) -> str:
    from app.knowledge.notes_vault import safe_segment

    return safe_segment(raw, fallback)


def _joplin(base: pathlib.Path, notices: list[str]) -> None:
    items: dict[str, _JoplinItem] = {}
    for path in sorted(base.glob("*.md")):
        if not _JOPLIN_FILE.match(path.name):
            continue
        item = _joplin_item(path.read_text(encoding="utf-8", errors="replace"))
        if item is not None:
            items[path.stem] = item

    def kind(item: _JoplinItem) -> str:
        return item.meta.get("type_", "")

    folders = {i: it for i, it in items.items() if kind(it) == "2"}

    def folder_path(folder_id: str, seen: frozenset[str] = frozenset()) -> str:
        folder = folders.get(folder_id)
        if folder is None or folder_id in seen:
            return ""
        parent = folder_path(folder.meta.get("parent_id", ""), seen | {folder_id})
        name = _segment(folder.title, "Notizbuch")
        return f"{parent}/{name}" if parent else name

    tags = {i: it.title for i, it in items.items() if kind(it) == "5"}
    note_tags: dict[str, list[str]] = {}
    for it in items.values():
        if kind(it) == "6" and it.meta.get("tag_id") in tags:
            note_tags.setdefault(it.meta.get("note_id", ""), []).append(tags[it.meta["tag_id"]])

    taken: set[str] = set()
    resources: dict[str, str] = {}
    for rid, it in items.items():
        if kind(it) != "4":
            continue
        ext = it.meta.get("file_extension") or ""
        source = next(iter(sorted((base / "resources").glob(f"{rid}*"))), None)
        if source is None:
            continue
        name = _segment(it.title or it.meta.get("filename") or "", f"{rid}.{ext}" if ext else rid)
        if ext and not name.lower().endswith(f".{ext.lower()}"):
            name = f"{name}.{ext}"
        resources[rid] = _free(f"_resources/{name}", taken)
        target = base / resources[rid]
        target.parent.mkdir(parents=True, exist_ok=True)
        source.rename(target)

    notes: dict[str, str] = {}
    skipped_conflict = skipped_encrypted = html = 0
    for nid, it in items.items():
        if kind(it) != "1":
            continue
        if it.meta.get("is_conflict") == "1":
            skipped_conflict += 1
            continue
        if it.meta.get("encryption_applied") == "1":
            skipped_encrypted += 1
            continue
        folder = folder_path(it.meta.get("parent_id", ""))
        name = f"{_segment(it.title, 'Notiz')}.md"
        notes[nid] = _free(f"{folder}/{name}" if folder else name, taken)

    def target_of(ident: str, own_dir: str) -> str | None:
        found = notes.get(ident) or resources.get(ident)
        if found is None:
            return None
        return urllib.parse.quote(posixpath.relpath(found, own_dir or "."), safe="/")

    def link(match: re.Match[str], own_dir: str) -> str:
        target = target_of(match.group(3), own_dir)
        if target is None:
            return match.group(0)
        return f"{match.group(1)}[{match.group(2)}]({target}{match.group(4) or ''})"

    def src(match: re.Match[str], own_dir: str) -> str:
        target = target_of(match.group(3), own_dir)
        if target is None:
            return match.group(0)
        return f"{match.group(1)}={match.group(2)}{target}{match.group(2)}"

    for nid, note_path in notes.items():
        it = items[nid]
        own = posixpath.dirname(note_path)
        body = _JOPLIN_LINK.sub(functools.partial(link, own_dir=own), it.body)
        body = _JOPLIN_SRC.sub(functools.partial(src, own_dir=own), body)
        meta: dict[str, Any] = {}
        if note_tags.get(nid):
            meta["tags"] = list(dict.fromkeys(note_tags[nid]))
        if it.meta.get("source_url"):
            meta["quelle"] = it.meta["source_url"]
        if it.meta.get("is_todo") == "1":
            meta["aufgabe"] = "erledigt" if it.meta.get("todo_completed", "0") != "0" else "offen"
        if it.meta.get("markup_language") == "2":
            html += 1
        target = base / note_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(_frontmatter(meta) + body.strip("\n") + "\n", encoding="utf-8")

    for ident in items:
        (base / f"{ident}.md").unlink(missing_ok=True)
    if (base / "resources").is_dir():
        shutil.rmtree(base / "resources")
    notices.append(
        f"Joplin: {len(notes)} Notizen in {len(folders)} Notizbüchern, {len(resources)} Anhänge, "
        "Verweise auf Kennungen als Verweise auf Notizen"
    )
    if skipped_conflict:
        notices.append(f"Joplin: {skipped_conflict} Konflikt-Kopien ausgelassen")
    if skipped_encrypted:
        notices.append(
            f"Joplin: {skipped_encrypted} verschlüsselte Notizen ausgelassen — "
            "in Joplin entschlüsseln und neu exportieren"
        )
    if html:
        notices.append(f"Joplin: {html} Notizen sind HTML-Notizen und bleiben als HTML stehen")


# --- Evernote ------------------------------------------------------------------------------------
#
# ENEX is XML: per ``<note>`` title, content as ENML (in CDATA), dates, tags and attachments as
# base64 with MIME type and file name. In the content ``<en-media hash="<md5>">`` refers to an
# attachment
# via the MD5 sum of its bytes.


def _enex_notes(path: pathlib.Path) -> Any:
    """The notes of an ENEX file, one after the other (``iterparse`` — a file with many
    images is never entirely in memory). A file with entity declarations is rejected: ENEX
    needs none, and an entity bomb should not even reach the parser."""
    from xml.etree import ElementTree as ET  # noqa: N817

    with path.open("rb") as handle:
        if b"<!ENTITY" in handle.read(65536):
            raise ValueError("ENEX with entity declarations is refused")
    for _event, element in ET.iterparse(path, events=("end",)):
        if element.tag == "note":
            yield element
            element.clear()


def _date(raw: str | None) -> str | None:
    match = re.match(r"^(\d{4})(\d{2})(\d{2})T", raw or "")
    return f"{match.group(1)}-{match.group(2)}-{match.group(3)}" if match else None


def _evernote(base: pathlib.Path, notices: list[str]) -> None:
    import base64
    import hashlib

    from app.knowledge.enml import enml_to_markdown

    taken: set[str] = set()
    for enex in sorted(base.rglob("*.enex")):
        notebook = _segment(enex.stem, "Evernote")
        count = attachments = 0
        try:
            for note in _enex_notes(enex):
                title = (note.findtext("title") or "").strip() or "Notiz"
                by_hash: dict[str, str] = {}
                for resource in note.findall("resource"):
                    raw = resource.findtext("data") or ""
                    try:
                        data = base64.b64decode("".join(raw.split()))
                    except ValueError:
                        continue
                    mime = (resource.findtext("mime") or "").strip()
                    name = (resource.findtext("resource-attributes/file-name") or "").strip()
                    ext = mime.rsplit("/", 1)[-1] if "/" in mime else "bin"
                    digest = hashlib.md5(data, usedforsecurity=False).hexdigest()
                    filename = _segment(name, f"{digest[:12]}.{ext}")
                    stored = _free(f"_resources/{notebook}/{filename}", taken)
                    (base / stored).parent.mkdir(parents=True, exist_ok=True)
                    (base / stored).write_bytes(data)
                    by_hash[digest] = posixpath.basename(stored)
                    attachments += 1

                def media(digest: str, _mime: str, by_hash: dict[str, str] = by_hash) -> str:
                    name = by_hash.get(digest.lower())
                    return f"![[{name}]]" if name else ""

                body = enml_to_markdown(note.findtext("content") or "", media)
                meta: dict[str, Any] = {}
                tags = [t.text.strip() for t in note.findall("tag") if t.text and t.text.strip()]
                if tags:
                    meta["tags"] = list(dict.fromkeys(tags))
                if created := _date(note.findtext("created")):
                    meta["erstellt"] = created
                if source := (note.findtext("note-attributes/source-url") or "").strip():
                    meta["quelle"] = source
                path = _free(f"{notebook}/{_segment(title, 'Notiz')}.md", taken)
                (base / path).parent.mkdir(parents=True, exist_ok=True)
                (base / path).write_text(_frontmatter(meta) + body, encoding="utf-8")
                count += 1
        except (ValueError, SyntaxError) as error:
            notices.append(f"Evernote „{enex.name}“: nicht lesbar ({error}) — ausgelassen")
            enex.unlink()
            continue
        enex.unlink()
        notices.append(
            f"Evernote-Notizbuch „{notebook}“: {count} Notizen, {attachments} Anhänge, "
            "ENML als Markdown"
        )
