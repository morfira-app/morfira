"""Vault exchange (W6, extended to K12): the existing data as a folder of ordinary ``.md`` files.

A vault is the exchange format that Obsidian understands and git versions — and so it keeps the
promise of "no lock-ins": whoever leaves the suite takes their existing data along as readable
files, with folders, attachments and references.

**Folders travel as folders.** A note lives at ``<folder>/<title>.md``. Folder and title are user
input and are sanitized per segment: a title like ``../../etc/passwd`` must not break out of the
vault directory. The check happens twice — when building the path **and** after ``resolve()``
against the root (the same doubling as in the attachment storage).

**Attachments are stored per note.** ``_attachments/<note-slug>/<file name>`` — one shared bucket
for the whole vault would make two notes with a ``bild.png`` each collide. Obsidian resolves
``![[bild.png]]`` through the shortest unique name in the whole vault; the import does exactly the
same, so that a **foreign** vault arrives with its images.

**The import is an upsert through the normal save path** (``save_note``): references, sections,
embeds and frontmatter come about as with any other change — no second write path that slowly
drifts apart.

**Foreign data rarely comes from Obsidian.** More often it is the export of another tool:
Markdown embeds instead of double brackets, the real title in the frontmatter instead of the file
name, a collection folder for images. What the import does about that — and what it rewrites in
the process — is described at `_prepare`; the rule behind it is that the data arrives completely
or the report says what is missing. A half import that looks like a whole one is the most
expensive outcome.

File input/output runs in a worker thread (``asyncio.to_thread``) so that it does not block the
event loop. The directory is given by an administrator — the instance runs in the customer's own
house.
"""

import asyncio
import dataclasses
import difflib
import json
import mimetypes
import pathlib
import posixpath
import re
import urllib.parse
import uuid
from collections.abc import Mapping
from typing import Any

from app.core.errors import ApiError
from app.knowledge.attachment_store import MAX_ATTACHMENT_BYTES, is_allowed_mime
from app.knowledge.attachments import add_attachment, list_attachments, read_attachment
from app.knowledge.note_structure import (
    MAX_INDENT,
    adopt_folder_styles,
    clean_path,
    create_folder,
    list_folders,
    order_folders,
    set_order_values,
    valid_style,
)
from app.knowledge.notes import (
    get_note,
    link_title,
    list_notes,
    parse_embeds,
    parse_frontmatter,
    rewrite_wikilink_targets,
    save_note,
    slugify,
    split_anchor,
    split_code_segments,
)

#: Subdirectory for attachments. The underscore keeps it out of the note hierarchy and prevents
#: a collision with a real folder "attachments" of a foreign vault.
ATTACHMENT_DIR = "_attachments"
#: Order, indentation and empty sections (ADR-067). A dot folder: the import does not read it
#: as notes (`is_hidden`), Obsidian does not show it — and Markdown stays Markdown.
ORDER_FILE = pathlib.PurePosixPath(".morfira", "ordnung.json")

#: Characters that must not occur in any path segment — separators, control characters and what
#: Windows forbids. Replaced instead of rejected: a title is content, not a file name, and an
#: export should not fail on a colon.
_UNSAFE = re.compile(r'[\\/:*?"<>|\x00-\x1f]')

#: A segment that consists only of dots (``.``/``..``) is the classic breakout attempt.
_DOTS_ONLY = re.compile(r"^\.+$")


def safe_segment(raw: str, fallback: str = "unbenannt") -> str:
    """A single path segment from user input — never empty, never a breakout."""
    cleaned = _UNSAFE.sub("_", (raw or "").strip()).strip(" .")
    if not cleaned or _DOTS_ONLY.match(cleaned):
        return fallback
    return cleaned[:120]


def safe_relative(folder: str | None, name: str) -> pathlib.PurePosixPath:
    """Relative path of a note in the vault: sanitized folder path + sanitized file name."""
    parts = [safe_segment(part) for part in (folder or "").split("/") if part.strip()]
    return pathlib.PurePosixPath(*parts, name)


def _resolved_within(base: pathlib.Path, relative: pathlib.PurePosixPath) -> pathlib.Path:
    """Resolve the target path and check it against the root — the second, independent safeguard.

    ``safe_segment`` alone is not enough: symlinks and special cases of the file system only get
    decided on resolving. Whoever ends up here has found a bug in the sanitizing."""
    target = (base / relative).resolve()
    root = base.resolve()
    if root != target and root not in target.parents:
        raise ApiError(400, "VAULT_PATH_ESCAPE", "Refusing to write outside the vault directory")
    return target


def _write(path: pathlib.Path, data: bytes | str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, bytes):
        path.write_bytes(data)
    else:
        path.write_text(data, encoding="utf-8")


