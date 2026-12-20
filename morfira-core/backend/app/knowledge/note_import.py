"""Import for users: a vault as a ZIP, in the background, reversible (Core ADR-077).

The administration import (`notes_vault.import_vault`)
expects a directory on the server, runs in one request and belongs to administration. A
user who brings their Obsidian vault gains nothing from it. This path accepts the same vault as a
ZIP and computes with the **same** rules (`_prepare`), just packaged differently:

1. **Upload in pieces** (`add_part`, each ≤ 8 MB). A vault with images is larger than any
   limit one would want to give a single request (spike V3) — the pieces fit under the
   existing ones, and no limit has to rise for all routes.
2. **Prepare in the background** (`prepare`): unpack safely, process, store the preview.
3. **Run in the background** (`start`) with progress (`done`/`total`) and cancel. A note
   costs noticeable time with the real embedder (spike V1); a run over thousands survives no
   single request.
4. **Undo** (`undo`): Every note carries its run (`documents.import_id`), “undo”
   puts exactly these into the trash — from there each one can be restored individually.

**Under the identity of the user** (E5): The notes belong to them (``owner``), they choose their
visibility as when creating, and Core checks write permissions as with every note (``create_only``).
A run is only visible to whoever created it.

**The import only creates anew** (deviation from E6, justified in the ADR): A title that is
already taken in the area — also in the trash — is not overwritten but gets a free one,
as with a collision in the vault, and every link to it moves along. Otherwise an import would take
over
foreign notes, and “undo” would have to roll back versions instead of putting notes away.

Runs as a task in the process like the embedder migration (ADR-022, ADR-004): A restart ends it,
the next look at the run reports ``interrupted``. What was written until then carries its
ID and can be undone.
"""

import asyncio
import functools
import io
import logging
import mimetypes
import pathlib
import shutil
import stat
import tarfile
import uuid
import zipfile
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Collection, Document, NoteImport
from app.db.settings_service import get_settings_service
from app.knowledge.acl import current_end_user, current_principal, enforces
from app.knowledge.attachments import add_attachment
from app.knowledge.import_profiles import PROFILES, normalize
from app.knowledge.note_structure import clean_path
from app.knowledge.notes import acl_for_visibility, delete_note, save_note
from app.knowledge.notes_vault import (
    PreparedVault,
    _apply_order,
    _resolved_within,
    prepare_vault,
    safe_segment,
    within,
)
from app.knowledge.retriever import get_collection_by_name

logger = logging.getLogger(__name__)

#: Largest piece of an upload. Below the limit of the Apps interface (nginx, 12 MB per request)
#: and that of Core (`request_body_max_mb`, 50) — a piece passes everywhere.
PART_MAX_BYTES = 8 * 1024 * 1024
#: Default for the size of a whole upload (`notes_import_max_mb`).
DEFAULT_MAX_MB = 1024
#: Unpacked, a vault may be at most this much larger than packed — the brake against a
#: ZIP bomb, measured by the **written** bytes, not by the statements in the archive.
UNPACK_FACTOR = 4
#: Maximum number of files in an archive.
MAX_FILES = 50_000
#: This many entries per list a preview carries; the numbers beside them are always complete.
LIST_CAP = 500

#: Subfolder in the working directory of a run.
UPLOAD_FILE = "upload.zip"
VAULT_DIR = "vault"

#: States in which a run still does something or can do something.
ACTIVE = ("preparing", "running")
#: States from which “undo” is possible — every one in which notes can have come into being.
UNDOABLE = ("done", "failed", "cancelled", "interrupted")

_tasks: dict[uuid.UUID, asyncio.Task[None]] = {}
_cancelled: set[uuid.UUID] = set()


# --- Storage -------------------------------------------------------------------------------------


def _root() -> pathlib.Path:
    return pathlib.Path(get_settings_service().get_str("notes_import_dir", "") or "./data/imports")


def _workdir(import_id: uuid.UUID) -> pathlib.Path:
    return _root() / str(import_id)


