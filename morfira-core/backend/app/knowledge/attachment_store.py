"""Storage for attachment bytes (K8) — a seam with one built-in target: the disk.

**Why in Core and not in the Apps storage (spike V5):** Core has to write attachments out itself
on export and on mirroring. If the storage lived in Apps, Core would have to reach back
into Apps for that — wrong dependency direction, incomplete export and two backup paths.

**Why an internal registry and no plugin contract:** A contract type is, according to the control
file, an
ADR decision. The storage is for now an extension point of the same kind as the
execution-mode registry: named dispatch instead of a type `switch`, so that an S3 target later is a
registry entry and no intervention in the core. If a second target is needed, the step
to a contract is additive.

**The path rule is the actual safeguard:** The storage name never comes from an input. It
is a `uuid4`, and the path is additionally locked into the root directory — a
`../` attempt does not land outside, it does not land at all.
"""

import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Protocol

from app.core.errors import ApiError

#: Limit per attachment. Deliberately not generous: Core holds knowledge, no media archive — and a
#: limit nobody names is a limit that operations only discover when the disk is full.
MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

#: What makes sense next to the text in a note. We reject everything else instead of
#: letting it through and hoping: A knowledge store is no upload directory.
ALLOWED_MIME: dict[str, str] = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
    "application/pdf": ".pdf",
    "text/plain": ".txt",
    "text/markdown": ".md",
    "text/csv": ".csv",
    # Office (ADR-090): Core reads them anyway (ADR-027) — as the attachment of a mail they
    # would otherwise be the first to stand out.
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    # The original of a filed mail (ADR-090).
    "message/rfc822": ".eml",
    "application/vnd.ms-outlook": ".msg",
}


def is_allowed_mime(mime: str) -> bool:
    return mime in ALLOWED_MIME


def stored_name_for(mime: str) -> str:
    """The storage name: uuid4 plus ending from the **MIME type**, never from the file name.

    The uploaded name is only displayed. Taking it into the path would mean building a
    file system path from an input."""
    return f"{uuid.uuid4()}{ALLOWED_MIME.get(mime, '')}"


class AttachmentStore(Protocol):
    """Read, write, delete bytes — nothing more. Metadata stays in the database."""

    def put(self, collection: str, stored_name: str, data: bytes) -> None: ...

    def get(self, collection: str, stored_name: str) -> bytes: ...

    def delete(self, collection: str, stored_name: str) -> None: ...


class LocalAttachmentStore:
    """Disk, one directory per collection.

    The path is checked against the root directory **after** it has been resolved. A comparison
    before resolution could be bypassed with `..`; `Path.resolve()` + `is_relative_to` cannot."""

    def __init__(self, root: Path) -> None:
        self._root = root

    def _path(self, collection: str, stored_name: str) -> Path:
        # `Path(...).name` alone is not enough: It does remove directories, but the check
        # below is the guarantee that still holds even after a future change here.
        candidate = (self._root / Path(collection).name / Path(stored_name).name).resolve()
        root = self._root.resolve()
        if not candidate.is_relative_to(root):
            raise ApiError(400, "INVALID_ATTACHMENT_PATH", "Attachment path escapes the store")
        return candidate

    def put(self, collection: str, stored_name: str, data: bytes) -> None:
        path = self._path(collection, stored_name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def get(self, collection: str, stored_name: str) -> bytes:
        path = self._path(collection, stored_name)
        if not path.is_file():
            raise ApiError(404, "ATTACHMENT_FILE_MISSING", "Attachment bytes are gone")
        return path.read_bytes()

    def delete(self, collection: str, stored_name: str) -> None:
        # If the file is already missing, the goal is reached — deleting is idempotent.
        self._path(collection, stored_name).unlink(missing_ok=True)


_factories: dict[str, Callable[[], AttachmentStore]] = {}
_active: AttachmentStore | None = None


def register_attachment_store(name: str, factory: Callable[[], AttachmentStore]) -> None:
    """Another storage target (e.g. S3) — an entry, no core intervention."""
    _factories[name] = factory


def get_attachment_store() -> AttachmentStore:
    global _active
    if _active is None:
        from app.db.settings_service import get_settings_service

        settings = get_settings_service()
        name = settings.get_str("attachment_store", "local") or "local"
        factory = _factories.get(name)
        if factory is None:
            raise ApiError(500, "UNKNOWN_ATTACHMENT_STORE", f"No attachment store '{name}'")
        _active = factory()
    return _active


def reset_attachment_store() -> None:
    """For tests and for switching the target at runtime."""
    global _active
    _active = None


def _local_from_settings() -> AttachmentStore:
    from app.db.settings_service import get_settings_service

    root = get_settings_service().get_str("attachment_dir", "") or "./data/attachments"
    return LocalAttachmentStore(Path(root))


register_attachment_store("local", _local_from_settings)