async def export_vault(collection_name: str, directory: str) -> dict[str, Any]:
    """Write out the whole existing data as a vault — with folders and attachments."""
    base = pathlib.Path(directory)
    await asyncio.to_thread(base.mkdir, parents=True, exist_ok=True)
    notes = await list_notes(collection_name)
    exported = attachments = 0

    ordnung: list[dict[str, Any]] = []
    for summary in notes:
        document_id = uuid.UUID(summary["id"])
        note = await get_note(document_id)
        relative = safe_relative(note["folder"], f"{safe_segment(note['title'], 'notiz')}.md")
        await asyncio.to_thread(_write, _resolved_within(base, relative), note["body_md"] or "")
        exported += 1
        if summary.get("position") is not None or summary.get("indent"):
            ordnung.append(
                {
                    "file": relative.as_posix(),
                    "position": summary.get("position"),
                    "indent": summary.get("indent") or 0,
                }
            )

        slug = safe_segment(slugify(note["title"]) or "notiz")
        for meta in await list_attachments(document_id):
            data, _, filename = await read_attachment(uuid.UUID(meta["id"]))
            target = pathlib.PurePosixPath(ATTACHMENT_DIR, slug, safe_segment(filename, "datei"))
            await asyncio.to_thread(_write, _resolved_within(base, target), data)
            attachments += 1

    # Empty sections travel as empty folders, the order as a file next to them (ADR-067).
    folders = await list_folders(collection_name)
    for folder in folders:
        verzeichnis = _resolved_within(base, safe_relative(folder["path"], "x").parent)
        await asyncio.to_thread(verzeichnis.mkdir, parents=True, exist_ok=True)
    if folders or ordnung:
        inhalt = {"folders": [_folder_entry(f) for f in folders], "notes": ordnung}
        await asyncio.to_thread(
            _write,
            _resolved_within(base, ORDER_FILE),
            json.dumps(inhalt, ensure_ascii=False, indent=2),
        )

    root = await asyncio.to_thread(base.resolve)
    return {"exported": exported, "attachments": attachments, "directory": str(root)}


def _folder_entry(folder: Mapping[str, Any]) -> dict[str, Any]:
    """A section in `ordnung.json`. Color and icon (ADR-091) are only added when set —
    additional keys that an older instance ignores; `path` and `position` stay."""
    entry: dict[str, Any] = {
        "path": safe_relative(folder["path"], "x").parent.as_posix(),
        "position": folder["position"],
    }
    for key in ("color", "icon"):
        if folder.get(key):
            entry[key] = folder[key]
    return entry


def is_hidden(relative: pathlib.PurePosixPath) -> bool:
    """Is the path under a dot folder? Then it belongs to the tool, not to the existing data.

    ``pathlib.rglob`` does **not** skip hidden directories — unlike every shell glob one has got
    used to. Without this check the import collects ``.trash/`` (Obsidian's recycle bin: deleted
    notes would come back) and ``.obsidian/`` (configuration, themes and plugin READMEs would
    become notes). Verified on a real vault; our own test vault never had either folder, which is
    why it never ran into the issue."""
    return any(part.startswith(".") for part in relative.parts)


def _walk(base: pathlib.Path) -> list[pathlib.PurePosixPath]:
    """All visible files of the vault as relative paths, in a stable order.

    Nothing is read in from outside the vault — **two different places** take care of that, and
    whoever touches one of them should know the other: `rglob` does not descend into a
    **directory** symlink by itself (verified, Python 3.12); a **file** symlink, on the other
    hand, shows up in the result and is discarded here. Without this line a symlink would be the
    most convenient way to make the import read files that nobody gave it."""
    out = []
    for path in sorted(base.rglob("*")):
        if path.is_symlink() or not path.is_file():
            continue
        relative = pathlib.PurePosixPath(path.relative_to(base).as_posix())
        if not is_hidden(relative):
            out.append(relative)
    return out


def note_paths(base: pathlib.Path) -> list[pathlib.PurePosixPath]:
    """The note files of a vault — without the attachment folder, which contains no notes.

    **One** source for import and preview: a preview that finds other files than the actual run
    is worse than none."""
    return [
        relative
        for relative in _walk(base)
        if relative.name.lower().endswith(".md") and relative.parts[0] != ATTACHMENT_DIR
    ]


def _index_files(base: pathlib.Path) -> dict[str, list[pathlib.Path]]:
    """All non-Markdown files of the vault, grouped by file name (lower case).

    The attachment folder is explicitly **included** here — our own export's attachments live
    there, and without them the round trip (export → re-import) would lose every embedded image."""
    index: dict[str, list[pathlib.Path]] = {}
    for relative in _walk(base):
        if not relative.name.lower().endswith(".md"):
            index.setdefault(relative.name.lower(), []).append(base / relative)
    return index