def _max_bytes() -> int:
    return max(get_settings_service().get_int("notes_import_max_mb", DEFAULT_MAX_MB), 1) * (
        1024 * 1024
    )


def _cleanup(import_id: uuid.UUID) -> None:
    shutil.rmtree(_workdir(import_id), ignore_errors=True)


def _append(path: pathlib.Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("ab") as handle:
        handle.write(data)


# --- Unpacking -----------------------------------------------------------------------------------


def _is_symlink(info: zipfile.ZipInfo) -> bool:
    return stat.S_ISLNK(info.external_attr >> 16)


#: An entry of an archive, whether ZIP or tar: path and a way to read it.
_Entry = tuple[pathlib.PurePosixPath, Callable[[], Any]]


def _check_entry(raw: str, skipped: list[str]) -> pathlib.PurePosixPath | None:
    relative = pathlib.PurePosixPath(raw.replace("\\", "/"))
    if relative.parts and relative.parts[0] == "__MACOSX":
        return None
    if (
        raw.startswith("/")
        or not relative.parts
        or ".." in relative.parts
        or (":" in relative.parts[0])
    ):
        skipped.append(f"{raw}: zeigt aus dem Archiv hinaus")
        return None
    return relative


def _write_entries(entries: list[_Entry], target: pathlib.Path, max_bytes: int) -> None:
    if len(entries) > MAX_FILES:
        raise ApiError(
            400, "IMPORT_TOO_MANY_FILES", f"The archive holds more than {MAX_FILES} files"
        )
    tops = {relative.parts[0] for relative, _ in entries}
    strip = len(tops) == 1 and all(len(relative.parts) > 1 for relative, _ in entries)
    target.mkdir(parents=True, exist_ok=True)
    written = 0
    for relative, opener in entries:
        inner = pathlib.PurePosixPath(*relative.parts[1:]) if strip else relative
        destination = _resolved_within(target, inner)
        destination.parent.mkdir(parents=True, exist_ok=True)
        with opener() as source, destination.open("wb") as sink:
            while chunk := source.read(1024 * 1024):
                written += len(chunk)
                if written > max_bytes:
                    raise ApiError(
                        400,
                        "IMPORT_TOO_LARGE_UNPACKED",
                        "The archive unpacks to more than the allowed size",
                    )
                sink.write(chunk)


def _tar_reader(tf: tarfile.TarFile, member: tarfile.TarInfo) -> Any:
    return tf.extractfile(member) or io.BytesIO()


def _is_enex(archive: pathlib.Path) -> bool:
    with archive.open("rb") as handle:
        head = handle.read(4096)
    return b"<en-export" in head


def unpack(
    archive: pathlib.Path, target: pathlib.Path, max_bytes: int, name: str = "Export"
) -> list[str]:
    """Safely unpack an uploaded archive to ``target``; what comes back is what was
    left out in the process.

    Accepted are a **ZIP** (vault, Notion, Logseq), a **tar** (Joplin's JEX, ADR-082) and
    a single **ENEX** file (Evernote), which is stored as ``<name>.enex`` — the same rules
    apply to all three.

    An entry is left out (and named) if it points out of the target (``../``, absolute
    path) or is not an ordinary entry (symlink, device) — neither is ever needed in an export
    and both are the classic way to write foreign files while unpacking or to read them later.
    Only ``__MACOSX/``, the extras of the Mac Finder, is dropped silently.

    **A common top-level folder is dropped:** Whoever packs a folder “Mein Vault” means its
    contents — otherwise every note would land one level deeper, under a section that never
    existed in Obsidian.

    Limits: at most `MAX_FILES` files and ``max_bytes`` unpacked, counted by the bytes actually
    written. Anyone can forge the size statements in the archive."""
    skipped: list[str] = []
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as zf:
            entries: list[_Entry] = []
            for info in zf.infolist():
                if info.is_dir():
                    continue
                relative = _check_entry(info.filename, skipped)
                if relative is None:
                    continue
                if _is_symlink(info):
                    skipped.append(f"{info.filename}: Verknüpfung (Symlink) wird nicht übernommen")
                    continue
                entries.append((relative, functools.partial(zf.open, info)))
            _write_entries(entries, target, max_bytes)
        return skipped
    if tarfile.is_tarfile(archive):
        with tarfile.open(archive) as tf:
            entries = []
            for member in tf.getmembers():
                if member.isdir():
                    continue
                relative = _check_entry(member.name, skipped)
                if relative is None:
                    continue
                if not member.isreg():
                    skipped.append(f"{member.name}: kein gewöhnlicher Eintrag (Verknüpfung, Gerät)")
                    continue
                entries.append((relative, functools.partial(_tar_reader, tf, member)))
            _write_entries(entries, target, max_bytes)
        return skipped
    if _is_enex(archive):
        _write_entries(
            [
                (
                    pathlib.PurePosixPath(f"{safe_segment(name, 'Export')}.enex"),
                    functools.partial(archive.open, "rb"),
                )
            ],
            target,
            max_bytes,
        )
        return skipped
    raise ApiError(
        400,
        "IMPORT_UNKNOWN_FORMAT",
        "The file is neither a ZIP nor a Joplin export (JEX) nor an Evernote export (ENEX).",
    )


# --- Access --------------------------------------------------------------------------------------


def _visible(row: NoteImport) -> bool:
    """A run belongs to whoever created it. Administration and system see every one."""
    if not enforces(current_principal.get()):
        return True
    return row.owner == current_end_user.get()


async def _load(import_id: uuid.UUID) -> NoteImport:
    async with get_session_factory()() as session:
        row = await session.get(NoteImport, import_id)
    if row is None or not _visible(row):
        raise ApiError(404, "IMPORT_NOT_FOUND", "Import not found")
    return row


async def _update(import_id: uuid.UUID, **values: Any) -> None:
    async with get_session_factory()() as session:
        row = await session.get(NoteImport, import_id)
        if row is None:
            return
        for key, value in values.items():
            setattr(row, key, value)
        await session.commit()


async def _settle(row: NoteImport) -> NoteImport:
    """A run that counts as active but has no task anymore was ended by a restart
    — that is recorded now, not only at the next attempt."""
    if row.status in ACTIVE and row.id not in _tasks:
        status = "interrupted" if row.status == "running" else "failed"
        error = "Der Dienst wurde neu gestartet, während der Lauf aktiv war."
        await _update(row.id, status=status, error=error, finished_at=datetime.now(UTC))
        row.status, row.error = status, error
    return row


def view(row: NoteImport) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "folder": row.folder,
        "visibility": row.visibility,
        "profile": row.profile,
        "status": row.status,
        "parts": row.parts,
        "bytes_received": row.bytes_received,
        "total": row.total,
        "done": row.done,
        "preview": row.preview,
        "report": row.report,
        "error": row.error,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "finished_at": row.finished_at.isoformat() if row.finished_at else None,
        "undone_at": row.undone_at.isoformat() if row.undone_at else None,
        "part_max_bytes": PART_MAX_BYTES,
        "max_bytes": _max_bytes(),
    }


def _expect(row: NoteImport, *allowed: str) -> None:
    if row.status not in allowed:
        raise ApiError(
            409,
            "IMPORT_WRONG_STATE",
            f"The import is '{row.status}', this needs one of {list(allowed)}",
        )


# --- Flow ----------------------------------------------------------------------------------------


async def create_import(
    collection_name: str,
    name: str,
    folder: str | None = None,
    visibility: str = "shared",
    profile: str = "auto",
) -> dict[str, Any]:
    """Create a run. Without a specification the target folder is ``Import/<Name>`` (E6): The vault
    does not mix with the existing data, re-sorting happens afterwards in the notebook."""
    collection = await get_collection_by_name(collection_name)
    owner = current_end_user.get()
    acl_for_visibility(visibility, owner)  # checks value and identity, as when creating
    if profile not in PROFILES:
        raise ApiError(400, "INVALID_PROFILE", f"profile must be one of {list(PROFILES)}")
    clean_name = safe_segment(name, "Vault")
    target = clean_path(folder) if folder is not None else f"Import/{clean_name}"
    async with get_session_factory()() as session:
        row = NoteImport(
            collection_id=collection.id,
            owner=owner,
            name=clean_name,
            folder=target,
            visibility=visibility,
            profile=profile,
            status="uploading",
        )
        session.add(row)
        await session.commit()
        await session.refresh(row)
    return view(row)