def resolve_embed(
    name: str, index: dict[str, list[pathlib.Path]], preferred: pathlib.PurePosixPath | None = None
) -> pathlib.Path | None:
    """Map an embed ``![[name]]`` to a file of the vault.

    Obsidian's rule is the **shortest unique name**: the search goes by file name, not by path.
    If a candidate lies in this note's expected attachment folder, it wins — otherwise the
    directory order, that is chance, would decide between two images of the same name."""
    candidates = index.get(pathlib.PurePosixPath(name).name.lower(), [])
    if not candidates:
        return None
    if preferred is not None:
        wanted = str(preferred)
        for path in candidates:
            if path.as_posix().endswith(wanted):
                return path
    if len(candidates) == 1:
        return candidates[0]
    return sorted(candidates, key=lambda p: (len(p.parts), p.as_posix()))[0]


def unique_title(stem: str, folder: str, taken: set[str]) -> str:
    """A title that does not fall onto one that is already taken, on import.

    **Obsidian allows equal titles in different folders, this system does not:** a note is unique
    per collection through ``note://<slug(title)>``, and ``save_note`` upserts on it. Two files
    ``Projekte/Notizen.md`` and ``Privat/Notizen.md`` would therefore have described the **same**
    note — the second file would overwrite the first, and the import would report two successes.

    Instead of silently overwriting (data loss) or rejecting (also data loss), the second note
    gets its folder in the title: ``Notizen (Privat)``. A title is display, the identity is the
    key — renaming costs nothing here, and the report names every case."""
    if slugify(stem) not in taken:
        return stem
    hint = folder.rsplit("/", 1)[-1] if folder else ""
    candidate = f"{stem} ({hint})" if hint else f"{stem} (2)"
    counter = 2
    while slugify(candidate) in taken:
        counter += 1
        candidate = f"{stem} ({hint} {counter})" if hint else f"{stem} ({counter})"
    return candidate


#: `![display text](datei.png)` — the Markdown form of the embed. Obsidian writes `![[datei]]`,
#: **every other tool** writes it this way: Notion, Joplin and generic Markdown exports do not know
#: the double bracket. Existing data that comes from such an export therefore has not a single
#: embed that `parse_embeds` sees — and the import silently lost every image.
#:
#: Limit: a file name with `)` is not recognized. Markdown requires `%29` or angle brackets for
#: that anyway, and `![[…]]` has the same limit at `]`.
_MARKDOWN_EMBED = re.compile(r"!\[[^\]]*\]\(([^)]*)\)")

#: A target with a scheme (`https:`, `data:`) or protocol-relative (`//host/…`) points out of the
#: vault and is not a file that could be attached.
_REMOTE_TARGET = re.compile(r"^(?:[a-z][a-z0-9+.\-]*:|//)", re.I)


def split_link_target(raw: str) -> tuple[str, str] | None:
    """Path and anchor of a Markdown target (``(…)`` after ``![…]`` or ``[…]``).

    ``None`` if the target points out of the vault (scheme, protocol-relative) or is empty.
    Percent encoding is resolved, angle brackets and a title in quotation marks are dropped."""
    target = (raw or "").strip()
    if target.startswith("<") and target.endswith(">"):
        target = target[1:-1].strip()
    else:
        target = target.split(" ", 1)[0]  # optionaler Titel: ![](bild.png "Bildunterschrift")
    target = urllib.parse.unquote(target).strip()
    if not target or _REMOTE_TARGET.match(target):
        return None
    path, hash_sign, anchor = target.partition("#")
    return path.strip(), hash_sign + anchor


def embed_target(raw: str) -> str | None:
    """The file target of a Markdown embed — or ``None`` if it is not a vault file."""
    parts = split_link_target(raw)
    return (parts[0] or None) if parts else None


def normalise_markdown_embeds(
    body: str, index: dict[str, list[pathlib.Path]], slug: str
) -> tuple[str, list[str]]:
    """Bring Markdown embeds into the system syntax ``![[datei]]``.

    **Parsing alone is not enough.** The note editor resolves only ``![[name]]`` against the
    attachments; a ``![alt](bild.png)`` would remain an ordinary Markdown image with a relative
    address that points nowhere on the server. The file would be attached and still invisible —
    a half import is worse here than a visibly failed one.

    **Only** what can also be resolved gets rewritten. A target that does not exist in the vault
    stays untouched and is reported: it was broken before and is afterwards — but it is not
    additionally translated into a foreign syntax, and its display text stays readable.

    Price that is deliberately paid: on rewriting, the display text (`![Diagramm](…)`) is lost,
    because ``![[…]]`` has none. A visible image without a caption is worth more than a caption
    without an image."""
    unresolved: list[str] = []

    def replace(match: re.Match[str]) -> str:
        target = embed_target(match.group(1))
        if target is None:
            return match.group(0)  # external image — does not belong here
        source = resolve_embed(target, index, _preferred(slug, target))
        if source is None:
            unresolved.append(target)
            return match.group(0)
        return f"![[{source.name}]]"

    rewritten = "".join(
        segment if is_code else _MARKDOWN_EMBED.sub(replace, segment)
        for is_code, segment in split_code_segments(body or "")
    )
    return rewritten, unresolved


def _preferred(slug: str, name: str) -> pathlib.PurePosixPath:
    """The place where **our** export puts this note's attachments (see `resolve_embed`)."""
    return pathlib.PurePosixPath(ATTACHMENT_DIR, slug, pathlib.PurePosixPath(name).name)


def attachment_problem(source: pathlib.Path) -> str | None:
    """Why this file cannot become an attachment — or ``None``.

    The same limits as `add_attachment`, only drawn earlier: the preview should name the same
    result as the import, and it cannot upload a file to find out."""
    mime = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
    if not is_allowed_mime(mime):
        return mime
    size = source.stat().st_size
    if size == 0:
        return "leer"
    if size > MAX_ATTACHMENT_BYTES:
        return f"{size // (1024 * 1024)} MB"
    return None


class NoteResolver:
    """Which note a reference in the source vault means — decided per **source**.

    Before, a table per file name decided (``Notizen`` → new title). With two files
    ``Privat/Notizen.md`` and ``Projekte/Notizen.md`` the first keeps its title, the second
    becomes ``Notizen (Projekte)`` — and the table then redirected **every** ``[[Notizen]]`` in
    the vault to the second, even ``[[Privat/Notizen]]``. The note with the original title lost
    all incoming references, and the report said nothing.

    The rule, deterministic and the same as for attachments (`resolve_embed`):

    1. A path (``Ordner/Titel``, also relative ``../Ordner/Titel``) means exactly that file —
       relative to the source, then from the vault root, then as a path ending.
    2. A bare name means the only file of that name.
    3. If there are several, the one in the source's folder wins, otherwise the shallowest, then
       alphabetical.

    Case does not matter (as in Obsidian); the ending ``.md`` is allowed."""

    def __init__(self, titles: Mapping[pathlib.PurePosixPath, str]) -> None:
        ordered = sorted(titles.items(), key=lambda item: (len(item[0].parts), item[0].as_posix()))
        self._by_path: dict[str, str] = {}
        self._by_stem: dict[str, list[tuple[pathlib.PurePosixPath, str]]] = {}
        for relative, title in ordered:
            self._by_path[relative.as_posix()[:-3].lower()] = title
            self._by_stem.setdefault(relative.name[:-3].lower(), []).append((relative, title))

    def resolve(self, target: str, source: pathlib.PurePosixPath) -> str | None:
        wanted = (target or "").strip().replace("\\", "/")
        if wanted.lower().endswith(".md"):
            wanted = wanted[:-3].strip()
        if not wanted:
            return None
        if "/" in wanted:
            found = self._by_location(wanted, source)
            if found is not None:
                return found
        candidates = self._by_stem.get(wanted.rsplit("/", 1)[-1].strip().lower())
        if not candidates:
            return None
        for relative, title in candidates:
            if relative.parent == source.parent:
                return title
        return candidates[0][1]

    def _by_location(self, wanted: str, source: pathlib.PurePosixPath) -> str | None:
        relative = posixpath.normpath(posixpath.join(source.parent.as_posix(), wanted)).lower()
        if relative in self._by_path:
            return self._by_path[relative]
        absolute = posixpath.normpath(wanted.lstrip("/")).lower()
        if absolute in self._by_path:
            return self._by_path[absolute]
        # A path ending (``Sub/Notiz`` for ``A/Sub/Notiz``) — rare, Obsidian only writes paths
        # for ambiguous names; the linear pass over all paths is therefore acceptable.
        tail = "/" + absolute
        for path, title in self._by_path.items():  # shallowest first (insertion order)
            if path.endswith(tail):
                return title
        return None


#: ``![[Target]]`` with an optional display part — unlike `_EMBED` in ``notes`` with a group for
#: it, because an embedded **note** becomes a reference on import and should keep it.
_WIKI_EMBED = re.compile(r"!\[\[([^\]|]+)(\|[^\]]*)?\]\]")

#: ``[Text](target)`` — a Markdown link, not an image (the ``!`` in front belongs to
#: `_MARKDOWN_EMBED`).
_MARKDOWN_LINK = re.compile(r"(?<!!)\[([^\]\n]*)\]\(([^)\n]*)\)")