async def add_part(import_id: uuid.UUID, index: int, data: bytes) -> dict[str, Any]:
    """Append a piece — in order. A piece out of order is rejected and names
    the expected one (``parts``): Whoever restarts after an abort knows where."""
    row = await _load(import_id)
    _expect(row, "uploading")
    if index != row.parts:
        raise ApiError(409, "IMPORT_PART_ORDER", f"Expected part {row.parts}, got {index}")
    if not data:
        raise ApiError(400, "IMPORT_PART_EMPTY", "A part needs content")
    if len(data) > PART_MAX_BYTES:
        raise ApiError(413, "IMPORT_PART_TOO_LARGE", "A part exceeds 8 MB")
    if row.bytes_received + len(data) > _max_bytes():
        raise ApiError(413, "IMPORT_TOO_LARGE", "The upload exceeds the allowed size")
    await asyncio.to_thread(_append, _workdir(import_id) / UPLOAD_FILE, data)
    async with get_session_factory()() as session:
        stored = await session.get(NoteImport, import_id)
        assert stored is not None
        stored.parts += 1
        stored.bytes_received += len(data)
        await session.commit()
        await session.refresh(stored)
        return view(stored)


def _launch(import_id: uuid.UUID, work: Callable[[], Any], label: str) -> None:
    """Start the task. ``create_task`` takes the context along — the identity of the user
    therefore also applies in the background, for every note the run writes."""
    task = asyncio.create_task(work(), name=f"note-import-{label}-{import_id}")
    _tasks[import_id] = task

    def forget(_task: asyncio.Task[None]) -> None:
        _tasks.pop(import_id, None)
        _cancelled.discard(import_id)

    task.add_done_callback(forget)


async def _taken(collection_id: uuid.UUID) -> set[str]:
    """All assigned title slugs of the area — also in the trash and also those the
    user does not see: The slug is unique per area, no matter who owns the note."""
    async with get_session_factory()() as session:
        uris = (
            (
                await session.execute(
                    select(Document.uri).where(
                        Document.collection_id == collection_id,
                        Document.uri.like("note://%"),
                    )
                )
            )
            .scalars()
            .all()
        )
    return {uri.removeprefix("note://") for uri in uris}


def _capped(items: list[str]) -> list[str]:
    return items[:LIST_CAP]


def summarise(vault: PreparedVault, unpack_skipped: list[str], folder: str) -> dict[str, Any]:
    """The preview: what is created, what is renamed, left out or changed."""
    renamed = [f"{n.relative.as_posix()} → {n.title}" for n in vault.notes if n.title != n.wanted]
    retitled = [f"{n.relative.as_posix()} → {n.wanted}" for n in vault.notes if n.wanted != n.stem]
    skipped = [entry for n in vault.notes for entry in n.skipped] + list(vault.unreadable)
    not_imported = unpack_skipped + list(vault.not_imported)
    notices = [entry for n in vault.notes for entry in n.notices]
    folders = sorted({within(folder, n.folder) for n in vault.notes})
    return {
        "folder": folder,
        "notes": len(vault.notes),
        "attachments": sum(len(n.embeds) for n in vault.notes),
        "folders": len(folders),
        "counts": {
            "renamed": len(renamed),
            "retitled": len(retitled),
            "skipped": len(skipped),
            "not_imported": len(not_imported),
            "notices": len(notices),
        },
        "renamed": _capped(renamed),
        "retitled": _capped(retitled),
        "skipped": _capped(skipped),
        "not_imported": _capped(not_imported),
        "notices": _capped(notices),
        "sample": [{"file": n.relative.as_posix(), "title": n.title} for n in vault.notes[:20]],
    }