#: A code block of the Dataview extension. It stays (it is text), but it computes nothing here —
#: the report has to say so, otherwise the note looks broken and nobody knows why.
_DATAVIEW = re.compile(r"^\s*```\s*dataview(?:js)?\b", re.M)


def is_excalidraw(relative: pathlib.PurePosixPath, text: str) -> bool:
    """A drawing of the Excalidraw extension: a Markdown file whose content is a JSON drawing.
    Taken over as a note, it would sit in the existing data and in retrieval as a wall of text."""
    if relative.name.lower().endswith(".excalidraw.md"):
        return True
    meta, _ = parse_frontmatter(text)
    return "excalidraw-plugin" in meta


@dataclasses.dataclass
class _Rewrite:
    """What rewriting a note records on the side — for the report and the balance."""

    relative: pathlib.PurePosixPath
    notices: list[str] = dataclasses.field(default_factory=list)
    skipped: list[str] = dataclasses.field(default_factory=list)
    files: set[pathlib.Path] = dataclasses.field(default_factory=set)


def _as_attachment(
    name: str, index: dict[str, list[pathlib.Path]], slug: str, state: _Rewrite
) -> str | None:
    """A vault file that is **referenced** (not embedded), as an embed ``![[…]]``.

    The editor shows an embed that is not an image as a link to the attachment — exactly what
    ``[[vertrag.pdf]]`` is in Obsidian. As a reference it would stay one to a note "vertrag.pdf"
    that never exists, and the gardener would report a gap. A file that is not allowed to become
    an attachment stays as a reference and is named."""
    source = resolve_embed(name, index, _preferred(slug, name))
    if source is None:
        return None
    state.files.add(source)
    problem = attachment_problem(source)
    if problem is not None:
        state.skipped.append(f"{state.relative.as_posix()}: {source.name} ({problem})")
        return None
    return f"![[{source.name}]]"


def rewrite_vault_links(
    body: str,
    relative: pathlib.PurePosixPath,
    resolver: NoteResolver,
    index: dict[str, list[pathlib.Path]],
    slug: str,
) -> tuple[str, _Rewrite]:
    """Bring the references of a vault file to the titles and syntax of this system.

    Three steps, the order is deliberate — each step only produces forms that the following ones
    do not touch again:

    1. **Wikilinks** (I1, I6): resolved per source (`NoteResolver`). Only what changes is
       rewritten; a reference to a file becomes an embed.
    2. **Embedded notes** (I4): ``![[Notiz]]`` becomes ``[[Notiz]]``. The editor only embeds
       attachments; as an embed the note would be a "missing attachment" and dead text. That is a
       loss (the content no longer stands in place) and is therefore reported. A file of the same
       name takes precedence — ``![[plan.png]]`` stays an image.
    3. **Markdown links** (I5, I6): ``[Text](Notiz.md)`` becomes ``[[Notiz|Text]]``,
       ``[Text](datei.pdf)`` an embed. Notion exports and Obsidian without wikilinks write only
       this form; without the step every edge in the graph would be missing.

    Code stays untouched (`split_code_segments`): an example of the syntax is not a reference."""
    state = _Rewrite(relative)

    def wikilink(base: str, anchor: str, alias: str) -> str | None:
        title = resolver.resolve(base, relative)
        if title is not None:
            return None if title == link_title(base) else f"[[{title}{anchor}{alias}]]"
        return _as_attachment(base, index, slug, state)

    def embedded_note(match: re.Match[str]) -> str:
        target, alias = match.group(1), match.group(2) or ""
        base, anchor = split_anchor(target)
        if index.get(pathlib.PurePosixPath(base.strip()).name.lower()):
            return match.group(0)  # a file — a matter for the attachments
        title = resolver.resolve(base, relative)
        if title is None:
            return match.group(0)
        state.notices.append(f"{relative.as_posix()}: ![[{target.strip()}]] als Verweis übernommen")
        return f"[[{title}{anchor}{alias}]]"

    def markdown_link(match: re.Match[str]) -> str:
        text, parts = match.group(1).strip(), split_link_target(match.group(2))
        if parts is None or not parts[0]:
            return match.group(0)  # external or a jump within the note
        path, anchor = parts
        if path.lower().endswith(".md"):
            title = resolver.resolve(path, relative)
            if title is None:
                return match.group(0)
            if not text or text == title or "|" in text:
                return f"[[{title}{anchor}]]"
            return f"[[{title}{anchor}|{text}]]"
        return _as_attachment(path, index, slug, state) or match.group(0)

    out = rewrite_wikilink_targets(body, wikilink)
    out = "".join(
        segment
        if is_code
        else _MARKDOWN_LINK.sub(markdown_link, _WIKI_EMBED.sub(embedded_note, segment))
        for is_code, segment in split_code_segments(out)
    )
    return out, state