async def prepare(import_id: uuid.UUID) -> dict[str, Any]:
    """Finish the upload: unpack in the background and compute the preview."""
    row = await _load(import_id)
    _expect(row, "uploading")
    if row.parts == 0:
        raise ApiError(400, "IMPORT_EMPTY", "Nothing was uploaded")
    await _update(import_id, status="preparing")
    _launch(import_id, lambda: _prepare_run(import_id), "prepare")
    return view(await _load(import_id))


async def _prepare_run(import_id: uuid.UUID) -> None:
    workdir = _workdir(import_id)
    try:
        row = await _load(import_id)
        vault_dir = workdir / VAULT_DIR
        await asyncio.to_thread(shutil.rmtree, vault_dir, True)
        skipped = await asyncio.to_thread(
            unpack, workdir / UPLOAD_FILE, vault_dir, _max_bytes() * UNPACK_FACTOR, row.name
        )
        await asyncio.to_thread((workdir / UPLOAD_FILE).unlink, True)
        # The profile brings a foreign export into the vault form (ADR-082) — once, here; the
        # run then reads the same directory.
        normalized = await asyncio.to_thread(normalize, vault_dir, row.profile)
        vault = await prepare_vault(str(vault_dir), await _taken(row.collection_id))
        preview = summarise(vault, skipped, row.folder)
        preview["unpack_skipped"] = skipped
        preview["profile"] = normalized.profile
        preview["profile_notices"] = normalized.notices
        await _update(import_id, status="ready", preview=preview, total=len(vault.notes))
    except (zipfile.BadZipFile, tarfile.TarError):
        await _fail(import_id, "Das Archiv ist beschädigt und lässt sich nicht entpacken.")
    except ApiError as error:
        await _fail(import_id, error.message)
    except Exception as error:  # The run reports instead of dying silently.
        logger.exception("note import %s: prepare failed", import_id)
        await _fail(import_id, f"Vorbereiten gescheitert: {error}")


async def _fail(import_id: uuid.UUID, message: str) -> None:
    await _update(import_id, status="failed", error=message, finished_at=datetime.now(UTC))
    await asyncio.to_thread(_cleanup, import_id)


async def start(import_id: uuid.UUID) -> dict[str, Any]:
    """Start the prepared run."""
    row = await _load(import_id)
    _expect(row, "ready")
    await _update(import_id, status="running", done=0)
    _launch(import_id, lambda: _run(import_id), "run")
    return view(await _load(import_id))


async def _run(import_id: uuid.UUID) -> None:
    """The run: every note through the normal storage path, with the ID of the run.

    The preparation is computed **anew** here, not taken from the preview: Between
    preview and start a title may have been taken in the area. A single note that
    fails costs only itself (``failed`` in the report)."""
    row = await _load(import_id)
    workdir = _workdir(import_id)
    report: dict[str, Any] = {
        "imported": 0,
        "attachments": 0,
        "failed": [],
        "renamed": [],
        "retitled": [],
        "skipped": [],
        "not_imported": [],
        "notices": [],
    }
    try:
        collection = await _collection_name(row.collection_id)
        vault_dir = workdir / VAULT_DIR
        vault = await prepare_vault(str(vault_dir), await _taken(row.collection_id))
        summary = summarise(vault, (row.preview or {}).get("unpack_skipped", []), row.folder)
        for key in ("renamed", "retitled", "skipped", "not_imported", "notices"):
            report[key] = summary[key]
        report["profile"] = (row.preview or {}).get("profile", "obsidian")
        report["notices"] = [*(row.preview or {}).get("profile_notices", []), *report["notices"]]
        await _update(import_id, total=len(vault.notes))
        acl = acl_for_visibility(row.visibility, row.owner)
        ids: dict[str, str] = {}
        for position, note in enumerate(vault.notes, start=1):
            if import_id in _cancelled:
                await _finish(import_id, "cancelled", report)
                return
            try:
                saved = await save_note(
                    collection,
                    note.title,
                    note.content,
                    acl=acl,
                    owner=row.owner,
                    folder=within(row.folder, note.folder),
                    create_only=True,
                    import_id=import_id,
                )
            except ApiError as error:
                report["failed"].append(f"{note.relative.as_posix()}: {error.message}")
                await _update(import_id, done=position)
                continue
            ids[note.relative.as_posix()] = saved["id"]
            report["imported"] += 1
            for source in note.embeds:
                mime = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
                data = await asyncio.to_thread(source.read_bytes)
                await add_attachment(uuid.UUID(saved["id"]), source.name, mime, data)
                report["attachments"] += 1
            await _update(import_id, done=position)
        await _apply_order(collection, vault_dir, ids, prefix=row.folder)
        await _finish(import_id, "done", report)
    except Exception as error:  # What is written stays — and can be undone.
        logger.exception("note import %s: run failed", import_id)
        report["error"] = str(error)
        await _finish(import_id, "failed", report, error=f"Import abgebrochen: {error}")