@dataclasses.dataclass(frozen=True)
class PreparedNote:
    """A vault file, ready to save — the shared result of import and preview."""

    relative: pathlib.PurePosixPath
    stem: str
    """Der Dateiname ohne Endung — das, was ein ``[[Verweis]]`` im Ursprungs-Vault schreibt."""
    wanted: str
    """Der gewünschte Titel: aus dem Frontmatter, sonst der Dateiname."""
    title: str
    """Der vergebene Titel — kann von `wanted` abweichen, wenn er schon belegt war."""
    folder: str
    content: str
    embeds: tuple[pathlib.Path, ...]
    skipped: tuple[str, ...]
    notices: tuple[str, ...] = ()
    """Was übernommen, aber verändert wurde (eingebettete Notiz → Verweis, Dataview)."""


@dataclasses.dataclass(frozen=True)
class PreparedVault:
    """The prepared vault: the notes and the files that could not become any."""

    notes: list[PreparedNote]
    unreadable: tuple[str, ...]
    not_imported: tuple[str, ...] = ()
    """Dateien, die bewusst nicht übernommen werden — mit Grund (I7, I8)."""


def _prepare(base: pathlib.Path, taken: set[str] | None = None) -> PreparedVault:
    """What the import would do, computed and not yet done.

    Two passes, and the order is the point: first **all** titles are fixed, then references are
    rewritten. The other way round, a reference would point to a note whose title changed
    afterwards.

    **An unreadable file costs only itself.** Grown data contains a file somewhere that is not
    UTF-8 (old notes in Latin-1, an accidentally renamed binary file). Before, that aborted the
    whole import with a server error — with data of a thousand notes because of a single one.
    Now it is named and the rest arrives; preparing happens completely **before** the first write
    anyway.

    **What does not arrive is named** (I7): every visible file of the vault is in the end either a
    note, an attachment, a named skipped item, or listed in ``not_imported`` — a balance from the
    outside, not from the loop that does the work.

    The whole existing data sits in memory in the process. That is acceptable because an
    administrator points to a directory here and Markdown is small (a vault with 5,000 notes of
    5 kB is 25 MB); the attachments themselves are **not** loaded, only their paths.

    ``taken`` are title slugs that are already assigned. A user's import passes those of the whole
    area (ADR-077): it only creates and never overwrites — a file whose title is taken gets a free
    one as with a collision in the vault, and every reference to it follows."""
    index = _index_files(base)
    paths: list[pathlib.PurePosixPath] = []
    contents: dict[pathlib.PurePosixPath, str] = {}
    unreadable: list[str] = []
    not_imported: list[str] = []
    for relative in note_paths(base):
        try:
            text = (base / relative).read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            unreadable.append(f"{relative.as_posix()}: kein UTF-8")
            continue
        if is_excalidraw(relative, text):
            not_imported.append(
                f"{relative.as_posix()}: Excalidraw-Zeichnung wird nicht übernommen"
            )
            continue
        contents[relative] = text
        paths.append(relative)

    # Durchgang 1 — Titel vergeben.
    wanted_by_path: dict[pathlib.PurePosixPath, str] = {}
    titles: dict[pathlib.PurePosixPath, str] = {}
    taken = set(taken or ())
    for relative in paths:
        stem = relative.name[:-3]
        folder = "/".join(relative.parts[:-1])
        meta, _ = parse_frontmatter(contents[relative])
        wanted = str(meta.get("title") or "").strip() or stem
        title = unique_title(wanted, folder, taken)
        taken.add(slugify(title))
        wanted_by_path[relative] = wanted
        titles[relative] = title
    resolver = NoteResolver(titles)

    # Durchgang 2 — Inhalte.
    prepared: list[PreparedNote] = []
    used: set[pathlib.Path] = set()
    for relative in paths:
        title = titles[relative]
        slug = safe_segment(slugify(title) or "notiz")
        content, state = rewrite_vault_links(contents[relative], relative, resolver, index, slug)
        content, missing = normalise_markdown_embeds(content, index, slug)
        skipped = state.skipped + [f"{relative.as_posix()}: {name}" for name in missing]
        used |= state.files
        if _DATAVIEW.search(content):
            state.notices.append(
                f"{relative.as_posix()}: Dataview-Abfrage bleibt als Codeblock stehen"
            )

        sources: list[pathlib.Path] = []
        for name in parse_embeds(content):  # after rewriting there is only one syntax left
            source = resolve_embed(name, index, _preferred(slug, name))
            if source is None:
                skipped.append(f"{relative.as_posix()}: {name}")
                continue
            used.add(source)
            problem = attachment_problem(source)
            if problem is not None:
                skipped.append(f"{relative.as_posix()}: {name} ({problem})")
                continue
            sources.append(source)

        prepared.append(
            PreparedNote(
                relative=relative,
                stem=relative.name[:-3],
                wanted=wanted_by_path[relative],
                title=title,
                folder="/".join(relative.parts[:-1]),
                content=content,
                embeds=tuple(sources),
                skipped=tuple(skipped),
                notices=tuple(state.notices),
            )
        )

    for relative in _walk(base):
        if relative.name.lower().endswith(".md") or (base / relative) in used:
            continue
        reason = (
            "Canvas wird nicht übernommen"
            if relative.suffix.lower() == ".canvas"
            else "von keiner Notiz eingebunden"
        )
        not_imported.append(f"{relative.as_posix()}: {reason}")
    return PreparedVault(
        notes=prepared, unreadable=tuple(unreadable), not_imported=tuple(not_imported)
    )


async def prepare_vault(directory: str, taken: set[str] | None = None) -> PreparedVault:
    """`_prepare` in the worker thread, with the check of the directory."""
    base = pathlib.Path(directory)
    if not await asyncio.to_thread(base.is_dir):
        raise ApiError(400, "DIRECTORY_NOT_FOUND", f"'{directory}' is not a directory")
    return await asyncio.to_thread(_prepare, base, taken)


def diff_summary(old: str, new: str, max_lines: int = 20) -> dict[str, Any]:
    """What would change in a text — line balance plus a shortened excerpt.

    A full diff over 40,000 characters is not a preview but a second file; a plain "changed" is no
    basis for a decision. So both: the balance for the extent and the first lines to look at."""
    old_lines, new_lines = (old or "").splitlines(), (new or "").splitlines()
    diff = list(difflib.unified_diff(old_lines, new_lines, lineterm="", n=0))[2:]
    return {
        "added": sum(1 for line in diff if line.startswith("+")),
        "removed": sum(1 for line in diff if line.startswith("-")),
        "excerpt": diff[:max_lines],
        "truncated": len(diff) > max_lines,
    }


async def preview_import(collection_name: str, directory: str) -> dict[str, Any]:
    """What an import would do — **without** doing it (K12, §6.4).

    There is no re-import from Obsidian; the import is a deliberate,
    one-time move. Whoever lets it loose on existing data through the administration wants to see
    beforehand what in the knowledge base is overwritten. The preview therefore uses the same
    rules as the import itself (title assignment included) — a preview that computes differently
    from the actual run is worse than none.

    ``only_in_knowledge`` names notes without a file in the vault. They are **not** deleted: the
    import merges, it does not reconcile — otherwise an incomplete vault would tear holes into the
    existing data.

    Compared is against the **prepared** text, not against the raw file: the import rewrites
    references and embeds, so otherwise every note with an image would forever appear as
    "changed" in the preview — and the only real difference would drown in it."""
    known = {
        n["title"]: n for n in await list_notes(collection_name)
    }  # the title is the key, as on saving
    new: list[dict[str, Any]] = []
    changed: list[dict[str, Any]] = []
    unchanged = 0
    seen_titles: set[str] = set()

    vault = await prepare_vault(directory)
    for note in vault.notes:
        existing = known.get(note.title)
        entry = {"file": note.relative.as_posix(), "title": note.title, "folder": note.folder}
        if existing is None:
            new.append(entry)
            continue
        seen_titles.add(note.title)
        current = await get_note(uuid.UUID(existing["id"]))
        if (current["body_md"] or "") == note.content and (current["folder"] or "") == note.folder:
            unchanged += 1
            continue
        changed.append({**entry, **diff_summary(current["body_md"] or "", note.content)})

    return {
        "new": new,
        "changed": changed,
        "unchanged": unchanged,
        "only_in_knowledge": sorted(set(known) - seen_titles - {e["title"] for e in new}),
        # The preview names them too: whoever sees beforehand that a file is not readable can
        # repair it, instead of overlooking it afterwards in a success message.
        "unreadable": list(vault.unreadable),
        # The same for everything the import will leave out or change: a missing image or a
        # skipped drawing is easier to find before the move than after.
        "skipped": [entry for note in vault.notes for entry in note.skipped],
        "not_imported": list(vault.not_imported),
        "notices": [entry for note in vault.notes for entry in note.notices],
    }