async def _finish(
    import_id: uuid.UUID, status: str, report: dict[str, Any], error: str | None = None
) -> None:
    await _update(
        import_id, status=status, report=report, error=error, finished_at=datetime.now(UTC)
    )
    await asyncio.to_thread(_cleanup, import_id)


async def _collection_name(collection_id: uuid.UUID) -> str:
    async with get_session_factory()() as session:
        collection = await session.get(Collection, collection_id)
    if collection is None:
        raise ApiError(404, "COLLECTION_NOT_FOUND", "Collection not found")
    return collection.name


async def get_import(import_id: uuid.UUID) -> dict[str, Any]:
    return view(await _settle(await _load(import_id)))


async def list_imports(collection_name: str, limit: int = 20) -> list[dict[str, Any]]:
    """The area's own runs, newest first — without the discarded ones."""
    collection = await get_collection_by_name(collection_name)
    query = (
        select(NoteImport)
        .where(NoteImport.collection_id == collection.id, NoteImport.status != "discarded")
        .order_by(NoteImport.created_at.desc())
        .limit(limit)
    )
    if enforces(current_principal.get()):
        owner = current_end_user.get()
        query = query.where(
            NoteImport.owner == owner if owner is not None else NoteImport.owner.is_(None)
        )
    async with get_session_factory()() as session:
        rows = list((await session.execute(query)).scalars().all())
    return [view(await _settle(row)) for row in rows]


async def cancel(import_id: uuid.UUID) -> dict[str, Any]:
    """Cancel: A running import stops after the current note (what was written stays
    and can be undone); an upload or a finished preview is discarded."""
    row = await _settle(await _load(import_id))
    if row.status == "running":
        _cancelled.add(import_id)
    elif row.status in ("uploading", "ready", "failed") and not row.done:
        await _update(import_id, status="discarded", finished_at=datetime.now(UTC))
        await asyncio.to_thread(_cleanup, import_id)
    else:
        _expect(row, "running", "uploading", "ready")
    return view(await _load(import_id))


async def undo(import_id: uuid.UUID) -> dict[str, Any]:
    """“Undo import”: every note of this run into the trash (A5).

    Trash, not permanent: Whoever notices afterwards that a note has meanwhile been supplemented,
    fetches
    it back individually. A note the caller may no longer change stays and
    is named. Sections the run created stay — empty, visible, removed with one click;
    a section may meanwhile also contain things of its own."""
    row = await _settle(await _load(import_id))
    _expect(row, *UNDOABLE)
    async with get_session_factory()() as session:
        notes = list(
            (
                await session.execute(
                    select(Document.id, Document.title).where(
                        Document.import_id == import_id, Document.deleted_at.is_(None)
                    )
                )
            ).all()
        )
    trashed, kept = 0, []
    for document_id, title in notes:
        try:
            await delete_note(document_id)
            trashed += 1
        except ApiError:
            kept.append(title)
    report = dict(row.report or {})
    report["undo"] = {"trashed": trashed, "kept": kept}
    await _update(import_id, status="undone", undone_at=datetime.now(UTC), report=report)
    return view(await _load(import_id))