async def import_vault(collection_name: str, directory: str) -> dict[str, Any]:
    """Read in a vault: every ``.md`` becomes a note, its embeds become attachments."""
    imported = attached = 0
    skipped: list[str] = []
    renamed: list[str] = []
    retitled: list[str] = []
    notices: list[str] = []

    vault = await prepare_vault(directory)
    skipped.extend(vault.unreadable)

    gespeichert: dict[str, str] = {}
    for note in vault.notes:
        saved = await save_note(collection_name, note.title, note.content, folder=note.folder)
        gespeichert[note.relative.as_posix()] = saved["id"]
        imported += 1
        skipped.extend(note.skipped)
        notices.extend(note.notices)
        if note.wanted != note.stem:
            retitled.append(f"{note.relative.as_posix()} → {note.title}")
        elif note.title != note.wanted:
            renamed.append(f"{note.relative.as_posix()} → {note.title}")

        for source in note.embeds:
            mime = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
            data = await asyncio.to_thread(source.read_bytes)
            await add_attachment(uuid.UUID(saved["id"]), source.name, mime, data)
            attached += 1

    await _apply_order(collection_name, pathlib.Path(directory), gespeichert)

    # Skipped, renamed and retitled items are **counted and named**, not kept quiet:
    # an import that silently loses half the images or overwrites a note looks like a successful
    # one. That is exactly how it was: existing data with only Markdown embeds reported
    # "15 importiert, 0 Anhänge, 0 übersprungen" and had lost every image — `skipped` was only
    # filled inside a loop that never even ran.
    #
    # `renamed` and `retitled` are separate because they have different causes: the former is a
    # collision (two files wanted the same title), the latter a deliberate statement in the
    # frontmatter. Whoever reads the numbers should not have to guess what happened.
    #
    # `not_imported` names files that deliberately stay out (not included, canvas, Excalidraw),
    # `notices` things that were taken over but changed in the process (embedded note →
    # reference, Dataview as a code block).
    return {
        "imported": imported,
        "attachments": attached,
        "skipped": skipped,
        "renamed": renamed,
        "retitled": retitled,
        "not_imported": list(vault.not_imported),
        "notices": notices,
    }


def within(prefix: str, folder: str) -> str:
    """``folder`` below the target folder ``prefix`` (ADR-077) — both without an outer slash."""
    return "/".join(part for part in (prefix.strip("/ "), folder.strip("/ ")) if part)


async def _apply_order(
    collection_name: str, base: pathlib.Path, ids: dict[str, str], prefix: str = ""
) -> None:
    """Take over order, indentation, empty sections and their color/icon from
    `.morfira/ordnung.json` (ADR-067, ADR-091).

    If the file is missing or broken, everything stays by title — a vault from Obsidian never has
    it, and an import must not fail on it. Sections are only **created**, never removed.
    ``prefix`` is the target folder of a user import: the vault's sections land below it, not at
    the root of the area."""
    path = base / ORDER_FILE
    if not await asyncio.to_thread(path.is_file):
        return
    try:
        data = json.loads(await asyncio.to_thread(path.read_text, encoding="utf-8"))
    except (OSError, ValueError):
        return
    for folder in data.get("folders") or []:
        if isinstance(folder, dict) and isinstance(folder.get("path"), str) and folder["path"]:
            await create_folder(collection_name, within(prefix, folder["path"]))
    positionen = [
        within(prefix, f["path"])
        for f in sorted(
            (f for f in data.get("folders") or [] if isinstance(f, dict)),
            key=lambda f: (f.get("position") is None, f.get("position") or 0),
        )
        if f.get("position") is not None and isinstance(f.get("path"), str)
    ]
    if positionen:
        await order_folders(collection_name, positionen)
    # Color and icon (ADR-091): checked as via the API, invalid values silently drop out — and set
    # only where the target section has none yet. An import does not change existing styling.
    stile: dict[str, tuple[str | None, str | None]] = {}
    for f in data.get("folders") or []:
        if not isinstance(f, dict) or not isinstance(f.get("path"), str):
            continue
        color, icon = valid_style(f.get("color"), f.get("icon"))
        if color is None and icon is None:
            continue
        try:
            ziel = clean_path(within(prefix, f["path"]))
        except ApiError:
            continue
        if ziel:
            stile[ziel] = (color, icon)
    await adopt_folder_styles(collection_name, stile)
    werte: dict[uuid.UUID, tuple[float | None, int]] = {}
    for entry in data.get("notes") or []:
        if not isinstance(entry, dict) or entry.get("file") not in ids:
            continue
        position = entry.get("position")
        indent = entry.get("indent") or 0
        werte[uuid.UUID(ids[entry["file"]])] = (
            float(position) if isinstance(position, int | float) else None,
            max(0, min(MAX_INDENT, int(indent))) if isinstance(indent, int) else 0,
        )
    if werte:
        await set_order_values(werte)
